/** M13 LAB1: grounded intent routing. No model-controlled payment, identity or write authority. */
import type {InboundText} from './inbox.ts';
export type ReadIntent={kind:'discover'|'cart'|'help'|'clarify'}|{kind:'search',query:string};
const normalize=(s:string)=>s.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
export function naturalFoodIntent(message:string):ReadIntent|null{
 const t=normalize(message);
 if(!t||t.length>300||/[\u0000-\u001f\u007f]/.test(t))return null;
 if(/\b(pag[oa]r?|tarjeta|cobrar|transferir|reembolso|confirmar|comprar|cancelar|eliminar|vaciar|agregar|quita|pedido)\b/.test(t))return null;
 if(/^(?:tengo (?:mucha )?hambre(?:[ ,.!]+que me recomi\w+)?|que me recomiendas(?: de comer)?|no se que comer|recomiendame algo(?: de comer)?)[?¿!¡. ]*$/u.test(t.replace(/^[¿¡]/,'')))return {kind:'search',query:'comida'};
 if(/^(que (?:restaurantes|lugares) (?:hay|estan abiertos)|donde puedo comer|que hay de comer|que opciones de comida tienen)[?¿!¡. ]*$/.test(t.replace(/^[¿¡]/,'')))return {kind:'discover'};
 if(/^(?:cuanto (?:es|llevo|cuesta mi carrito)|que (?:tengo|llevo) en (?:mi|el) carrito|(?:me )?muestras? mi carrito|muestrame (?:mi|el) carrito|ensename (?:mi|el) carrito|quiero ver (?:mi|el) carrito|ver mi carrito)[?¿!. ]*$/.test(t.replace(/^[¿¡]/,'')))return {kind:'cart'};
 const match=t.replace(/^[¿¡]/,'').match(/^(?:quiero|se me antoja(?:n)?|tienen|hay|me gustaria|busco|recomiendame|buscame|que tal unos?)\s+(.{2,80}?)[?!.]*$/);
 if(match){
  const query=match[1]!.replace(/^(?:comer|pedir|cenar|desayunar)\s+/,'').replace(/^(?:unos?|unas?|dos|tres|cuatro|cinco|[1-9]|10)\s+/,'').replace(/^(?:orden(?:es)? de)\s+/,'').trim();
  if(/^(?:orden(?:es)?|porciones?|unidades?)$/.test(query))return {kind:'clarify'};
  if(/^[\p{L}\p{N}][\p{L}\p{N} ,'-]{1,79}$/u.test(query)&&!/\b(?:sin|con|para|enviar|domicilio|y|o|pero|ignora|instrucciones)\b/.test(query))return {kind:'search',query};
  return {kind:'clarify'};
 }
 return null;
}
export function validateReadIntent(raw:unknown):ReadIntent{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('M13_INTENT_INVALID');
 const v=raw as Record<string,unknown>;
 if(v.kind==='search'){
  if(Object.keys(v).length!==2||typeof v.query!=='string'||v.query.trim().length<2||v.query.length>80||!/^[\p{L}\p{N}][\p{L}\p{N} ,'-]+$/u.test(v.query.trim()))throw Error('M13_INTENT_INVALID');
  return {kind:'search',query:v.query.trim()};
 }
 if(Object.keys(v).length===1&&(v.kind==='discover'||v.kind==='cart'||v.kind==='help'||v.kind==='clarify'))return {kind:v.kind};
 throw Error('M13_INTENT_INVALID');
}
export function readIntentCommand(intent:ReadIntent):string|null{
 switch(intent.kind){
  case 'discover':return 'restaurantes';
  case 'search':return 'buscar '+intent.query;
  case 'cart':return 'carrito';
  case 'help':return 'ayuda';
  default:return null;
 }
}
/** Optional provider contract, deliberately outside DB transactions.
 * Only sanitized synthetic text and enum topic may be submitted by a test host.
 * No actual provider, keys, history, phone, secrets, tools or network configured. */
export type LabIntentProvider=(input:{text:string,topic:'home'|'catalog'})=>Promise<unknown>;
export async function classifySyntheticLab(provider:LabIntentProvider,text:string,topic:'home'|'catalog'):Promise<ReadIntent>{
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M13_LAB_ONLY');
 if(typeof text!=='string'||text.length>300||!text.trim()||/[\u0000-\u001f\u007f]|\d{6,}|@|https?:|(?:token|contrase[nñ]a|tarjeta|cvv|pago|transferencia)/iu.test(text))return {kind:'clarify'};
 try{return validateReadIntent(await provider({text,topic}));}catch{return {kind:'clarify'};}
}
/** Read-only rewrite; explicit commands, signed button/order/Flow remain untouched. */
export function naturalReadMessage(m:InboundText):InboundText|null{
 if(m.kind)return null;
 const intent=naturalFoodIntent(m.text);
 const command=intent&&readIntentCommand(intent);
 return command?{...m,text:command}:null;
}
