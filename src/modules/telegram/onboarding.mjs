// Private synthetic onboarding only. This is NOT a published legal notice or M4 login.
import {createHash} from 'node:crypto';
import {navigationRequest} from './pilot.mjs';
import {naturalFoodIntent} from '../whatsapp/intelligence.ts';
import {miniAppButton} from './miniapp-auth.mjs';
export const POLICY_VERSION='private-demo-2026-12-v2';
const roles=new Set(['customer','merchant','driver']);
const say=text=>({text});
const terms='Términos de la demostración (borrador): acceso privado por invitación, catálogos y pedidos ficticios, sin compras, cobros, entregas ni liquidaciones reales. No introduzcas credenciales, datos bancarios ni datos de terceros.';
const privacy='Privacidad de la demostración (borrador): se valida tu identidad de Telegram y se conserva un identificador seudonimizado, tu aceptación y datos limitados de la sesión de prueba. No necesitamos nombre, correo, teléfono ni dirección reales. La sesión de prueba caduca tras siete días de inactividad; el acceso verificado caduca después de quince minutos sin renovación. Si se habilita Groq, se envían fragmentos de texto sintético para clasificación; no escribas información real ni confidencial. En PostgreSQL de laboratorio se registra la aceptación y su retiro de forma seudonimizada para verificar la prueba; ese registro se conserva hasta eliminar la base desechable. El tratamiento comercial y los documentos definitivos requieren aprobación antes del lanzamiento.';
export const POLICY_MANIFEST=Object.freeze({version:POLICY_VERSION,termsHash:createHash('sha256').update(terms).digest('hex'),privacyHash:createHash('sha256').update(privacy).digest('hex')});
export function isWithdrawal(text){const t=text.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().replace(/^[¿¡]+|[?!.]+$/g,'').trim();return t==='onboard:decline:v2'||t==='no aceptar'||t==='retirar aceptacion';}
const buttons={inline_keyboard:[[{text:'Términos y condiciones',callback_data:'onboard:terms'},{text:'Aviso de privacidad',callback_data:'onboard:privacy'}],[{text:'Aceptar y comenzar',callback_data:'onboard:accept:v2'}],[{text:'No aceptar',callback_data:'onboard:decline:v2'}]]};
const roleButtons={inline_keyboard:[[{text:'Quiero pedir comida',callback_data:'role:customer'}],[{text:'Tengo un restaurante',callback_data:'role:merchant'},{text:'Quiero ser repartidor',callback_data:'role:driver'}]]};
export function cleanOnboarding(v){
 if(!v||v.version!==POLICY_VERSION||!Number.isSafeInteger(v.acceptedAt)||v.acceptedAt<=0)return null;
 return {version:POLICY_VERSION,acceptedAt:v.acceptedAt,...(roles.has(v.role)?{role:v.role}:{})};
}
export function createDemoAccessRegistry({clock=Date.now,ttlMs=900000}={}){
 const grants=new Map();
 return {grant(id){grants.set(String(id),clock()+ttlMs);},has(id){const k=String(id),until=grants.get(k);if(!until||until<=clock()){grants.delete(k);return false;}return true;},revoke(id){grants.delete(String(id));}};
}
// Product language and mandatory environment disclosure are deliberately separate.
// This module remains private-pilot only: no production consent or commerce flag.
const welcomeCopy='¡Hola! 👋 Bienvenido a TALA EATS.\n\nTu comida favorita, a un mensaje. Cuéntame qué se te antoja y te ayudo a encontrar opciones y armar tu pedido sin salir del chat.\n\nAntes de comenzar, revisa nuestros términos y aviso de privacidad.';
const privateNotice='Acceso de prueba privado · sin compras reales ni cobros. Los Términos de la demostración y el aviso de privacidad corresponden a este piloto privado. Utiliza únicamente datos de prueba; no compartas datos personales reales ni bancarios.';
function welcome(){return {text:welcomeCopy+'\n\n'+privateNotice,reply_markup:buttons};}
function accessPrompt(mini,role){
 const markup=miniAppButton(mini,role);
 return markup?{text:'Verifica tu identidad de Telegram para entrar a la demostración. Esto no crea una cuenta de TALA EATS ni te autoriza a comprar o trabajar como operador.',reply_markup:markup}:say('La verificación de acceso todavía no está disponible. No puedo habilitar la demostración hasta conectar la Mini App.');
}
export function onboardingReply(text,session,{mini,access,subject,chatVerified=false,hasCatalog=false,foodFirst=false,now=Date.now()}){
 const t=text.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().replace(/^[¿¡]+|[?!.]+$/g,'').trim();
 if(t==='onboard:terms'||t==='terminos y condiciones'||t==='terminos')return {text:terms,reply_markup:buttons};
 if(t==='onboard:privacy'||t==='aviso de privacidad'||t==='privacidad')return {text:privacy,reply_markup:buttons};
 if(isWithdrawal(text)){
  access.revoke(subject);for(const k of Object.keys(session))delete session[k];
  return say('De acuerdo. No habilitaré la demostración. Puedes volver cuando quieras y revisar los documentos. La eliminación definitiva de datos requiere el procedimiento de privacidad.');
 }
 const accepted=cleanOnboarding(session.onboarding);
 if(!accepted)access.revoke(subject);
 if(!accepted){
  if(!['onboard:accept:v2','acepto la demostracion','acepto y comenzar','acepto los terminos y el aviso de privacidad'].includes(t))return welcome();
  for(const k of Object.keys(session))delete session[k];
  access.revoke(subject);session.onboarding={version:POLICY_VERSION,acceptedAt:now};
  if(foodFirst&&chatVerified===true){session.onboarding.role='customer';session.role='customer';session.welcomed=true;return say('¡Listo! 😊 ¿Qué se te antoja hoy?');}
  return {text:'¡Listo! 😊 ¿Cómo te gustaría empezar? Cuéntame qué se te antoja, cuántas personas van a comer o cuánto quieres gastar.',reply_markup:roleButtons};
 }
 if(!accepted.role){
  const role=navigationRequest(text);
  // A read intent can choose the customer navigation space only after consent
  // and trusted chat verification. No account, operator grant or payment is created.
  if(!role&&chatVerified===true){
   const intent=naturalFoodIntent(text);
   if(intent?.kind==='search'||intent?.kind==='discover'){
    session.onboarding={...accepted,role:'customer'};session.role='customer';session.welcomed=true;
    return null; // Process the same message via the existing conversation entrypoint.
   }
  }
  if(!role)return {text:'Cuéntame qué se te antoja o elige cómo quieres utilizar TALA EATS.',reply_markup:roleButtons};
  session.onboarding={...accepted,role};session.role=role;
  if(chatVerified===true){session.welcomed=true;const entry=say(role==='customer'?(hasCatalog?'¡Qué gusto tenerte aquí! ¿Qué se te antoja? Cuéntame qué buscas y te muestro las opciones disponibles del catálogo de prueba.':'¡Va! ¿Qué se te antoja? Hoy podemos probar tacos al pastor, hamburguesas o quesadillas de un menú ficticio. Pídeme lo que quieras por aquí.'):role==='merchant'?'¡Bienvenido! Cuéntame qué necesitas para tu restaurante. Podemos explorar la afiliación o simular un pedido desde este chat.':'¡Bienvenido! Podemos hablar de los requisitos y simular una entrega desde aquí. ¿En qué te ayudo?');const markup=miniAppButton(mini,role);return markup?{...entry,reply_markup:markup}:entry;}
  return accessPrompt(mini,role);
 }
 if(chatVerified!==true&&!access.has(subject))return accessPrompt(mini,accepted.role);
 if(['onboard:accept:v2','acepto la demostracion','acepto y comenzar','acepto los terminos y el aviso de privacidad'].includes(t))return say(chatVerified===true?'Ya aceptaste las condiciones de la demostración. ¿En qué te ayudo?':'Ya aceptaste esta versión. Tu acceso de demostración está verificado. ¿En qué te ayudo?');
 return null;
}
