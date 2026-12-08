/** Trusted host read port. No checkout, external provider or stock mutation. */
import {createHash,randomBytes} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {InboundText} from './inbox.ts';
import type {Reply} from './replies.ts';
import {parseTasteAction,validTastes} from './guest-tastes.ts';
import {parseBatchRequest,resolveBatch,parseKitchenPreference} from './multi-selection.ts';
import {discoveryPreference,findPreferredOffers,pickupEstimate} from './discovery-preferences.ts';
import {quoteOrder} from '../orders/pricing.ts';
import {retailerId,catalogDigest,type MetaProduct} from './meta-catalog.ts';
import {readModifierGroups,applyModifierGroup,priceModifiers,schemaDigest,cartModifierDigest,flowTokenHash,issueModifierFlow,type ModifierState} from './modifiers.ts';
import {handleDeliveryQuote,type DeliveryPort} from './delivery-quote.ts';
export type OfferRef={storeId:string,branchId:string,variantId:string};
export type FoodOffer=OfferRef&{storeName:string,branchName:string,name:string,label:string,
 priceMinor:string,version:number,stock:number,tracked:boolean};
export type FoodCatalogPort={
 discover():Promise<readonly {name:string,branchName:string}[]>;
 search(query:string):Promise<readonly FoodOffer[]>;
 read(ref:OfferRef):Promise<FoodOffer|null>;
};
type Selection=FoodOffer&{ref:string};
type Line=Selection&{quantity:number,modifiers?:ModifierState,note?:string};
type State={choices:Selection[],lines:Line[]};
const text=(body:string):Reply=>({type:'text',body});
const money=(minor:bigint|string)=>{const n=BigInt(minor);return '$'+(n/100n).toString()+'.'+(n%100n).toString().padStart(2,'0');};
const label=(s:string)=>s.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,70);
const same=(a:OfferRef,b:OfferRef)=>a.storeId===b.storeId&&a.branchId===b.branchId&&a.variantId===b.variantId;
const stable=(a:FoodOffer,b:FoodOffer)=>same(a,b)&&a.priceMinor===b.priceMinor&&a.version===b.version&&a.name===b.name&&a.label===b.label;
const available=(offer:FoodOffer,n:number)=>!offer.tracked||offer.stock>=n;
const units=(lines:Line[],offer:OfferRef,except?:string)=>lines.filter(x=>same(x,offer)&&x.ref!==except).reduce((n,x)=>n+x.quantity,0);
export function foodCommand(m:InboundText,topic:string){
 if(!m.kind){const taste=parseTasteAction(m.text);if(taste)return {kind:'guest_tastes' as const,action:taste};const batch=parseBatchRequest(m.text);if(batch)return {kind:'batch_propose' as const,items:batch};const kitchen=parseKitchenPreference(m.text);if(kitchen)return {kind:'kitchen_preference' as const,note:kitchen};const preference=discoveryPreference(m.text);if(preference)return {kind:'preferred_search' as const,preference};}
 if(m.kind==='button'&&/^food\.batch_[a-f0-9]{24}$/.test(m.text))return {kind:'batch_accept' as const,code:m.text.slice('food.batch_'.length)};
 if(m.kind==='location')return {kind:'delivery_location' as const};
 if(m.kind==='flow')return {kind:'flow_submit' as const};
 if(m.kind==='order')return {kind:'native' as const};
 if(m.kind==='button'&&/^food\.review_[a-f0-9]{16}$/.test(m.text))return {kind:'confirm' as const,code:m.text.slice('food.review_'.length)};
 if(m.kind==='button'&&m.text==='food.nav_review')return {kind:'review' as const};
 if(m.kind==='button'&&m.text==='food.catalog')return {kind:'discover' as const};
 if(m.kind)return null;
 const value=m.text.trim(),lower=value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
 if(lower==='catalogo whatsapp')return {kind:'native_catalog' as const,query:''};
 const nativeSearch=lower.match(/^catalogo whatsapp\s+(.{2,80})$/);
 if(nativeSearch)return {kind:'native_catalog' as const,query:nativeSearch[1]!.trim()};
 if(/^(restaurantes|menu|catalogo|comida)$/.test(lower))return {kind:'discover' as const};
 const search=value.match(/^buscar\s+(.{2,80})$/iu);
 if(search&&search[1]!.trim().length>=2&&!/[\u0000-\u001f]/.test(search[1]!))return {kind:'search' as const,query:search[1]!.trim()};
 const add=lower.match(/^agregar\s+([a-f0-9]{8})\s+([1-9]|10)$/);
 if(add)return {kind:'add' as const,ref:add[1]!,quantity:Number(add[2])};
 const set=lower.match(/^cantidad\s+([a-f0-9]{8})\s+([1-9]|10)$/);
 if(set)return {kind:'quantity' as const,ref:set[1]!,quantity:Number(set[2])};
 const customize=lower.match(/^personalizar ([a-f0-9]{8})(?: ([a-z][a-z0-9_]{0,23}))?$/);
 if(customize)return {kind:'customize' as const,ref:customize[1]!,group:customize[2]};
 const choose=lower.match(/^opciones ([a-f0-9]{8}) ([a-z][a-z0-9_]{0,23}) (ninguna|[a-z][a-z0-9_]{0,23}(?:,[a-z][a-z0-9_]{0,23}){0,7})$/);
 if(choose)return {kind:'options' as const,ref:choose[1]!,group:choose[2]!,options:choose[3]==='ninguna'?[]:choose[3]!.split(',')};
 const split=lower.match(/^separar ([a-f0-9]{8}) ([1-9])$/);
 if(split)return {kind:'split' as const,ref:split[1]!,quantity:Number(split[2])};
 const note=value.match(/^nota\s+([a-f0-9]{8})\s+(.{1,120})$/iu);
 if(note&&!/[\u0000-\u001f\u007f]/.test(note[2]!))return {kind:'note' as const,ref:note[1]!.toLowerCase(),note:note[2]!.trim()};
 const deliveryConfirm=lower.match(/^confirmar entrega ([a-f0-9]{24})$/);
 if(deliveryConfirm)return {kind:'delivery_confirm' as const,code:deliveryConfirm[1]!};
 if(lower==='cancelar entrega')return {kind:'delivery_clear' as const};
 if(lower==='entrega a domicilio')return {kind:'delivery_interest' as const};
 const remove=lower.match(/^quitar\s+([a-f0-9]{8})$/);
 if(remove)return {kind:'remove' as const,ref:remove[1]!};
 if(lower==='revisar carrito')return {kind:'review' as const};
 const confirm=lower.match(/^confirmar carrito ([a-f0-9]{16})$/);
 if(confirm)return {kind:'confirm' as const,code:confirm[1]!};
 if(lower==='carrito'||lower==='ver carrito'||(topic==='catalog'&&lower==='cuanto cuesta'))return {kind:'cart' as const};
 if(lower==='vaciar carrito')return {kind:'clear' as const};
 return null;
}
export async function handleFoodCommand(c:PoolClient,sender:string,m:InboundText,prior:string,port:FoodCatalogPort,catalogId?:string,modifierFlowId?:string,reviewFlowId?:string,delivery?:DeliveryPort,natural=false):Promise<Reply|null>{
 const initialCommand=foodCommand(m,prior);if(!initialCommand)return null;
 // Caller already owns the per-sender advisory transaction lock.
 const result=await c.query<{choices:Selection[],lines:Line[],choices_active:boolean,cart_active:boolean,review_hash:string|null,review_digest:string|null,review_active:boolean,reviewed_at:Date|null}>(
 'SELECT choices,lines,choices_until>clock_timestamp() AS choices_active,cart_until>clock_timestamp() AS cart_active,review_hash,review_digest,review_until>clock_timestamp() AS review_active,reviewed_at FROM tala_whatsapp_v2.food_drafts WHERE sender_hash=$1',[sender]);
 const saved=result.rows[0];
 const state:State={choices:saved?.choices_active?saved.choices:[],lines:saved?.cart_active?saved.lines:[]};
 // A review Flow uses the same single-use proof as text review, but a separate
 // 192-bit token and an explicit confirmation selection.
 const reviewResponse=initialCommand.kind==='flow_submit'&&m.flow&&saved?.review_hash===createHash('sha256').update(sender+'|'+m.flow.flowToken).digest('hex')?m.flow:undefined;
 if(reviewResponse&&(reviewResponse.options.length!==1||reviewResponse.options[0]!=='confirm'))return text('No confirmaste el contenido. Puedes revisar el carrito nuevamente.');
 const command=reviewResponse?{kind:'confirm' as const,code:reviewResponse.flowToken}:initialCommand;
 const save=async(renewChoices=false,renewCart=false)=>{
  if(renewCart)await c.query('DELETE FROM tala_whatsapp_v2.delivery_drafts WHERE sender_hash=$1',[sender]);
  await c.query("INSERT INTO tala_whatsapp_v2.food_drafts(sender_hash,choices,lines,choices_until,cart_until) VALUES($1,$2::jsonb,$3::jsonb,clock_timestamp()+interval '5 minutes',clock_timestamp()+interval '30 minutes') ON CONFLICT(sender_hash) DO UPDATE SET choices=excluded.choices,lines=excluded.lines,choices_until=CASE WHEN $4 THEN excluded.choices_until ELSE tala_whatsapp_v2.food_drafts.choices_until END,cart_until=CASE WHEN $5 THEN excluded.cart_until ELSE tala_whatsapp_v2.food_drafts.cart_until END,review_hash=CASE WHEN $5 THEN NULL ELSE tala_whatsapp_v2.food_drafts.review_hash END,review_digest=CASE WHEN $5 THEN NULL ELSE tala_whatsapp_v2.food_drafts.review_digest END,review_until=CASE WHEN $5 THEN NULL ELSE tala_whatsapp_v2.food_drafts.review_until END,reviewed_at=CASE WHEN $5 THEN NULL ELSE tala_whatsapp_v2.food_drafts.reviewed_at END",[sender,JSON.stringify(state.choices),JSON.stringify(state.lines),renewChoices,renewCart]);
 };
 if(command.kind==='guest_tastes'){
  if(!natural)return text('Esta opción requiere el modo conversacional.');
  const action=command.action;
  if(action.kind==='forget'){
   await c.query('DELETE FROM tala_whatsapp_v2.guest_tastes WHERE sender_hash=$1',[sender]);
   return text('Listo, olvidé tus gustos guardados. Tu carrito sigue igual.');
  }
  const result=await c.query<{tastes:unknown}>('SELECT tastes FROM tala_whatsapp_v2.guest_tastes WHERE sender_hash=$1 AND expires_at>clock_timestamp()',[sender]);
  const tastes=validTastes(result.rows[0]?.tastes);
  if(action.kind==='remember'){
   const next=[action.taste,...tastes.filter(x=>x!==action.taste)].slice(0,3);
   await c.query("INSERT INTO tala_whatsapp_v2.guest_tastes(sender_hash,tastes,expires_at) VALUES($1,$2::jsonb,clock_timestamp()+interval '7 days') ON CONFLICT(sender_hash) DO UPDATE SET tastes=excluded.tastes,expires_at=excluded.expires_at",[sender,JSON.stringify(next)]);
   return text('¡Anotado! Recordaré que te gustan '+action.taste+' mientras dure esta prueba. Puedes decirme «olvida mis gustos» cuando quieras.');
  }
  if(!tastes.length)return text('Aún no tengo gustos guardados. Si quieres, dime por ejemplo «recuerda que me gustan los tacos».');
  if(action.kind==='show')return text('Recuerdo estos gustos: '+tastes.join(', ')+'. Puedes pedirme que te recomiende algo o que los olvide.');
  const offers=await findPreferredOffers(port,{kind:'multiple',queries:tastes.map(x=>x==='hamburguesas'?'hamburguesa':x==='quesadillas'?'quesadilla':x)});
  if(!offers.length)return text('Por ahora no encontré opciones de tus gustos en el catálogo de prueba. ¿Buscamos otra cosa?');
  const refs=new Set(state.lines.map(x=>x.ref));
  state.choices=offers.map(offer=>{let ref:string;do{ref=randomBytes(4).toString('hex');}while(refs.has(ref));refs.add(ref);return {...offer,ref};});
  await save(true,false);
  return text('Pensando en lo que te gusta, encontré estas opciones de prueba:\n'+state.choices.map((x,i)=>(i+1)+'. '+label(x.name)+' · '+money(x.priceMinor)+' MXN').join('\n')+'\n¿Cuál se te antoja? El servicio y los extras se calculan al revisar el carrito.');
 }
 if(command.kind==='batch_propose'){
  if(!natural)return text('Selecciona los productos individualmente.');
  const resolved=await resolveBatch(port,command.items);
  if(!resolved)return text('No pude identificar todas las opciones en un mismo restaurante con existencias. ¿Me dices cuál quieres elegir primero? No agregué nada.');
  if(state.lines.some(x=>x.storeId!==resolved[0]!.offer.storeId||x.branchId!==resolved[0]!.offer.branchId))return text('Tu carrito es de otro restaurante. No lo cambié; podemos terminarlo primero.');
  if(resolved.some(x=>units(state.lines,x.offer)+x.quantity>10||!available(x.offer,units(state.lines,x.offer)+x.quantity)))return text('No hay suficiente disponibilidad para toda esa selección. ¿Ajustamos las cantidades?');
  const refs=new Set(state.lines.map(x=>x.ref));
  state.choices=resolved.map(({offer})=>{let ref:string;do{ref=randomBytes(4).toString('hex');}while(refs.has(ref));refs.add(ref);return {...offer,ref};});
  const items=resolved.map((x,i)=>({ref:state.choices[i]!.ref,quantity:x.quantity}));
  const code=randomBytes(12).toString('hex');
  const digest=cartModifierDigest([state.choices,state.lines]);
  await save(true,false);
  await c.query("UPDATE tala_whatsapp_v2.ai_cart_proposals SET consumed_at=clock_timestamp() WHERE sender_hash=$1 AND consumed_at IS NULL",[sender]);
  await c.query("INSERT INTO tala_whatsapp_v2.batch_proposals(sender_hash,proof_hash,draft_hash,items,expires_at) VALUES($1,$2,$3,$4::jsonb,clock_timestamp()+interval '2 minutes') ON CONFLICT(sender_hash) DO UPDATE SET proof_hash=excluded.proof_hash,draft_hash=excluded.draft_hash,items=excluded.items,expires_at=excluded.expires_at,consumed_at=NULL",[sender,createHash('sha256').update(sender+'|'+code).digest('hex'),digest,JSON.stringify(items)]);
  const subtotal=resolved.reduce((sum,x)=>sum+BigInt(x.offer.priceMinor)*BigInt(x.quantity),0n);
  return {type:'buttons',body:'¡Va! Te encontré esta selección de prueba:\n'+resolved.map(x=>x.quantity+' × '+label(x.offer.name)+' · '+money(BigInt(x.offer.priceMinor)*BigInt(x.quantity))).join('\n')+'\nProductos: '+money(subtotal)+' MXN (sin servicio ni extras). ¿Agrego todo al carrito?',buttons:[{id:'food.batch_'+code,title:'Agregar todo'},{id:'food.nav_cart',title:'Ver mi carrito'}]};
 }
 if(command.kind==='batch_accept'){
  if(!natural||!saved?.choices_active)return text('La selección caducó. Dime de nuevo qué se te antoja.');
  const digest=cartModifierDigest([state.choices,state.lines]);
  const r=await c.query<{items:{ref:string,quantity:number}[]}>("SELECT items FROM tala_whatsapp_v2.batch_proposals WHERE sender_hash=$1 AND proof_hash=$2 AND draft_hash=$3 AND expires_at>clock_timestamp() AND consumed_at IS NULL",[sender,createHash('sha256').update(sender+'|'+command.code).digest('hex'),digest]);
  const items=r.rows[0]?.items;
  if(!Array.isArray(items)||items.length<2||items.length>3||new Set(items.map(x=>x.ref)).size!==items.length)return text('La selección cambió o ya fue utilizada. No agregué nada.');
  const next:Line[]=structuredClone(state.lines);
  for(const item of items){
   if(!Number.isInteger(item.quantity)||item.quantity<1||item.quantity>10)return text('Hay una cantidad no válida. No agregué nada.');
   const selected=state.choices.find(x=>x.ref===item.ref);
   const current=selected?await port.read(selected):null;
   if(!selected||!current||!stable(selected,current)||next.some(x=>x.storeId!==current.storeId||x.branchId!==current.branchId)||units(next,current)+item.quantity>10||!available(current,units(next,current)+item.quantity))return text('Cambió el precio o la disponibilidad de tu selección. No agregué ningún producto.');
   const previous=next.find(x=>same(x,current)&&!x.modifiers&&!x.note);
   if(previous){if(!stable(previous,current))return text('Cambió un producto de tu carrito. No agregué nada.');previous.quantity+=item.quantity;}
   else{if(next.length>=20)return text('Tu carrito alcanzó el límite. No agregué nada.');let ref=selected.ref;while(next.some(x=>x.ref===ref))ref=randomBytes(4).toString('hex');next.push({...current,ref,quantity:item.quantity});}
  }
  const consumed=await c.query("UPDATE tala_whatsapp_v2.batch_proposals SET consumed_at=clock_timestamp() WHERE sender_hash=$1 AND proof_hash=$2 AND draft_hash=$3 AND expires_at>clock_timestamp() AND consumed_at IS NULL",[sender,createHash('sha256').update(sender+'|'+command.code).digest('hex'),digest]);
  if(consumed.rowCount!==1)return text('La selección caducó. No agregué nada.');
  state.lines=next;await save(false,true);
  return {type:'buttons',body:'¡Listo! Agregué toda tu selección al carrito de prueba. ¿Revisamos cómo quedó?',buttons:[{id:'food.nav_cart',title:'Ver mi carrito'},{id:'food.nav_review',title:'Revisar pedido'}]};
 }
 if(command.kind==='kitchen_preference'){
  if(!natural)return text('Usa las opciones de personalización.');
  if(state.lines.length!==1)return text(state.lines.length?'¿A cuál de tus productos quieres aplicar esa instrucción? No cambié el carrito.':'Primero agrega el platillo a tu carrito y luego puedo guardar esa instrucción.');
  const line=state.lines[0]!;
  const current=await port.read(line);
  if(!current||!stable(line,current)||!available(current,units(state.lines,line)))return text('El producto cambió. Vuelve a buscarlo antes de personalizar.');
  if(line.note&&line.note!==command.note)return text('Ya hay una nota en ese producto. No la reemplacé; podemos revisar tus preferencias.');
  line.note=command.note;await save(false,true);
  return text('Anoté «'+command.note+'» para '+label(line.name)+'. Aplica a toda esa línea. El restaurante tendría que confirmar que puede prepararlo así; no es una garantía de ingredientes ni de alérgenos.');
 }
 if(!delivery&&['delivery_interest','delivery_location','delivery_confirm','delivery_clear'].includes(command.kind))return text('La entrega a domicilio todavía no está cotizada en esta prueba. Tu carrito permanece sin cambios; no se solicitará una dirección hasta habilitar logística.');
 if(command.kind==='delivery_clear'){await c.query('DELETE FROM tala_whatsapp_v2.delivery_drafts WHERE sender_hash=$1',[sender]);return text('Eliminé la cotización de entrega de prueba.');}
 if(command.kind==='split'||command.kind==='note'){
  const line=state.lines.find(x=>x.ref===command.ref);
  if(!line)return text('No encontré ese producto en tu carrito.');
  const current=await port.read(line);
  if(!current||!stable(line,current)||!available(current,units(state.lines,line)))return text('El precio o la disponibilidad cambió. Actualiza tu carrito.');
  if(command.kind==='note'){
   if(!command.note)return text('Escribe una instrucción de cocina o ninguna.');
   // Notes are kitchen instructions only, not a price or guaranteed allergen claim.
   if(command.note.toLowerCase()==='ninguna')delete line.note;else line.note=command.note;
   await save(false,true);
   return text('Guardé la instrucción de cocina. Está sujeta a confirmación del restaurante. No incluyas datos personales ni información de pago.');
  }
  if(command.quantity>=line.quantity||state.lines.length>=20)return text('No puedo separar esa cantidad de la línea.');
  let ref:string;do{ref=randomBytes(4).toString('hex');}while(state.lines.some(x=>x.ref===ref)||state.choices.some(x=>x.ref===ref));
  line.quantity-=command.quantity;
  state.lines.push({...structuredClone(line),ref,quantity:command.quantity});
  await save(false,true);
  return text('Separé '+command.quantity+' unidades en la línea '+ref+'. Escribe personalizar '+ref+' para elegir opciones distintas.');
 }
 if(command.kind==='customize'||command.kind==='options'||command.kind==='flow_submit'){
  const session=command.kind==='flow_submit'&&m.flow? (await c.query<{line_ref:string,group_id:string,cart_digest:string,schema_digest:string}>(
   'SELECT line_ref,group_id,cart_digest,schema_digest FROM tala_whatsapp_v2.modifier_flow_sessions WHERE sender_hash=$1 AND token_hash=$2 AND consumed_at IS NULL AND expires_at>clock_timestamp()',[sender,flowTokenHash(sender,m.flow.flowToken)])).rows[0]:undefined;
  if(command.kind==='flow_submit'&&(!session||session.cart_digest!==cartModifierDigest(state.lines)))return text('El formulario caducó o tu carrito cambió. Abre personalizar nuevamente.');
  const ref=command.kind==='flow_submit'?session!.line_ref:command.ref;
  const line=state.lines.find(x=>x.ref===ref);
  if(!line)return text('No encontré ese producto en tu carrito.');
  const current=await port.read(line);
  if(!current||!stable(line,current)||!available(current,units(state.lines,line)))return text('El precio o disponibilidad cambió. Actualiza tu carrito.');
  const groups=await readModifierGroups(c,line);
  if(!groups.length)return text('Este producto no tiene opciones adicionales configuradas.');
  const groupId=command.kind==='flow_submit'?session!.group_id:command.group;
  if(command.kind==='customize'&&!groupId)return text('Personaliza '+label(line.name)+':\n'+groups.map(g=>g.id+' · '+g.title+' (elige '+g.min+' a '+g.max+')').join('\n')+'\nEscribe personalizar '+line.ref+' GRUPO.');
  const group=groups.find(g=>g.id===groupId);
  if(!group)return text('Esa opción no existe. Escribe personalizar '+line.ref+'.');
  if(command.kind==='customize'){
   if(modifierFlowId){
    const token=await issueModifierFlow(c,{sender,lineRef:line.ref,group,groups,lines:state.lines});
    return {type:'modifier_flow',body:'Personaliza '+label(line.name)+' — '+group.title+'. Elige '+group.min+' a '+group.max+' opciones. Se aplican a cada unidad. Sin cobro.',flowId:modifierFlowId,token,product:label(line.name),group:group.title+' (elige '+group.min+' a '+group.max+')',
     options:group.options.map(o=>{const suffix=o.extraMinor==='0'?'':' (+'+money(o.extraMinor)+')';return {id:o.id,title:o.title.slice(0,30-suffix.length)+suffix};})};
   }
   return text(group.title+' (elige '+group.min+' a '+group.max+'):\n'+group.options.map(o=>o.id+' · '+o.title+' '+(o.extraMinor==='0'?'sin costo':'+'+money(o.extraMinor))).join('\n')+'\nEscribe opciones '+line.ref+' '+group.id+' ID1,ID2 (o ninguna si es opcional).');
  }
  if(session&&session.schema_digest!==schemaDigest(groups))return text('Las opciones cambiaron. Abre personalizar nuevamente.');
  const chosen=command.kind==='flow_submit'?m.flow!.options:command.options;
  let updated:ModifierState;
  try{updated=applyModifierGroup(groups,line.modifiers,group.id,chosen);}catch{return text('Selecciona opciones válidas dentro de los límites del grupo.');}
  if(session){
   const consumed=await c.query('UPDATE tala_whatsapp_v2.modifier_flow_sessions SET consumed_at=clock_timestamp() WHERE sender_hash=$1 AND token_hash=$2 AND consumed_at IS NULL AND expires_at>clock_timestamp()',[sender,flowTokenHash(sender,m.flow!.flowToken)]);
   if(consumed.rowCount!==1)return text('El formulario caducó. Abre personalizar nuevamente.');
  }
  line.modifiers=updated;await save(false,true);
  const priced=priceModifiers(groups,updated);
  return text('Guardé tus opciones para '+label(line.name)+'. Extras por unidad: '+money(priced.extraMinor)+' MXN. '+(priced.valid?'Escribe carrito para revisar el nuevo total.':'Faltan grupos obligatorios: '+priced.missing.join(', ')+'.'));
 }
 if(command.kind==='native_catalog'){
  if(!catalogId)return text('El catálogo de WhatsApp aún no está conectado.');
  const r=await c.query<{retailer_id:string,store_id:string,branch_id:string,variant_id:string,desired:MetaProduct,desired_digest:string}>(
   "SELECT retailer_id,store_id,branch_id,variant_id,desired,desired_digest FROM tala_whatsapp_v2.meta_catalog_items WHERE catalog_id=$1 AND state='simulated' AND simulated_digest=desired_digest AND desired->>'availability'='in stock' ORDER BY retailer_id LIMIT 30",[catalogId]);
  const ids:string[]=[];
  let selected:FoodOffer|undefined;
  for(const row of r.rows){
   if(catalogDigest(row.desired)!==row.desired_digest)continue;
   const current=await port.read({storeId:row.store_id,branchId:row.branch_id,variantId:row.variant_id});
   if(!current||retailerId(current)!==row.retailer_id||current.priceMinor!==String(row.desired.price)||!available(current,1))continue;
   const name=(current.storeName+' '+current.branchName).toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
   if(command.query&&!name.includes(command.query))continue;
   if(selected&&(selected.storeId!==current.storeId||selected.branchId!==current.branchId))continue;
   selected??=current;ids.push(row.retailer_id);
   if(ids.length===8)break;
  }
  if(!ids.length||!selected)return text('No hay productos sincronizados de prueba disponibles.');
  return {type:'products',body:label(selected.storeName)+' / '+label(selected.branchName)+'. Elige tus productos. Para ver otro restaurante escribe catálogo WhatsApp y su nombre. En esta prueba no se realizan compras.',catalogId,retailerIds:ids};
 }
 if(command.kind==='native'){
  const order=m.order;
  if(!order||!catalogId||order.catalogId!==catalogId||order.items.length<1||order.items.length>20)return text('No puedo importar ese catálogo. Busca productos de TALA EATS.');
  const next:Line[]=[];const refs=new Set<string>();const ids=new Set<string>();
  for(const item of order.items){
   if(ids.has(item.retailerId)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>10)return text('El carrito contiene cantidades no válidas.');
   ids.add(item.retailerId);
   const r=await c.query<{store_id:string,branch_id:string,variant_id:string,desired:MetaProduct,desired_digest:string}>(
    "SELECT store_id,branch_id,variant_id,desired,desired_digest FROM tala_whatsapp_v2.meta_catalog_items WHERE catalog_id=$1 AND retailer_id=$2 AND state='simulated' AND simulated_digest=desired_digest AND desired->>'availability'='in stock'",[catalogId,item.retailerId]);
   const row=r.rows[0];
   if(!row||catalogDigest(row.desired)!==row.desired_digest)return text('Hay productos no disponibles o pendientes de sincronización. Actualiza el catálogo.');
   const current=await port.read({storeId:row.store_id,branchId:row.branch_id,variantId:row.variant_id});
   if(!current||retailerId(current)!==item.retailerId||!available(current,item.quantity))return text('Un producto ya no está disponible. Actualiza el catálogo.');
   if(current.priceMinor!==item.displayMinor||current.priceMinor!==String(row.desired.price))return text('El precio del catálogo cambió. Actualiza el catálogo antes de enviar tu carrito.');
   if(next.some(x=>x.storeId!==current.storeId||x.branchId!==current.branchId))return text('Envía un carrito por restaurante y sucursal.');
   let ref:string;do{ref=randomBytes(4).toString('hex');}while(refs.has(ref));refs.add(ref);
   next.push({...current,ref,quantity:item.quantity});
  }
  if(state.lines.length)return text('Ya tienes un carrito activo. Escribe vaciar carrito y vuelve a enviar la selección de WhatsApp si deseas reemplazarlo.');
  const quote=quoteOrder({lines:next.map(x=>({unitMinor:BigInt(x.priceMinor),quantity:x.quantity})),fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  state.lines=next;state.choices=[];await save(true,true);
  return text('Importé tu carrito de WhatsApp (prueba, recoger):\n'+next.map(x=>x.ref+' · '+x.quantity+' × '+label(x.name)+' / '+label(x.label)).join('\n')+'\nProductos: '+money(quote.itemsMinor)+'\nServicio: '+money(quote.serviceFeeMinor)+'\nTotal estimado: '+money(quote.totalMinor)+' MXN\nImporte base antes de personalizaciones. Escribe personalizar CÓDIGO para opciones. No se creó un pedido ni se realizó un cobro.');
 }
 if(command.kind==='discover'){
  const stores=await port.discover();
  return text(stores.length?'Restaurantes de prueba abiertos en Tala (recoger):\n'+stores.slice(0,10).map(x=>'- '+label(x.name)+' / '+label(x.branchName)).join('\n')+'\nEscribe buscar tacos (o el producto que quieras).':'No encontré restaurantes abiertos para recoger en el catálogo de prueba.');
 }
 if(command.kind==='search'||command.kind==='preferred_search'){
  const offers=command.kind==='preferred_search'?await findPreferredOffers(port,command.preference):await port.search(command.query);
  const refs=new Set(state.lines.map(x=>x.ref));
  state.choices=offers.slice(0,8).map(o=>{let ref:string;do{ref=randomBytes(4).toString('hex');}while(refs.has(ref));refs.add(ref);return {...o,ref};});
  await save(true,false);
  if(command.kind==='preferred_search'){
   const budget=command.preference.kind==='budget'?command.preference.maxMinor:null;
   if(!state.choices.length)return text(budget!==null?'No encontré opciones en el catálogo de prueba que entren en ese presupuesto, considerando una orden y el servicio para recoger. ¿Probamos otro presupuesto o platillo?':'Por ahora no encontré esas opciones en el catálogo de prueba. ¿Buscamos otro platillo?');
   const heading=budget!==null?'Con ese presupuesto encontré estas opciones de prueba (una orden, para recoger):':'Encontré estas opciones de prueba para tus antojos:';
   return text(heading+'\n'+state.choices.map((x,i)=>(i+1)+'. '+label(x.name)+' · '+money(budget!==null?pickupEstimate(x):x.priceMinor)+' MXN · '+label(x.storeName)).join('\n')+(budget!==null?'\nIncluye tarifa de servicio para una orden. Envío y extras no incluidos.':'\nPrecios de productos; servicio y entrega se calculan al revisar el carrito.')+'\n¿Cuál prefieres? Podemos elegir una opción a la vez.');
  }
  if(natural)return text(state.choices.length?'Encontré estas opciones del catálogo DEMO:\n'+state.choices.map((x,i)=>(i+1)+'. '+label(x.name)+' · '+money(x.priceMinor)+' MXN · '+label(x.storeName)).join('\n')+'\n¿Cuál se te antoja? Por ejemplo: quiero dos del primero.':'Por ahora no encontré ese platillo en el catálogo de prueba. ¿Qué otra cosa se te antoja?');
  return text(state.choices.length?'Productos de prueba disponibles:\n'+state.choices.map(x=>x.ref+' · '+label(x.name)+' / '+label(x.label)+' · '+money(x.priceMinor)+' · '+label(x.storeName)+' / '+label(x.branchName)).join('\n')+'\nPara agregar: agregar CÓDIGO 2. Los códigos caducan en 5 minutos.':'No encontré productos disponibles con esa búsqueda.');
 }
 if(command.kind==='clear'){state.lines=[];await save(false,true);return text('Vacié tu carrito de prueba. No se realizó ningún pedido.');}
 if(command.kind==='remove'){
  if(!state.lines.some(x=>x.ref===command.ref))return text('No encontré ese código en tu carrito.');
  state.lines=state.lines.filter(x=>x.ref!==command.ref);await save(false,true);return text('Producto eliminado. Escribe carrito para revisar.');
 }
 if(command.kind==='quantity'){
  const line=state.lines.find(x=>x.ref===command.ref);
  if(!line)return text('No encontré ese código en tu carrito.');
  const current=await port.read(line);
  if(!current||!stable(line,current)||(units(state.lines,line,line.ref)+command.quantity>10||!available(current,units(state.lines,line,line.ref)+command.quantity)))
   return text('El precio o la disponibilidad cambió. Quita el producto y búscalo nuevamente.');
  line.quantity=command.quantity;
  await save(false,true);
  return text('Cantidad actualizada a '+command.quantity+'. Escribe carrito para revisar el total.');
 }
 if(command.kind==='add'){
  const selected=state.choices.find(x=>x.ref===command.ref);
  if(!selected)return text('Ese código no está disponible en tu búsqueda actual. Busca el producto de nuevo.');
  const current=await port.read(selected);
  if(!current||!stable(selected,current))return text('El precio o la disponibilidad cambió. Busca el producto nuevamente antes de agregarlo.');
  if(state.lines.some(x=>x.storeId!==current.storeId||x.branchId!==current.branchId))return text('Tu carrito pertenece a otro restaurante o sucursal. Vacíalo primero si deseas cambiar.');
  const previous=state.lines.find(x=>same(x,current)&&!x.modifiers&&!x.note);
  if(previous&&!stable(previous,current))return text('El producto cambió desde que lo agregaste. Quita la línea anterior y vuelve a buscarlo.');
  const quantity=(previous?.quantity??0)+command.quantity;
  if(units(state.lines,current)+command.quantity>10||!available(current,units(state.lines,current)+command.quantity)||(!previous&&state.lines.length>=20))return text('No puedo agregar esa cantidad al carrito. Revisa disponibilidad o reduce la cantidad.');
  if(previous)previous.quantity=quantity;else{
   let ref=selected.ref;while(state.lines.some(x=>x.ref===ref))ref=randomBytes(4).toString('hex');
   state.lines.push({...current,ref,quantity});
  }
  await save(false,true);
  if(natural)return {type:'buttons',body:'Agregué '+command.quantity+' × '+label(current.name)+' a tu carrito. ¿Te gustaría añadir algo más?',buttons:[{id:'food.nav_cart',title:'Ver mi carrito'},{id:'food.catalog',title:'Seguir buscando'},{id:'food.nav_review',title:'Revisar pedido'}]};
  return text('Agregué '+command.quantity+' × '+label(current.name)+'. Escribe carrito para ver el total estimado. Todavía no se reserva inventario.');
 }
 if(!state.lines.length)return text(natural?'Todavía no tienes nada en tu carrito. ¿Qué se te antoja? Te ayudo a encontrarlo.':'Tu carrito de prueba está vacío. Escribe buscar y el nombre del producto.');
 for(const line of state.lines){
  const current=await port.read(line);
  if(!current||!stable(line,current)||!available(current,units(state.lines,line))||units(state.lines,line)>10)return text('Tu carrito cambió: '+label(line.name)+' ('+line.ref+'). Quita ese producto y búscalo de nuevo. No se generó un cobro.');
 }
 const pricedLines:{unitMinor:bigint,quantity:number,description:string,schema:string}[]=[];
 for(const line of state.lines){
  const groups=await readModifierGroups(c,line);
  const priced=priceModifiers(groups,line.modifiers);
  if(!priced.valid)return text('Completa o actualiza las opciones de '+label(line.name)+'. Escribe personalizar '+line.ref+'. No se puede confirmar el carrito todavía.');
  pricedLines.push({unitMinor:BigInt(line.priceMinor)+priced.extraMinor,quantity:line.quantity,description:priced.labels.join(', '),schema:schemaDigest(groups)});
 }
 const quote=quoteOrder({lines:pricedLines,
 fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
 const digest=createHash('sha256').update(JSON.stringify({
  policy:quote.policyVersion,items:quote.itemsMinor.toString(),service:quote.serviceFeeMinor.toString(),total:quote.totalMinor.toString(),
  schemas:pricedLines.map(x=>x.schema),lines:state.lines.map(x=>[x.storeId,x.branchId,x.variantId,x.version,x.priceMinor,x.quantity,x.name,x.label,x.modifiers?.schemaDigest??null,x.modifiers?.selections?.map(s=>[s.groupId,s.optionIds])??[],x.note??null])
 })).digest('hex');
 if(delivery&&(command.kind==='delivery_interest'||command.kind==='delivery_location'||command.kind==='delivery_confirm')){
  return handleDeliveryQuote(c,{sender,cartDigest:digest,storeId:state.lines[0]!.storeId,branchId:state.lines[0]!.branchId,lines:pricedLines,port:delivery,messageTimestamp:m.timestamp,command:command.kind==='delivery_interest'?'request':command.kind==='delivery_location'?'location':'confirm',...(m.location?{point:m.location}:{}),...(command.kind==='delivery_confirm'?{code:command.code}:{})});
 }
 if(command.kind==='confirm'){
  const proof=createHash('sha256').update(sender+'|'+command.code).digest('hex');
  if(!saved?.review_active||saved.review_hash!==proof||saved.review_digest!==digest||saved.reviewed_at)
   return text('La confirmación no es válida o ya fue utilizada. Escribe revisar carrito para generar otra.');
  const confirmed=await c.query("UPDATE tala_whatsapp_v2.food_drafts SET reviewed_at=clock_timestamp() WHERE sender_hash=$1 AND review_hash=$2 AND review_digest=$3 AND review_until>clock_timestamp() AND cart_until>clock_timestamp() AND reviewed_at IS NULL",[sender,proof,digest]);
  if(confirmed.rowCount!==1)return text('La confirmación caducó. Escribe revisar carrito.');
  if(natural)return {type:'buttons',body:'¡Listo! Confirmaste tu selección DEMO. Total estimado: '+money(quote.totalMinor)+' MXN. Para una compra real necesitaremos tu cuenta y verificar entrega y pago. No se creó ningún pedido ni cobro.',buttons:[{id:'food.nav_register_customer',title:'Conocer registro'},{id:'food.nav_cart',title:'Ver mi carrito'}]};
  return text('Confirmaste el contenido de tu carrito de prueba. Total estimado: '+money(quote.totalMinor)+' MXN. No es un pedido, no se reservó inventario ni se realizó un pago.');
 }
 if(command.kind==='review'){
  const details=state.lines.map((x,i)=>x.quantity+' × '+label(x.name)+' / '+label(x.label)+(pricedLines[i]!.description?' ('+pricedLines[i]!.description+')':'')+(x.note?' · Nota: '+x.note:'')+' = '+money(pricedLines[i]!.unitMinor*BigInt(x.quantity))).join('\n');
  if(details.length>3500)return text('El detalle completo supera el límite de un mensaje. Reduce las líneas de tu carrito antes de confirmarlo.');
  const useFlow=!!reviewFlowId&&details.length<=850;
  const code=randomBytes(useFlow?24:8).toString('hex');
  const proof=createHash('sha256').update(sender+'|'+code).digest('hex');
  const created=await c.query("UPDATE tala_whatsapp_v2.food_drafts SET review_hash=$2,review_digest=$3,review_until=LEAST(cart_until,clock_timestamp()+interval '5 minutes'),reviewed_at=NULL WHERE sender_hash=$1 AND cart_until>clock_timestamp()",[sender,proof,digest]);
  if(created.rowCount!==1)return text('Tu carrito caducó. Busca productos nuevamente.');
  if(useFlow)return {type:'review_flow',body:'Revisa el contenido de tu carrito. Solo recogida en esta prueba; no se realizará un pedido ni un pago.',flowId:reviewFlowId!,token:code,summary:details+'\nProductos: '+money(quote.itemsMinor)+'\nServicio: '+money(quote.serviceFeeMinor)+'\nTotal estimado: '+money(quote.totalMinor)+' MXN'};
  if(natural&&details.length<=800)return {type:'buttons',body:'Revisa tu selección de prueba:\n'+details+'\nProductos: '+money(quote.itemsMinor)+'\nServicio: '+money(quote.serviceFeeMinor)+'\nTotal estimado: '+money(quote.totalMinor)+' MXN\nSolo confirmación del contenido, sin cobro.',buttons:[{id:'food.review_'+code,title:'Confirmar selección'},{id:'food.nav_cart',title:'Volver al carrito'}]};
  return text('Revisa tu carrito de prueba:\n'+details+'\nProductos: '+money(quote.itemsMinor)+'\nServicio: '+money(quote.serviceFeeMinor)+'\nTotal estimado: '+money(quote.totalMinor)+' MXN\nPara confirmar solo el contenido escribe: confirmar carrito '+code+'\nCaduca en 5 minutos o al cambiar el carrito. Sin reserva ni cobro.');
 }
 if(natural){
  const summary='Tu carrito DEMO:\n'+state.lines.map((x,i)=>(i+1)+'. '+x.quantity+' × '+label(x.name)+' = '+money(pricedLines[i]!.unitMinor*BigInt(x.quantity))).join('\n')+'\nProductos: '+money(quote.itemsMinor)+'\nServicio: '+money(quote.serviceFeeMinor)+'\nTotal estimado: '+money(quote.totalMinor)+' MXN. Sin cobro ni envío cotizado.';
  if(summary.length<=1024)return {type:'buttons',body:summary,buttons:[{id:'food.nav_review',title:'Revisar pedido'},{id:'food.catalog',title:'Seguir buscando'}]};
  return text(summary.slice(0,4096));
 }
 return text('Carrito de prueba — recoger en tienda:\n'+state.lines.map((x,i)=>x.ref+' · '+x.quantity+' × '+label(x.name).slice(0,40)+' / '+label(x.label).slice(0,30)+(pricedLines[i]!.description?' ('+pricedLines[i]!.description.slice(0,35)+')':'')+' = '+money(pricedLines[i]!.unitMinor*BigInt(x.quantity))).join('\n')+'\nPara personalizar: personalizar CÓDIGO.\nPara separar unidades: separar CÓDIGO 1.\nPara instrucciones: nota CÓDIGO sin cebolla.\nPara cambiar unidades: cantidad CÓDIGO 2.\nPara confirmar contenido: revisar carrito.\nProductos: '+money(quote.itemsMinor)+'\nServicio: '+money(quote.serviceFeeMinor)+'\nTotal estimado: '+money(quote.totalMinor)+' MXN\nSin reserva ni pago. Envío todavía no cotizado.');
}
