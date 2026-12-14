// First Food entrypoint: explicit mode, native customer proof, read-only M6 discovery.
// No session mutation, order, payment, address or authorization derived from chat text.
import {normalizeCustomerText} from './customer-intents.mjs';
import {catalogReply} from './catalog-reader.mjs';
export const NATIVE_FOOD_APPROVAL='I_APPROVE_SYNTHETIC_NATIVE_FOOD_ENTRY_ONLY';
export function nativeFoodEntryIntent(raw){
 if(typeof raw!=='string'||raw.length>120||/[\u0000-\u001f\u007f]/.test(raw))return null;
 const t=normalizeCustomerText(raw);
 if(/^(?:tala eats food|food|quiero pedir comida para recoger|ver restaurantes para recoger|pedir para recoger|quiero recoger mi pedido)$/.test(t))return 'pickup-discovery';
 if(/^(?:quiero pedir comida a domicilio|pedir a domicilio|quiero comida a domicilio|entrega a domicilio)$/.test(t))return 'delivery-entry';
 return null;
}
export function createNativeFoodEntry({env,registration,allowed}){
 if(env?.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL!==NATIVE_FOOD_APPROVAL||typeof registration?.withCustomer!=='function'||!(allowed instanceof Set))throw Error('TELEGRAM_NATIVE_FOOD_DISABLED');
 function intent(update){
  const m=update?.message;
  if(!m||m.contact||m.chat?.type!=='private'||m.chat.id!==m.from?.id||m.from.is_bot!==false||!allowed.has(String(m.from.id)))return null;
  return nativeFoodEntryIntent(m.text);
 }
 return {
  matches:update=>Boolean(intent(update)),
  async handle(update,port){
   const mode=intent(update);if(!mode)return null;
   if(typeof port?.discover!=='function')throw Error('TELEGRAM_NATIVE_FOOD_CATALOG_REQUIRED');
   try{
    return await registration.withCustomer(update,async()=>{
     if(mode==='delivery-entry')return {text:'Estás en TALA EATS Food. La entrega a domicilio todavía no está habilitada en este piloto. Puedes consultar restaurantes para recoger; no se creó ningún pedido.',reply_markup:{keyboard:[[{text:'Ver restaurantes para recoger'}],[{text:'Ver menú'}]],resize_keyboard:true,one_time_keyboard:true}};
     // Reuse only the read-only directory contract; no callbacks or cart state.
     const reply=await catalogReply('ver restaurantes',{}, {discover:()=>port.discover()});
     return {text:reply?.text?'TALA EATS Food · Recogida de prueba\n'+reply.text+'\nLa compra todavía no está habilitada desde este acceso.':'El directorio de prueba no está disponible.'};
    });
   }catch(e){
    if(['TELEGRAM_CURRENT_CONSENT_REQUIRED','TELEGRAM_NATIVE_CONTACT_REQUIRED','TELEGRAM_NATIVE_ACCOUNT_REQUIRED'].includes(e?.message))return {text:'Primero acepta las condiciones del piloto y vincula tu cuenta de prueba de Telegram.',reply_markup:{keyboard:[[{text:'Registrar mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}};
    return {text:'No pude verificar tu acceso a Food. No se consultaron datos de una cuenta ajena ni se creó un pedido.'};
   }
  }
 };
}
