import {miniAppButton} from './miniapp-auth.mjs';
import {cleanOnboarding} from './onboarding.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const messages={
 received:'¡Recibimos tu pedido de prueba! 🍽️ El pago simulado se concilió. Ahora puedes pasar al perfil restaurante para aceptarlo.',
 confirmed:'¡El restaurante aceptó el pedido de prueba! Pronto comenzará la preparación.',
 preparing:'¡Ya están preparando la comida! 👨‍🍳',
 ready:'¡Tu pedido de prueba está listo para recoger! Regresa al perfil cliente y genera el PIN de recogida.',
 delivered:'¡Recogida confirmada! 😊 El pedido de prueba está terminado. Gracias por probar TALA EATS.'
};
/** Private single-tester notifications. Not a commercial outbox or delivery guarantee. */
export function privateOrderNotice({action,result,session,mini}){
 const role=cleanOnboarding(session?.onboarding)?.role;
 if(!role||!result||result.testOnly!==true||result.commercialReady!==false||!uuid.test(result.orderId??''))return null;
 const status=result.status;
 if(action==='simulate-payment'){
  if(role!=='customer'||status!=='received'||result.offlineSimulation!==true||result.remotePaymentVerified!==false||result.cartCleared!==true)return null;
 }else if(action==='advance'||action==='finish'){
  if(role!=='merchant'||result.replayed!==false||!(action==='advance'?['confirmed','preparing','ready'].includes(status):status==='delivered'))return null;
 }else return null;
 const markup=miniAppButton(mini,role);
 if(markup&&status==='received')markup.inline_keyboard.push([{text:'Cambiar a restaurante',callback_data:'role:merchant'}]);
 if(markup&&(status==='ready'||status==='delivered'))markup.inline_keyboard.push([{text:'Volver a cliente',callback_data:'role:customer'}]);
 return {text:messages[status]+'\n\nPedido #'+result.orderId.slice(0,8).toUpperCase()+' · Entorno privado, sin cobros reales.',...(markup?{reply_markup:markup}:{})};
}
