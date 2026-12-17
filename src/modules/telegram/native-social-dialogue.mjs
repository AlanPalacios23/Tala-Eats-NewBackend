// P5.1: small, deterministic conversational courtesies. No implied transaction or model call.
import {normalizeCustomerText} from './customer-intents.mjs';
export function nativeSocialIntent(raw){
 if(typeof raw!=='string'||raw.length>100||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const t=normalizeCustomerText(raw).replace(/[,\s]+/g,' ').trim();
 if(/^(?:hola|holi|buenas|que tal|hola que tal|buen dia|buenos dias|buenas tardes|buenas noches|hola buenas|hola buenos dias|hola buenas tardes|hola buenas noches)$/.test(t))return {kind:'greeting',period:t.includes('noches')?'evening':t.includes('tardes')?'afternoon':t.includes('dia')?'morning':null};
 if(/^(?:gracias|muchas gracias|mil gracias|te agradezco|gracias por la ayuda|gracias por tu ayuda|muchisimas gracias)$/.test(t))return {kind:'thanks'};
 if(/^(?:que puedes hacer|como me puedes ayudar|en que me puedes ayudar|me ayudas|necesito ayuda|ayuda)$/.test(t))return {kind:'help'};
 return null;
}
export function nativeSocialReply(intent,mode,{deliveryAvailable=true}={}){
 if(!['pickup','delivery','table'].includes(mode)||!intent)return null;
 const guide=mode==='table'?'Puedo mostrarte el menú de esta mesa y ayudarte a elegir según tus gustos o presupuesto.':mode==='pickup'?'Puedo ayudarte a encontrar restaurantes y platillos para recoger, comparar precios o revisar tu carrito.':deliveryAvailable?'Puedo ayudarte a buscar platillos a domicilio y consultar el costo de envío cuando cotices tu carrito.':'El domicilio todavía no está habilitado en este piloto. Podemos buscar restaurantes para recoger.';
 if(intent.kind==='thanks')return {text:'¡Con gusto! Si necesitas algo más, aquí estoy.'};
 if(intent.kind==='help')return {text:guide+' Cuéntame qué necesitas.'};
 if(intent.kind==='greeting'){
  const hello=({morning:'¡Buenos días!',afternoon:'¡Buenas tardes!',evening:'¡Buenas noches!'})[intent.period]??'¡Hola!';
  return {text:hello+' '+guide+' ¿Qué se te antoja hoy?'};
 }
 return null;
}
