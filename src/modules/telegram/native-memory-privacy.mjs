// P2.4: optional conversational memory controls; never a cart/order/account deletion.
import {normalizeCustomerText} from './customer-intents.mjs';
import {cleanNativeDiscoveryContext} from './native-discovery-context.mjs';
import {cleanNativeTastePreference} from './native-taste-preference.mjs';
export function nativeMemoryIntent(raw){
 if(typeof raw!=='string'||raw.length>180||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const t=normalizeCustomerText(raw);
 if(/^(?:que recuerdas de mi|mi memoria conversacional|ver mi memoria|estado de mi memoria)$/.test(t))return 'view';
 if(/^(?:borra mi memoria conversacional|borra toda mi memoria conversacional|olvida mi memoria conversacional)$/.test(t))return 'clear';
 if(/^(?:desactiva mi memoria|desactivar memoria conversacional|no guardes mi contexto|desactiva la memoria conversacional)$/.test(t))return 'disable';
 if(/^(?:activa mi memoria|activar memoria conversacional|activa la memoria conversacional)$/.test(t))return 'enable';
 return null;
}
export function clearNativeMemory(session){
 delete session.nativeTastePreference;delete session.nativeTableContext;
 delete session.food;delete session.recommendation;delete session.nativeMenuPage;
 if(session.nativeFoodBasket)delete session.nativeFoodBasket.discoveryContext;
}
// Invoke only after native account proof. Scope is optional; never expose an unverified table context.
export function nativeMemoryReply(action,session,scope,now=Date.now()){
 if(action==='view'){
  const enabled=session.nativeMemoryDisabled!==true;
  const taste=enabled?cleanNativeTastePreference(session.nativeTastePreference,now):null;
  const context=enabled?cleanNativeDiscoveryContext(scope==='pickup'||scope==='delivery'?session.nativeFoodBasket?.discoveryContext:session.nativeTableContext,scope,now):null;
  const budget=context?.budgetMinor==null?'sin presupuesto establecido':'$'+(context.budgetMinor/100).toFixed(2)+' MXN';
  return {text:'Memoria conversacional: '+(enabled?'activada':'desactivada')+'. '+(taste?'Gusto guardado: '+taste.query+' (hasta siete días). ':'Sin gusto guardado. ')+(context?'Búsqueda vigente: '+(context.query||'platillo por elegir')+', '+context.quantity+' unidad(es), '+budget+'. ':'Sin contexto de búsqueda vigente en este servicio. ')+'Puedes borrar o desactivar la memoria. Los carritos y pedidos se gestionan por separado.',protect_content:true};
 }
 if(action==='clear'||action==='disable'){
  clearNativeMemory(session);
  if(action==='disable')session.nativeMemoryDisabled=true;
  return {text:action==='disable'?'Desactivé la memoria conversacional y borré las preferencias y el contexto opcional guardado. Las nuevas búsquedas no conservarán ese contexto. Tu carrito y pedidos siguen intactos.':'Borré las preferencias y el contexto conversacional guardado. No eliminé tu cuenta, carrito, pedidos ni registros operativos.',protect_content:true};
 }
 if(action==='enable'){delete session.nativeMemoryDisabled;return {text:'Activé la memoria conversacional. Puedes guardar un gusto de forma explícita y continuar búsquedas durante su vigencia.',protect_content:true};}
 return null;
}
