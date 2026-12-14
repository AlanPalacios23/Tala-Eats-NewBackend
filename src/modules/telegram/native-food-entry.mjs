// Explicit Food context, native customer proof, read-only M6 discovery.
// The mode is a presentation preference, never an account or payment authority.
import {normalizeCustomerText} from './customer-intents.mjs';
import {catalogReply} from './catalog-reader.mjs';
import {isWithdrawal} from './onboarding.mjs';
export const NATIVE_FOOD_APPROVAL='I_APPROVE_SYNTHETIC_NATIVE_FOOD_ENTRY_ONLY';
export const cleanNativeFoodMode=v=>v==='pickup'||v==='delivery'?v:null;
export function nativeFoodEntryIntent(raw){
 if(typeof raw!=='string'||raw.length>120||/[\u0000-\u001f\u007f]/.test(raw))return null;
 const t=normalizeCustomerText(raw);
 if(/^(?:tala eats food|food|quiero pedir comida para recoger|ver restaurantes para recoger|pedir para recoger)$/.test(t))return 'pickup-discovery';
 if(/^(?:quiero pedir comida a domicilio|pedir a domicilio|quiero comida a domicilio|entrega a domicilio)$/.test(t))return 'delivery-entry';
 if(/^(?:volver al menu de mesa|regresar al menu de mesa|volver a mi mesa)$/.test(t))return 'table-return';
 return null;
}
const keyboard={keyboard:[[{text:'Ver restaurantes para recoger'}],[{text:'Pedir a domicilio'}],[{text:'Volver al menú de mesa'}]],resize_keyboard:true,one_time_keyboard:true};
export function createNativeFoodEntry({env,registration,allowed}){
 if(env?.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL!==NATIVE_FOOD_APPROVAL||typeof registration?.withCustomer!=='function'||!(allowed instanceof Set))throw Error('TELEGRAM_NATIVE_FOOD_DISABLED');
 function intent(update,session){
  const m=update?.message;
  if(!m||m.contact||m.chat?.type!=='private'||m.chat.id!==m.from?.id||m.from.is_bot!==false||!allowed.has(String(m.from.id))||typeof m.text!=='string'||m.text.length>500||/[\u0000-\u001f\u007f]/.test(m.text))return null;
  const explicit=nativeFoodEntryIntent(m.text),mode=cleanNativeFoodMode(session?.nativeFoodMode);
  if(explicit==='table-return')return mode?explicit:null;
  if(explicit)return explicit;
  if(!mode)return null;
  const t=normalizeCustomerText(m.text);
  if(isWithdrawal(m.text)||/^onboard:/.test(t)||/^(?:terminos y condiciones|terminos|aviso de privacidad|privacidad|acepto la demostracion)$/.test(t))return null;
  if(mode==='pickup'&&/^(?:restaurantes|ver restaurantes|menu|ver menu|catalogo|ver catalogo)$/.test(t))return 'pickup-discovery';
  return 'food-context';
 }
 return {
  matches:(update,session)=>Boolean(intent(update,session)),
  async handle(update,port,session={}){
   const mode=intent(update,session);if(!mode)return null;
   if(typeof port?.discover!=='function')throw Error('TELEGRAM_NATIVE_FOOD_CATALOG_REQUIRED');
   try{
    const result=await registration.withCustomer(update,async()=>{
     if(mode==='table-return')return {next:null,reply:{text:'Volviste al servicio en mesa. Escanea el QR de tu mesa si todavía no tienes una visita activa.',reply_markup:{keyboard:[[{text:'Ver menú'}],[{text:'Mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}}};
     if(mode==='delivery-entry')return {next:'delivery',reply:{text:'Estás en TALA EATS Food. La entrega a domicilio todavía no está habilitada en este piloto. Puedes consultar restaurantes para recoger; no se creó ningún pedido.',reply_markup:keyboard}};
     if(mode==='food-context')return {next:cleanNativeFoodMode(session.nativeFoodMode),reply:{text:'Estás en Food. Por ahora puedes consultar restaurantes para recoger. El carrito, el pago y las entregas aún no están habilitados aquí. Para consultar tu mesa, elige volver al menú de mesa.',reply_markup:keyboard}};
     // Read-only directory contract; no callbacks or cart state.
     const reply=await catalogReply('ver restaurantes',{}, {discover:()=>port.discover()});
     return {next:'pickup',reply:{text:reply?.text?'TALA EATS Food · Recogida de prueba\n'+reply.text+'\nLa compra todavía no está habilitada desde este acceso.':'El directorio de prueba no está disponible.',reply_markup:keyboard}};
    });
    // Apply the preference only after the native proof transaction succeeds.
    if(result.next)session.nativeFoodMode=result.next;else delete session.nativeFoodMode;
    return result.reply;
   }catch(e){
    if(['TELEGRAM_CURRENT_CONSENT_REQUIRED','TELEGRAM_NATIVE_CONTACT_REQUIRED','TELEGRAM_NATIVE_ACCOUNT_REQUIRED'].includes(e?.message))return {text:'Primero acepta las condiciones del piloto y vincula tu cuenta de prueba de Telegram.',reply_markup:{keyboard:[[{text:'Registrar mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}};
    return {text:'No pude verificar tu acceso a Food. No se consultaron datos de una cuenta ajena ni se creó un pedido.'};
   }
  }
 };
}
