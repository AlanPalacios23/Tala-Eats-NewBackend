/** M12 LAB3: bounded context; never treats WhatsApp identity as authorization. */
import {createHmac,randomBytes} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {InboundText} from './inbox.ts';
import {foodCommand,handleFoodCommand} from './food-catalog.ts';
import {chooseLabReply,type Reply} from './replies.ts';
import {whatsappTx,type WhatsAppLabConfig} from './db.ts';

import {socialReplies,type ModelSuggestion} from './conversation-context.ts';
import {compoundTurn,joinCompoundReplies,policyPart} from './compound-turn.ts';
import {recoveryReply} from './conversation-recovery.ts';
import {eventFor,recordSemanticEvent,readSemanticMemory} from './semantic-memory.ts';
import {serviceTopic,serviceReply} from './service-guidance.ts';
import {registrationInterest} from './registration-interest.ts';
import {prepareBotNavigation} from './bot-navigation.ts';
import {prepareAiProposal} from './ai-proposals.ts';
import {naturalReadMessage,naturalFoodIntent} from './intelligence.ts';

type Topic='home'|'catalog'|'orders'|'help'|'link';
const hash=(key:Buffer,label:string,value:string)=>createHmac('sha256',key).update(label+'\0'+value).digest('hex');
const senderHash=(config:WhatsAppLabConfig,sender:string)=>hash(config.inboxKey,'m12/sender/v1',sender);
const lockSender=(c:PoolClient,sender:string)=>c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,1212))",[sender]);
const normalized=(s:string)=>s.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
function intent(m:InboundText,prior:Topic):Topic{
 const value=normalized(m.text);
 if(m.kind==='button'){
  if(value==='food.catalog')return 'catalog';
  if(value==='food.orders')return 'orders';
  if(value==='food.help')return 'help';
  if(value==='food.link')return 'link';
  return 'home';
 }
 if(/^(hola|inicio|menu principal|cancelar)$/.test(value))return 'home';
 if(/^(vincular cuenta|vincular mi cuenta)$/.test(value))return 'link';
 if(/\b(restaurantes?|menu|comida|catalogo)\b/.test(value))return 'catalog';
 if(/\b(pedido|pedidos|seguimiento)\b/.test(value))return 'orders';
 if(/\b(ayuda|soporte)\b/.test(value))return 'help';
 if(/^(si|no|ok|y eso|cuanto cuesta|cuales|cual)$/.test(value))return prior;
 return 'home';
}
/** Called only inside the same transaction as the exclusive outbox claim. */
export async function prepareContextReply(c:PoolClient,config:WhatsAppLabConfig,messageHash:string,m:InboundText,readSuggestion?:{priorHash:string|null,suggestion:ModelSuggestion}):Promise<Reply|null>{
 const sender=senderHash(config,m.sender);
 await lockSender(c,sender);
 const existing=await c.query<{topic:Topic,last_provider_second:string,last_message_hash:string,active:boolean}>(
  'SELECT topic,last_provider_second::text,last_message_hash,expires_at>clock_timestamp() AS active FROM tala_whatsapp_v2.conversations WHERE sender_hash=$1',[sender]);
 const previous=existing.rows[0];
 if(previous&&BigInt(previous.last_provider_second)>BigInt(m.timestamp))return null;
 const prior=previous?.active?previous.topic:'home';
 // A verified sender may combine a public question and a read operation. Never execute a compound write.
 if(config.advancedTurnsEnabled===true&&config.conversationalUx===true&&!m.kind&&config.foodCatalog){
  const navState=await c.query<{selected_space:'customer'|'merchant'|'driver'}>("SELECT selected_space FROM tala_whatsapp_v2.bot_navigation WHERE sender_hash=$1 AND expires_at>clock_timestamp()",[sender]);
  const parts=compoundTurn(m,navState.rows[0]?.selected_space??null,prior);
  if(parts){
   const answers:Reply[]=[];
   for(const part of parts){
    if(part.kind==='policy')answers.push(policyPart(part));
    else{
     const reply=await handleFoodCommand(c,sender,part.message,prior,config.foodCatalog,config.nativeCatalogId,config.modifierFlowId,config.reviewFlowId,config.delivery,true);
     if(reply)answers.push(reply);
    }
   }
   const joined=joinCompoundReplies(answers);
   if(joined){
    const read=parts.some(p=>p.kind==='read');
    if(read)await c.query("INSERT INTO tala_whatsapp_v2.bot_navigation(sender_hash,selected_space,expires_at) VALUES($1,'customer',clock_timestamp()+interval '30 minutes') ON CONFLICT(sender_hash) DO UPDATE SET selected_space='customer',expires_at=excluded.expires_at",[sender]);
    await c.query("INSERT INTO tala_whatsapp_v2.conversations(sender_hash,topic,last_provider_second,last_message_hash,expires_at) VALUES($1,$2,$3,$4,clock_timestamp()+interval '30 minutes') ON CONFLICT(sender_hash) DO UPDATE SET topic=excluded.topic,last_provider_second=excluded.last_provider_second,last_message_hash=excluded.last_message_hash,expires_at=excluded.expires_at,updated_at=clock_timestamp()",[sender,read?'catalog':prior,m.timestamp,messageHash]);
    if(config.semanticMemoryEnabled===true)await recordSemanticEvent(c,sender,read?'discovery':'support');
    return joined;
   }
   // Never reroute or repeat a read after it has updated the current selection.
   await c.query("INSERT INTO tala_whatsapp_v2.conversations(sender_hash,topic,last_provider_second,last_message_hash,expires_at) VALUES($1,$2,$3,$4,clock_timestamp()+interval '30 minutes') ON CONFLICT(sender_hash) DO UPDATE SET topic=excluded.topic,last_provider_second=excluded.last_provider_second,last_message_hash=excluded.last_message_hash,expires_at=excluded.expires_at,updated_at=clock_timestamp()",[sender,prior,m.timestamp,messageHash]);
   return {type:'text',body:'Tengo información para ambas preguntas, pero prefiero responderlas por separado para que no se corte el mensaje. ¿Cuál revisamos primero?'};
  }
 }
 const guidance=config.serviceGuidanceEnabled===true&&config.conversationalUx===true?await (async()=>{
  const direct=serviceTopic(m);if(direct)return serviceReply(direct);
  if(m.kind)return null;
  const selected=await c.query<{selected_space:'customer'|'merchant'|'driver'}>("SELECT selected_space FROM tala_whatsapp_v2.bot_navigation WHERE sender_hash=$1 AND expires_at>clock_timestamp()",[sender]);
  const contextual=serviceTopic(m,selected.rows[0]?.selected_space??null);
  return contextual?serviceReply(contextual):null;
 })():null;
 const registration=!guidance&&config.conversationalUx===true?await registrationInterest(c,sender,m):null;
 const proposalFromModel=!guidance&&!registration&&!m.kind&&readSuggestion&&readSuggestion.priorHash===(previous?.active?previous.last_message_hash:null)?readSuggestion.suggestion:null;
 const suggested=proposalFromModel?.kind==='command'?{...m,text:proposalFromModel.command}:m;
 const social=proposalFromModel?.kind==='social'?{type:'text' as const,body:socialReplies[proposalFromModel.style]}:null;
 const nav=!guidance&&!registration&&!social&&config.botNavigationEnabled===true?await prepareBotNavigation(c,sender,suggested,config.conversationalUx===true):null;
 let navReply=guidance??registration??social??(nav&&'reply' in nav?nav.reply:null);
 if(!navReply&&config.batchConversationEnabled===true&&config.conversationalUx===true&&!m.kind&&/^(?:no|no gracias|mejor no|dejalo|no lo agregues|no los agregues)[.!? ]*$/.test(normalized(m.text))){
  const canceled=await c.query("UPDATE tala_whatsapp_v2.batch_proposals SET consumed_at=clock_timestamp() WHERE sender_hash=$1 AND consumed_at IS NULL AND expires_at>clock_timestamp()",[sender]);
  if(canceled.rowCount){await c.query("UPDATE tala_whatsapp_v2.ai_cart_proposals SET consumed_at=clock_timestamp() WHERE sender_hash=$1 AND consumed_at IS NULL",[sender]);navReply={type:'text',body:'Claro, cancelé la selección pendiente. No agregué nada. Tu carrito sigue igual.'};}
 }
 const unresolved=config.advancedTurnsEnabled===true&&!!nav&&'reply' in nav&&nav.unresolved===true;
 if(unresolved){
  const recent=config.semanticMemoryEnabled===true?await readSemanticMemory(c,sender):[];
  const cart=await c.query("SELECT 1 FROM tala_whatsapp_v2.food_drafts WHERE sender_hash=$1 AND cart_until>clock_timestamp() AND jsonb_array_length(lines)>0",[sender]);
  navReply={type:'text',body:recoveryReply(nav!.space,recent,!!cart.rowCount)};
 }
 const routed=nav&&'message' in nav?nav.message:suggested;
 const explicit=!navReply&&config.foodCatalog?foodCommand(routed,prior):null;
 const proposal=!navReply&&!explicit&&config.foodCatalog&&config.intelligenceEnabled===true?await prepareAiProposal(c,sender,routed,config.conversationalUx===true):null;
 const effective=proposal&&'message' in proposal?proposal.message:!navReply&&!explicit&&config.foodCatalog&&config.intelligenceEnabled===true?naturalReadMessage(routed)??routed:routed;
 const command=!navReply&&config.foodCatalog?foodCommand(effective,prior):null;
 const next=guidance||social||unresolved?prior:navReply?'home':command||proposal?'catalog':intent(routed,prior);
 await c.query("INSERT INTO tala_whatsapp_v2.conversations(sender_hash,topic,last_provider_second,last_message_hash,expires_at) VALUES($1,$2,$3,$4,clock_timestamp()+interval '30 minutes') ON CONFLICT(sender_hash) DO UPDATE SET topic=excluded.topic,last_provider_second=excluded.last_provider_second,last_message_hash=excluded.last_message_hash,expires_at=excluded.expires_at,updated_at=clock_timestamp()",
  [sender,next,m.timestamp,messageHash]);
 if(config.semanticMemoryEnabled===true)await recordSemanticEvent(c,sender,eventFor(command?.kind,!!proposal,!!registration,!!guidance,!!navReply,!!social||unresolved));
 if(navReply)return navReply;
 if(proposal&&'reply' in proposal)return proposal.reply;
 if(command&&config.foodCatalog){
  const reply=await handleFoodCommand(c,sender,effective,prior,config.foodCatalog,config.nativeCatalogId,config.modifierFlowId,config.reviewFlowId,config.delivery,config.conversationalUx===true);
  if(reply)return reply;
 }
 if(!command&&!m.kind&&config.intelligenceEnabled===true&&naturalFoodIntent(m.text)?.kind==='clarify')return {type:'text',body:'¿Qué platillo te gustaría buscar primero? Puedo mostrarte opciones y después personalizar tu carrito.'};
 if(next==='link'){
  const linked=await c.query('SELECT 1 FROM tala_whatsapp_v2.customer_links WHERE sender_hash=$1',[sender]);
  if(linked.rowCount)return {type:'text',body:'Este número ya tiene un registro de vinculación. Una revisión de identidad es necesaria para modificarlo.'};
  const code=randomBytes(16).toString('hex');
  const codeHash=hash(config.inboxKey,'m12/pair/v1',code);
  await c.query("INSERT INTO tala_whatsapp_v2.pairing_challenges(sender_hash,code_hash,expires_at) VALUES($1,$2,clock_timestamp()+interval '10 minutes') ON CONFLICT(sender_hash) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at,consumed_at=NULL",[sender,codeHash]);
  return {type:'text',body:'Código de vinculación de prueba: '+code+'. Caduca en 10 minutos. Úsalo únicamente en una sesión autenticada de TALA EATS. No envíes tu contraseña por WhatsApp.'};
 }
 if(next==='orders')return {type:'buttons',body:'Para consultar tus pedidos necesitaré verificar tu cuenta. Todavía no está habilitada la consulta de pedidos desde WhatsApp.',buttons:[{id:'food.link',title:'Vincular cuenta'},{id:'food.help',title:'Ayuda'}]};
 if(next==='catalog')return chooseLabReply({...m,kind:'button',text:'food.catalog'});
 if(next==='help')return chooseLabReply({...m,kind:'button',text:'food.help'});
 if(config.advancedTurnsEnabled===true&&config.conversationalUx===true&&!m.kind){
  const recent=config.semanticMemoryEnabled===true?await readSemanticMemory(c,sender):[];
  const cart=await c.query("SELECT 1 FROM tala_whatsapp_v2.food_drafts WHERE sender_hash=$1 AND cart_until>clock_timestamp() AND jsonb_array_length(lines)>0",[sender]);
  return {type:'text',body:recoveryReply(nav?.space??null,recent,!!cart.rowCount)};
 }
 if(config.conversationalUx===true&&!m.kind)return {type:'text',body:'No estoy seguro de haber entendido. ¿Buscas algo de comer, quieres ver tu carrito o necesitas ayuda con tu negocio o tus entregas?'};
 return chooseLabReply({...m,text:'hola'});
}
/** Internal boundary: ONLY call from the M4 authenticated host adapter. No HTTP. */
export async function consumePairingForVerifiedCustomer(config:WhatsAppLabConfig,code:string,verifiedCustomerId:string){
 if(!/^[a-f0-9]{32}$/.test(code)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(verifiedCustomerId))throw Error('M12_PAIRING_DENIED');
 const digest=hash(config.inboxKey,'m12/pair/v1',code);
 return whatsappTx(config,async c=>{
  const find=await c.query<{sender_hash:string}>('SELECT sender_hash FROM tala_whatsapp_v2.pairing_challenges WHERE code_hash=$1',[digest]);
  const sender=find.rows[0]?.sender_hash;if(!sender)throw Error('M12_PAIRING_DENIED');
  await lockSender(c,sender);
  const consumed=await c.query("UPDATE tala_whatsapp_v2.pairing_challenges SET consumed_at=clock_timestamp() WHERE sender_hash=$1 AND code_hash=$2 AND consumed_at IS NULL AND expires_at>clock_timestamp() RETURNING sender_hash",[sender,digest]);
  if(consumed.rowCount!==1)throw Error('M12_PAIRING_DENIED');
  const inserted=await c.query('INSERT INTO tala_whatsapp_v2.customer_links(sender_hash,m4_customer_id) VALUES($1,$2::uuid) ON CONFLICT DO NOTHING RETURNING sender_hash',[sender,verifiedCustomerId]);
  if(inserted.rowCount!==1)throw Error('M12_PAIRING_CONFLICT');
  return Object.freeze({linked:true as const,authorizationGranted:false as const});
 });
}
export async function revokeVerifiedCustomerLink(config:WhatsAppLabConfig,verifiedCustomerId:string){
 return whatsappTx(config,async c=>{
  const r=await c.query('UPDATE tala_whatsapp_v2.customer_links SET revoked_at=clock_timestamp() WHERE m4_customer_id=$1::uuid AND revoked_at IS NULL',[verifiedCustomerId]);
  return {revoked:r.rowCount===1,authorizationGranted:false as const};
 });
}
