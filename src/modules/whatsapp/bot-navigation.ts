/** Role selection is navigation ONLY. It grants no account role or permission. */
import type {PoolClient} from 'pg';
import type {InboundText} from './inbox.ts';
import type {Reply} from './replies.ts';
import {parseTasteAction} from './guest-tastes.ts';
import {parseBatchRequest,parseKitchenPreference} from './multi-selection.ts';
import {discoveryPreference} from './discovery-preferences.ts';
import {naturalFoodIntent} from './intelligence.ts';
export type BotSpace='customer'|'merchant'|'driver';
type Result={space:BotSpace|null,reply:Reply,unresolved?:boolean}|{space:BotSpace,message:InboundText};
const button=(id:string,title:string)=>({id:'food.'+id,title});
const menu=(body:string,buttons:{id:string,title:string}[]):Reply=>({type:'buttons',body,buttons});
const text=(body:string):Reply=>({type:'text',body});
export function botHome(space:BotSpace|null):Reply{
 if(!space)return menu('¡Hola! Soy el asistente de TALA EATS. Pide comida o accede a tu espacio de trabajo. ¿Cómo quieres continuar? (Prueba, sin operaciones reales.)',[button('nav_customer','Pedir comida'),button('nav_merchant','Soy restaurante'),button('nav_driver','Soy repartidor')]);
 if(space==='customer')return menu('¿Qué se te antoja hoy? Puedes buscar platillos, revisar tu carrito o decirme qué necesitas.',[button('catalog','Ver restaurantes'),button('nav_cart','Mi carrito'),button('nav_more','Más opciones')]);
 if(space==='merchant')return menu('Espacio de restaurantes. Para gestionar tu negocio necesitaremos verificar tu cuenta. Por ahora puedes conocer las opciones de prueba.',[button('nav_register_merchant','Afiliar mi negocio'),button('nav_orders','Pedidos'),button('nav_more','Más opciones')]);
 return menu('Espacio de repartidores. Antes de recibir entregas debemos verificar tu identidad y disponibilidad. Explora las opciones de prueba.',[button('nav_register_driver','Solicitar registro'),button('nav_offers','Entregas'),button('nav_more','Más opciones')]);
}
export function navigateBot(space:BotSpace|null,m:InboundText,natural=false):Result{
 const normal=m.text.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
 const key=m.kind==='button'?normal:!m.kind?normal:'';
 const switchSpace=key==='food.nav_switch'||key==='cambiar perfil'||key==='cambiar espacio';
 if(switchSpace)return {space:null,reply:botHome(null)};
 const selected:BotSpace|null=['food.nav_customer','soy cliente','pedir comida','cliente'].includes(key)?'customer':['food.nav_merchant','soy restaurante','restaurante'].includes(key)?'merchant':['food.nav_driver','soy repartidor','repartidor'].includes(key)?'driver':null;
 if(selected)return {space:selected,reply:botHome(selected)};
 if(natural&&!m.kind&&/^(?:volvamos|regresemos|quiero volver|quiero regresar|quiero seguir|sigamos|regresar|volver)\s+(?:a|con|al)\s+(?:mi carrito|el carrito|carrito|mi compra|la compra)[.!?]*$/.test(key)){
  return {space:'customer',message:{...m,text:'carrito'}};
 }
 if(natural&&!m.kind&&/^(?:ahora quiero pedir comida|ahora quiero comer|volvamos a pedir comida|quiero volver a pedir comida|ahora soy cliente)[.!?]*$/.test(key))return {space:'customer',reply:menu('¡Claro! Volvemos a pedir comida. Si tienes un carrito activo, podemos retomarlo.',[button('catalog','Ver restaurantes'),button('nav_cart','Mi carrito')])};
 if(natural&&!m.kind&&/^(?:gracias|muchas gracias|mil gracias)[.!]*$/.test(key))return {space,reply:text('¡Con gusto! ¿Te ayudo con algo más?')};
 if(!space&&natural&&key==='ayuda')return {space:null,reply:text('Claro, puedo ayudarte a buscar comida o conocer cómo afiliar tu negocio o repartir. ¿Qué necesitas?')};
 if(!space&&natural&&key==='food.catalog')return {space:'customer',message:m};
 if(!space&&natural&&!m.kind){
  const food=key.replace(/^(?:hola|buenas|buenos dias|buenas tardes)[,!. ]+/, '');
  if(/\b(?:afiliar|registrar|dar de alta)\b.*\b(?:restaurante|negocio)\b/.test(key))return {space:'merchant',reply:menu('¡Qué gusto que quieras sumarte a TALA EATS! La afiliación requiere una solicitud y revisión. Te explico las condiciones antes de pedir tus datos.',[button('nav_register_merchant','Afiliar mi negocio'),button('nav_help','Ayuda'),button('nav_switch','Cambiar perfil')])};
  if(/\b(?:ser|trabajar|registrarme|inscribirme)\b.*\brepartidor\b/.test(key))return {space:'driver',reply:menu('¡Claro! Para repartir con TALA EATS necesitas solicitar tu registro y completar las verificaciones. ¿Empezamos?', [button('nav_register_driver','Solicitar registro'),button('nav_help','Ayuda'),button('nav_switch','Cambiar perfil')])};
  if(parseTasteAction(food)||parseBatchRequest(food)||parseKitchenPreference(food)||discoveryPreference(food)||naturalFoodIntent(food)||/^(restaurantes|menu|catalogo|comida|buscar\s+.{2,80}|carrito)$/.test(food))return {space:'customer',message:{...m,text:food}};
 }
 if(!space&&natural){const greeting=/^(?:hola|buenas|buenos dias|buenas tardes|buenas noches|que tal)[.!? ]*$/.test(key);return {space:null,unresolved:!greeting,reply:text(greeting?'¡Hola! Soy el asistente de TALA EATS. 😊 ¿Qué se te antoja hoy? También puedo ayudarte a afiliar tu negocio o a repartir.':'¡Claro! Cuéntame un poquito más: ¿buscas algo de comer o necesitas ayuda con TALA EATS?')};}
 if(!space)return {space:null,reply:botHome(null)};
 if(['hola','buenas','buenos dias','buenas tardes','buenas noches','inicio','menu principal','food.nav_home'].includes(key))return {space,reply:botHome(space)};
 if(key==='food.nav_more'||key==='mas opciones'){
  const buttons=space==='customer'?[button('orders','Mis pedidos'),button('nav_delivery','Entrega a domicilio'),button('nav_switch','Cambiar perfil')]:[button('nav_finance',space==='merchant'?'Finanzas':'Ganancias'),button('nav_help','Ayuda'),button('nav_switch','Cambiar perfil')];
  return {space,reply:menu('Elige una opción. Puedes escribir inicio para regresar al menú.',buttons)};
 }
 if(space==='customer'){
  if(key==='food.nav_cart'||key==='food.nav_delivery'){
   const {kind:_,...plain}=m;
   return {space,message:{...plain,text:key==='food.nav_cart'?'carrito':'entrega a domicilio'}};
  }
  return {space,message:m};
 }
 // Do not let merchant/driver navigation dispatch customer tools or write operations.
 const gated=space==='merchant'?['food.nav_orders','pedidos','food.nav_business','mi negocio','food.nav_finance','finanzas']:['food.nav_offers','entregas','food.nav_available','disponibilidad','food.nav_finance','ganancias'];
 if(gated.includes(key))return {space,reply:menu('Esta acción requiere una cuenta verificada y una integración autorizada. En esta prueba no puedo mostrar datos privados ni modificar pedidos, disponibilidad o saldos.',[button('nav_home','Volver al menú'),button('nav_switch','Cambiar perfil')])};
 if(key==='food.nav_help'||key==='ayuda'||key==='soporte')return {space,reply:text('Puedo orientarte sobre este espacio. No envíes contraseñas, documentos ni datos bancarios al chat. Escribe inicio para volver al menú o cambiar perfil para elegir otro espacio.')};
 return {space,reply:botHome(space),unresolved:natural&&!m.kind};
}
/** Runs under the existing per-sender transaction lock and ordering guard. */
export async function prepareBotNavigation(c:PoolClient,sender:string,m:InboundText,natural=false){
 const r=await c.query<{selected_space:BotSpace}>('SELECT selected_space FROM tala_whatsapp_v2.bot_navigation WHERE sender_hash=$1 AND expires_at>clock_timestamp()',[sender]);
 const result=navigateBot(r.rows[0]?.selected_space??null,m,natural);
 if(result.space===null)await c.query('DELETE FROM tala_whatsapp_v2.bot_navigation WHERE sender_hash=$1',[sender]);
 else await c.query("INSERT INTO tala_whatsapp_v2.bot_navigation(sender_hash,selected_space,expires_at) VALUES($1,$2,clock_timestamp()+interval '30 minutes') ON CONFLICT(sender_hash) DO UPDATE SET selected_space=excluded.selected_space,expires_at=excluded.expires_at",[sender,result.space]);
 return result;
}
