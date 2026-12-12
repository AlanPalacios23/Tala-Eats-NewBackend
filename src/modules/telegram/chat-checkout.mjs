// Conversation-only checkout navigation. Reuses M6/M1 review and signed account UI.
import {normalizeCustomerText} from './customer-intents.mjs';
import {catalogCartReply,cleanCatalogCart,cleanCheckoutReview} from './catalog-cart.mjs';
import {miniAppButton} from './miniapp-auth.mjs';
const row=(text,callback_data)=>({text,callback_data});
const keyboard=(text,rows)=>({text,reply_markup:{inline_keyboard:rows}});
const choices=()=>keyboard('¿Cómo quieres recibir tu pedido?',[[row('Recoger en restaurante','checkout:pickup'),row('A domicilio','checkout:delivery')]]);
const access=(mini,label)=>{const markup=miniAppButton(mini,'customer');return markup?{reply_markup:{inline_keyboard:[[{text:label,web_app:markup.inline_keyboard[0][0].web_app}]]}}:{};};
export async function chatCheckoutReply(raw,session,{port,mini,demoPurchaseEnabled=false,offlinePaymentEnabled=false,deliveryPurchaseEnabled=false}={}){
 if(!port||session.role!=='customer'||session.journey||typeof raw!=='string')return null;
 const t=normalizeCustomerText(raw),start=/^(?:checkout:start|finalizar compra|continuar con mi pedido|continuar con el pedido|quiero terminar mi compra|ir a pagar|revisar pedido|catalog:review)$/.test(t);
 const pickup=/^(?:checkout:pickup|recoger|para recoger|recoger en restaurante|lo recojo|quiero recogerlo)$/.test(t),delivery=/^(?:checkout:delivery|a domicilio|entrega a domicilio|quiero a domicilio|enviar a casa|entrega a casa)$/.test(t);
 const payment=/^(?:checkout:pay|pagar|quiero pagar|finalizar pedido)$/.test(t);
 const callback=/^catalog:confirm:([a-f0-9-]{36})$/.exec(t),confirm=Boolean(callback)||/^(?:si,? confirmo|confirmo|confirmar pedido)$/.test(t);
 if(!start&&!pickup&&!delivery&&!payment&&!confirm)return null;
 const cart=cleanCatalogCart(session.catalogCart??[]);
 if(session.catalogCustomBasket?.length)return {text:'Tienes una selección personalizada guardada. Todavía requiere el acceso seguro para revisar el pedido. No se realizará ningún cobro.',...access(mini,'Revisar mi selección')};
 if(!cart?.length)return {text:'Tu carrito está vacío. Cuéntame qué se te antoja y armamos tu pedido.'};
 const review=()=>{try{const r=cleanCheckoutReview(session.catalogReview,cart);return r&&r.expires>Date.now()?r:null;}catch{return null;}};
 const handoff=()=>({text:offlinePaymentEnabled?'Tu selección para recoger está confirmada. Continúa en el acceso seguro para la simulación de pago. No habrá cargos reales.':demoPurchaseEnabled?'Tu selección para recoger está confirmada. Puedes preparar el pedido en el acceso seguro; el pago quedará pendiente.':'Tu selección para recoger está confirmada. El pago con tarjeta todavía no está habilitado. No se ha realizado ningún cargo.',...(demoPurchaseEnabled?access(mini,'Continuar al pago de prueba'):{})});
 if(start){delete session.catalogReview;return choices();}
 if(delivery){
  // A pickup review must never be usable as a delivery confirmation.
  delete session.catalogReview;
  if(!deliveryPurchaseEnabled||typeof port.cartDeliveryAvailable!=='function')return keyboard('Por ahora no puedo cotizar el envío. Tu carrito sigue guardado. ¿Prefieres recogerlo?',[[row('Recoger en restaurante','checkout:pickup')]]);
  const {storeId,branchId}=cart[0];
  const available=await port.cartDeliveryAvailable({storeId,branchId}).catch(()=>false);
  if(available!==true)return keyboard('Este restaurante no tiene entrega disponible en este momento. Puedes recoger tu pedido o buscar otro restaurante.',[[row('Recoger en restaurante','checkout:pickup')]]);
  return {text:mini?'Para calcular el envío necesito que elijas un destino en el acceso seguro. Ahí podrás revisar el importe completo antes de confirmar. Tu carrito sigue guardado. (Sin cargos reales)':'No puedo consultar destinos de forma segura en este momento. Tu carrito sigue guardado; no he confirmado ni cobrado nada.',...access(mini,'Elegir destino y cotizar envío')};
 }
 if(pickup){
  delete session.catalogReview;
  const answer=await catalogCartReply('revisar carrito',session,port);
  const r=review();
  return r?keyboard(answer.text+'\n\nModalidad: recoger en restaurante. Pago con tarjeta únicamente; entorno de prueba.',[[row('Confirmar selección','catalog:confirm:'+r.id)],[row('Cambiar a domicilio','checkout:delivery')]]):answer??{text:'No pude revisar tu carrito.'};
 }
 if(confirm){
  const r=review();
  if(!r||callback&&callback[1]!==r.id)return keyboard('La cotización cambió o caducó. Revisemos el pedido antes de confirmar.',[[row('Revisar pedido','checkout:start')]]);
  const answer=await catalogCartReply('sí, confirmo',session,port);
  if(review()?.status!=='confirmed')return answer??{text:'No pude confirmar tu selección. Revisa el carrito.'};
  return handoff();
 }
 if(payment){
  if(review()?.status!=='confirmed')return keyboard('Antes de pagar, revisemos cómo quieres recibir tu pedido y confirma el importe.',[[row('Revisar pedido','checkout:start')]]);
  // Revalidate the reviewed prices and inventory before exposing the handoff.
  const answer=await catalogCartReply('sí, confirmo',session,port);
  return review()?.status==='confirmed'?handoff():answer??{text:'La cotización dejó de estar vigente. Revisa el pedido.'};
 }
 return null;
}
