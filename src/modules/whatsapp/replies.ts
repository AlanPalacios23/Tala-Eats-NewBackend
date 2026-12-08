/** M12 LAB2: deterministic reply contract, not AI or commerce execution. */
import type {InboundText} from './inbox.ts';
export type Reply={type:'text',body:string}|{type:'buttons',body:string,buttons:readonly {id:string,title:string}[]}|{type:'products',body:string,catalogId:string,retailerIds:readonly string[]}|{type:'modifier_flow',body:string,flowId:string,token:string,product:string,group:string,options:readonly {id:string,title:string}[]}|{type:'review_flow',body:string,flowId:string,token:string,summary:string}|{type:'location_request',body:string};
export const foodButtonId=/^food\.(?:(?!(?:accept_|review_|batch_))[a-z_]{1,40}|accept_[a-f0-9]{24}|batch_[a-f0-9]{24}|review_[a-f0-9]{16})$/;
const phone=/^[1-9][0-9]{7,14}$/;
const validBody=(s:unknown,max:number):s is string=>typeof s==='string'&&s.trim().length>0&&s.length<=max&&!s.includes('\0');
export function buildReplyPayload(to:string,reply:Reply){
 if(!phone.test(to)||!reply||!validBody(reply.body,reply.type==='text'?4096:1024))throw Error('M12_REPLY_INVALID');
 const base={messaging_product:'whatsapp',recipient_type:'individual',to};
 if(reply.type==='text')return {...base,type:'text',text:{preview_url:false,body:reply.body}};
 if(reply.type==='location_request')return {...base,type:'interactive',interactive:{type:'location_request_message',body:{text:reply.body},action:{name:'send_location'}}};
 if(reply.type==='review_flow'){
  if(!/^[0-9]{8,20}$/.test(reply.flowId)||!/^[a-f0-9]{48}$/.test(reply.token)||!validBody(reply.summary,1024))throw Error('M12_REPLY_INVALID');
  return {...base,type:'interactive',interactive:{type:'flow',body:{text:reply.body},action:{name:'flow',
   parameters:{flow_message_version:'3',flow_id:reply.flowId,flow_token:reply.token,flow_cta:'Revisar carrito',mode:'draft',
    flow_action:'navigate',flow_action_payload:{screen:'REVIEW_CART',data:{summary:reply.summary}}}}}};
 }
 if(reply.type==='modifier_flow'){
  if(!/^[0-9]{8,20}$/.test(reply.flowId)||!/^[a-f0-9]{48}$/.test(reply.token)||
     !validBody(reply.product,120)||!validBody(reply.group,100)||!Array.isArray(reply.options)||reply.options.length<1||reply.options.length>8||
     new Set(reply.options.map(x=>x.id)).size!==reply.options.length||
     !reply.options.every(x=>/^[a-z][a-z0-9_]{0,23}$/.test(x.id)&&validBody(x.title,30)))throw Error('M12_REPLY_INVALID');
  return {...base,type:'interactive',interactive:{type:'flow',body:{text:reply.body},action:{name:'flow',
   parameters:{flow_message_version:'3',flow_id:reply.flowId,flow_token:reply.token,flow_cta:'Personalizar',mode:'draft',
    flow_action:'navigate',flow_action_payload:{screen:'CUSTOMIZE',data:{product:reply.product,group:reply.group,options:reply.options}}}}}};
 }
 if(reply.type==='products'){
  if(!/^[0-9]{8,20}$/.test(reply.catalogId)||!Array.isArray(reply.retailerIds)||reply.retailerIds.length<1||reply.retailerIds.length>30||
     new Set(reply.retailerIds).size!==reply.retailerIds.length||!reply.retailerIds.every(id=>/^te-food-[a-f0-9]{40}$/.test(id)))throw Error('M12_REPLY_INVALID');
  return {...base,type:'interactive',interactive:{type:'product_list',header:{type:'text',text:'TALA EATS — prueba'},
   body:{text:reply.body},action:{catalog_id:reply.catalogId,sections:[{title:'Productos disponibles',product_items:reply.retailerIds.map(id=>({product_retailer_id:id}))}]}}};
 }
 if(reply.type!=='buttons'||!Array.isArray(reply.buttons)||reply.buttons.length<1||reply.buttons.length>3)throw Error('M12_REPLY_INVALID');
 const ids=new Set<string>(),titles=new Set<string>();
 const buttons=reply.buttons.map(b=>{
  if(!b||!foodButtonId.test(b.id)||!validBody(b.title,20)||ids.has(b.id)||titles.has(b.title))throw Error('M12_REPLY_INVALID');
  ids.add(b.id);titles.add(b.title);
  return {type:'reply',reply:{id:b.id,title:b.title}};
 });
 return {...base,type:'interactive',interactive:{type:'button',body:{text:reply.body},action:{buttons}}};
}
export function serviceWindowOpen(timestamp:string,nowMs=Date.now()){
 if(!/^[0-9]{10}$/.test(timestamp)||!Number.isFinite(nowMs))return false;
 const age=nowMs-Number(timestamp)*1000;
 // Conservative 24h since the particular triggering message, never extend on a replay.
 return age>=0&&age<24*60*60*1000;
}
export function chooseLabReply(m:InboundText):Reply{
 const text=m.text.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
 if((m.kind==='button'&&m.text==='food.catalog')||(!m.kind&&/^(menu|restaurantes|comida)$/.test(text)))
  return {type:'text',body:'Estamos preparando el catálogo de restaurantes de Tala. Aún no puedo consultar disponibilidad ni aceptar pedidos en esta prueba.'};
 if(m.kind==='button'&&m.text==='food.orders')
  return {type:'text',body:'El seguimiento de pedidos todavía no está conectado. No compartiré información de pedidos sin verificar tu identidad.'};
 if(m.kind==='button'&&m.text==='food.help')
  return {type:'text',body:'Soy el asistente de prueba de TALA EATS. Por ahora no puedo realizar compras ni gestionar pagos.'};
 return {type:'buttons',body:'¡Hola! Soy el asistente de TALA EATS. Estamos en una prueba del servicio. ¿En qué te puedo ayudar?',
  buttons:[{id:'food.catalog',title:'Ver restaurantes'},{id:'food.orders',title:'Mis pedidos'},{id:'food.help',title:'Ayuda'}]};
}
/** Graph request contract only. No network call or access token in LAB2. */
export function graphMessageRequest(phoneNumberId:string,version:string,to:string,reply:Reply){
 if(!/^[0-9]{8,20}$/.test(phoneNumberId)||!/^v[1-9][0-9]?\.[0-9]$/.test(version))throw Error('M12_GRAPH_CONFIG_INVALID');
 return {url:'https://graph.facebook.com/'+version+'/'+phoneNumberId+'/messages',
  method:'POST' as const,body:buildReplyPayload(to,reply)};
}
