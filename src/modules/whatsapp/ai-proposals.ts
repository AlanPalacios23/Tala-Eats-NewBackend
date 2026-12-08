/** M13 LAB2: refer to the current search, ask before any cart mutation. */
import {createHash,randomBytes} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {InboundText} from './inbox.ts';
import type {Reply} from './replies.ts';
import {interpretFollowup} from './followups.ts';
import {cartModifierDigest} from './modifiers.ts';
type Draft={choices:{ref:string,name:string,label:string}[],lines:unknown[],choices_active:boolean,cart_active:boolean};
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export function parseCartProposal(message:string){
 const value=message.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
 const m=value.match(/^(?:quiero|agregame|ponme|dame)\s+(uno|una|dos|tres|cuatro|cinco|[1-9]|10)\s+(?:del|de la|de los|de las)\s+(primero|primera|segundo|segunda|tercero|tercera|cuarto|cuarta)[.!]?$/);
 const count=value.match(/^(?:quiero|agregame|ponme|dame)\s+(uno|una|dos|tres|cuatro|cinco|[1-9]|10)\s+(?:orden(?:es)?|porciones?|unidades?)[.!]?$/);
 if(!m&&!count)return null;
 const quantities:Record<string,number>={uno:1,una:1,dos:2,tres:3,cuatro:4,cinco:5};
 const positions:Record<string,number>={primero:0,primera:0,segundo:1,segunda:1,tercero:2,tercera:2,cuarto:3,cuarta:3};
 const q=(m??count)![1]!;
 return {quantity:quantities[q]??Number(q),index:m?positions[m[2]!]!:null};
}
type Result={reply:Reply}|{message:InboundText}|null;
export async function prepareAiProposal(c:PoolClient,sender:string,m:InboundText,natural=false):Promise<Result>{
 if(m.kind&&!(natural&&m.kind==='button'&&/^food\.accept_[a-f0-9]{24}$/.test(m.text)))return null;
 const confirmation=m.kind==='button'?m.text.match(/^food\.accept_([a-f0-9]{24})$/):m.text.trim().toLowerCase().match(/^aceptar propuesta ([a-f0-9]{24})$/);
 let proposal=parseCartProposal(m.text);
 const followup=natural&&!m.kind&&!proposal?interpretFollowup(m.text,[]):null;
 if(!confirmation&&!proposal&&!natural)return null;
 if(!confirmation&&!proposal&&m.kind)return null;
 const r=await c.query<Draft>("SELECT choices,lines,choices_until>clock_timestamp() AS choices_active,cart_until>clock_timestamp() AS cart_active FROM tala_whatsapp_v2.food_drafts WHERE sender_hash=$1",[sender]);
 const draft=r.rows[0];
 if(!draft?.choices_active||!draft.choices.length){if(confirmation)return {reply:{type:'text',body:'La propuesta cambió, caducó o ya fue utilizada. Vuelve a elegir un producto.'}};if(!proposal&&!followup)return null;return {reply:{type:'text',body:'¿De qué platillo quieres las órdenes? Dime el nombre y busco las opciones disponibles.'}};}
 const digest=cartModifierDigest([draft.choices,draft.cart_active?draft.lines:[]]);
 if(confirmation){
  const used=await c.query<{line_ref:string,quantity:number}>("UPDATE tala_whatsapp_v2.ai_cart_proposals SET consumed_at=clock_timestamp() WHERE sender_hash=$1 AND proof_hash=$2 AND draft_hash=$3 AND expires_at>clock_timestamp() AND consumed_at IS NULL RETURNING line_ref,quantity",[sender,hash(sender+'|'+confirmation[1]),digest]);
  const row=used.rows[0];
  if(!row)return {reply:{type:'text',body:'La propuesta cambió, caducó o ya fue utilizada. Vuelve a elegir un producto.'}};
  const {kind:_,...plain}=m;
  return {message:{...plain,text:'agregar '+row.line_ref+' '+row.quantity}};
 }
 if(!confirmation&&!proposal){
  const turn=interpretFollowup(m.text,draft.choices.map(x=>x.name));
  if(!turn)return null;
  if(turn.kind==='decline'){
   const canceled=await c.query("UPDATE tala_whatsapp_v2.ai_cart_proposals SET consumed_at=clock_timestamp() WHERE sender_hash=$1 AND draft_hash=$2 AND consumed_at IS NULL AND expires_at>clock_timestamp()",[sender,digest]);
   if(!canceled.rowCount)return null;
   return {reply:{type:'text',body:'Claro, no lo agrego. Tu carrito sigue igual. ¿Buscamos otra cosa?'}};
  }
  if(turn.kind==='choice'){
   // A named choice starts a proposal, not an addition. The user can adjust before confirming.
   proposal={index:turn.index,quantity:turn.quantity??1};
  }else{
   const pending=await c.query<{line_ref:string}>("SELECT line_ref FROM tala_whatsapp_v2.ai_cart_proposals WHERE sender_hash=$1 AND draft_hash=$2 AND consumed_at IS NULL AND expires_at>clock_timestamp()",[sender,digest]);
   const selected=pending.rows[0]?draft.choices.findIndex(x=>x.ref===pending.rows[0]!.line_ref):-1;
   if(turn.correction&&selected<0)return {reply:{type:'text',body:'¿De qué platillo prefieres esa cantidad? No cambié tu carrito.'}};
   proposal={index:selected>=0?selected:null,quantity:turn.quantity};
  }
 }
 if(!proposal)return null;
 if(proposal!.index===null&&(!natural||draft.choices.length!==1))return {reply:{type:'text',body:'¿De cuál de las opciones quieres '+proposal!.quantity+' órdenes? Puedes decirme, por ejemplo, «quiero dos del primero».'}};
 const chosen=draft.choices[proposal!.index??0];
 if(!chosen)return {reply:{type:'text',body:'No encontré esa posición en tu última búsqueda. Elige una de las opciones disponibles.'}};
 const code=randomBytes(12).toString('hex');
 await c.query("INSERT INTO tala_whatsapp_v2.ai_cart_proposals(sender_hash,proof_hash,draft_hash,line_ref,quantity,expires_at) VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '2 minutes') ON CONFLICT(sender_hash) DO UPDATE SET proof_hash=excluded.proof_hash,draft_hash=excluded.draft_hash,line_ref=excluded.line_ref,quantity=excluded.quantity,expires_at=excluded.expires_at,consumed_at=NULL",[sender,hash(sender+'|'+code),digest,chosen.ref,proposal!.quantity]);
 if(natural)return {reply:{type:'buttons',body:'¡Va! ¿Agrego '+proposal!.quantity+' × '+chosen.name.slice(0,70)+' a tu carrito? Si quieres otra cantidad, dímela. Aún no se hace ningún pedido ni cobro.',buttons:[{id:'food.accept_'+code,title:'Agregar al carrito'},{id:'food.catalog',title:'Seguir buscando'}]}};
 return {reply:{type:'text',body:'¿Agrego '+proposal!.quantity+' × '+chosen.name.slice(0,70)+' / '+chosen.label.slice(0,70)+'? Si estás de acuerdo, escribe aceptar propuesta '+code+'. La propuesta caduca en 2 minutos. No es un pedido ni un cobro.'}};
}
