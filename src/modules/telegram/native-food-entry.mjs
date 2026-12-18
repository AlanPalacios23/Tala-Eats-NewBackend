// Explicit Food context, native customer proof, read-only M6 discovery.
// The mode is a presentation preference, never an account or payment authority.
import {normalizeCustomerText} from './customer-intents.mjs';
import {nativeRecoveryIntent,nativeRecoveryReply} from './native-context-recovery.mjs';
import {nativePickupGuidance} from './native-catalog-dialogue.mjs';
import {nativeSocialIntent,nativeSocialReply} from './native-social-dialogue.mjs';
import {nativeGridView} from './native-visual-grid.mjs';
import {nativeRestaurantIntent,nativeRestaurantMenuReply} from './native-restaurant-navigation.mjs';
import {nativeSponsoredDirectoryReply} from './native-sponsored-directory.mjs';
import {catalogReply} from './catalog-reader.mjs';
import {nativePromotionIntent,nativePromotionReply} from './native-promotion-guidance.mjs';
import {nativeMemoryIntent,nativeMemoryReply} from './native-memory-privacy.mjs';
import {personalizedTasteSearch} from './native-personalized-recommendations.mjs';
import {nativeTasteIntent,nativeTastePlan} from './native-taste-preference.mjs';
import {cleanNativeDiscoveryContext} from './native-discovery-context.mjs';
import {nativeFoodDiscoveryReply} from './native-food-discovery.mjs';
import {visualFoodChoices} from './native-food-visual-catalog.mjs';
import {catalogCartReply,cleanCatalogCart,cleanCatalogChoices,cleanCheckoutReview,cleanCustomBasket,linkedPickupCart} from './catalog-cart.mjs';
import {nativeFoodModifierReply,nativeFoodCombinedCartReply,cleanFoodCombinedLines,cleanNativeFoodCustomReview,cleanNativeFoodCoupon} from './native-food-modifiers.mjs';
import {nativeDeliveryCartReply,cleanDeliveryCartFocus} from './native-food-delivery-cart.mjs';
import {nativeFoodDeliveryReply,cleanNativeDeliveryReview,cleanNativeDeliveryTip,cleanNativeDeliveryPlaces,nativeDeliveryNavigation} from './native-food-delivery.mjs';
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
// Only whitelisted catalog fields; never reuse legacy or table cart state.
export function cleanNativeFoodBasket(value,restore=false,delivery=false){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const cart=cleanCatalogCart(value.catalogCart??[]);if(!cart)return null;
 const custom=cleanCustomBasket(value.catalogCustomBasket??[]);if(!custom||!cleanFoodCombinedLines(cart,custom))return null;
 const out={catalogCart:cart,...(custom.length?{catalogCustomBasket:custom}:{})};
 const context=cleanNativeDiscoveryContext(value.discoveryContext,delivery?'delivery':'pickup');if(context)out.discoveryContext=context;
 if(delivery){const tip=cleanNativeDeliveryTip(value.deliveryTipMinor);if(tip)out.deliveryTipMinor=tip;const coupon=cleanNativeFoodCoupon(value.couponCode);if(coupon&&cart.length+custom.length)out.couponCode=coupon;}
 if(!restore&&delivery){
  const choices=cleanCatalogChoices(value.catalogChoices);if(choices)out.catalogChoices=choices;
  const review=cleanNativeDeliveryReview({...out,deliveryReview:value.deliveryReview});if(review)out.deliveryReview=review;
  const places=cleanNativeDeliveryPlaces(value.deliveryPlaces);if(places)out.deliveryPlaces=places;
  const focus=cleanDeliveryCartFocus(value.deliveryCartFocus,out);if(focus)out.deliveryCartFocus=focus;
 }else if(!restore){
  const choices=cleanCatalogChoices(value.catalogChoices);if(choices)out.catalogChoices=choices;
  const coupon=cleanNativeFoodCoupon(value.couponCode);if(coupon&&cart.length+custom.length)out.couponCode=coupon;
  const review=cleanCheckoutReview(value.catalogReview,cart);if(review&&!custom.length&&!coupon)out.catalogReview=review;
  const signed=cleanNativeFoodCustomReview({...out,customReview:value.customReview});if(signed)out.customReview=signed;
 }
 return out;
}
const keyboard={keyboard:[[{text:'Ver restaurantes para recoger'}],[{text:'Pedir a domicilio'}],[{text:'Volver al menú de mesa'}]],resize_keyboard:true,one_time_keyboard:true};
export function createNativeFoodEntry({env,registration,allowed,customReview,deliveryPreview,pickupCheckout,deliveryCheckout,orderRead,handoffPin}){
 if(env?.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL!==NATIVE_FOOD_APPROVAL||typeof registration?.withCustomer!=='function'||!(allowed instanceof Set))throw Error('TELEGRAM_NATIVE_FOOD_DISABLED');
 if((pickupCheckout||env.TALA_TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_APPROVAL)&&(env.TALA_TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_CHAT_CHECKOUT_ONLY'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||typeof pickupCheckout?.prepare!=='function'||typeof pickupCheckout?.recover!=='function'||typeof pickupCheckout?.issue!=='function'))throw Error('TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_DISABLED');
 if((orderRead||env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL)&&(env.TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_ORDER_READ_ONLY'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||typeof orderRead!=='function'))throw Error('TELEGRAM_NATIVE_FOOD_ORDER_READ_DISABLED');
 if((handoffPin||env.TALA_TELEGRAM_NATIVE_FOOD_HANDOFF_APPROVAL)&&(env.TALA_TELEGRAM_NATIVE_FOOD_HANDOFF_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_HANDOFF_ONLY'||env.TALA_TELEGRAM_DIGITAL_HANDOFF_APPROVAL!=='I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_ONLY'||!orderRead||typeof handoffPin!=='function'))throw Error('TELEGRAM_NATIVE_FOOD_HANDOFF_DISABLED');
 const deliveryEnabled=env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_CHAT_CHECKOUT_APPROVAL==='I_APPROVE_ISOLATED_NATIVE_DELIVERY_CHAT_CHECKOUT_ONLY';
 if((deliveryCheckout||env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_CHAT_CHECKOUT_APPROVAL)&&(!deliveryEnabled||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||typeof deliveryPreview?.confirm!=='function'||typeof deliveryCheckout?.prepare!=='function'||typeof deliveryCheckout?.recover!=='function'||typeof deliveryCheckout?.issue!=='function'))throw Error('TELEGRAM_NATIVE_DELIVERY_CHAT_CHECKOUT_DISABLED');
 const customDeliveryEnabled=env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_CHAT_APPROVAL==='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_CHAT_ONLY';
 if(env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_CHAT_APPROVAL&&(!customDeliveryEnabled||!deliveryEnabled||!deliveryCheckout||env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_PLAN_ONLY'||env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_EVIDENCE_ONLY'||env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_RESERVATION_ONLY'))throw Error('TELEGRAM_NATIVE_CUSTOM_DELIVERY_CHAT_DISABLED');
 const tipEnabled=env.TALA_NATIVE_FOOD_DELIVERY_TIP_APPROVAL==='I_APPROVE_ISOLATED_NATIVE_DELIVERY_TIP_ONLY';
 if(env.TALA_NATIVE_FOOD_DELIVERY_TIP_APPROVAL&&(!tipEnabled||!deliveryEnabled||!deliveryCheckout))throw Error('TELEGRAM_NATIVE_DELIVERY_TIP_DISABLED');
 const customEnabled=env.TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_CHAT_CHECKOUT_APPROVAL==='I_APPROVE_ISOLATED_NATIVE_FOOD_CUSTOM_CHAT_CHECKOUT_ONLY';
 if((env.TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_CHAT_CHECKOUT_APPROVAL||pickupCheckout?.prepareCustom||pickupCheckout?.issueCustom)&&(!customEnabled||!pickupCheckout||typeof pickupCheckout.prepareCustom!=='function'||typeof pickupCheckout.issueCustom!=='function'||typeof customReview?.confirm!=='function'||env.TALA_TELEGRAM_NATIVE_FOOD_CUSTOM_EVIDENCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_CUSTOM_EVIDENCE_ONLY'))throw Error('TELEGRAM_NATIVE_CUSTOM_CHAT_CHECKOUT_DISABLED');
 const deliveryCouponsEnabled=env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_COUPON_CHAT_APPROVAL==='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_CHAT_ONLY';
 if(env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_COUPON_CHAT_APPROVAL&&(!deliveryCouponsEnabled||!customDeliveryEnabled||!deliveryEnabled||!deliveryCheckout||env.TALA_NATIVE_DELIVERY_COUPON_REVIEW_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_REVIEW_ONLY'||env.TALA_HOSTED_NATIVE_DELIVERY_COUPON_ISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_ISSUANCE_ONLY'||env.TALA_HOSTED_COUPON_CONTRACT_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_COUPON_CONTRACT_ONLY'))throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_CHAT_DISABLED');
 const couponsEnabled=env.TALA_TELEGRAM_NATIVE_FOOD_COUPON_CHAT_APPROVAL==='I_APPROVE_ISOLATED_NATIVE_FOOD_COUPON_CHAT_ONLY';
 if(env.TALA_TELEGRAM_NATIVE_FOOD_COUPON_CHAT_APPROVAL&&(!couponsEnabled||!customEnabled||env.TALA_HOSTED_COUPON_CONTRACT_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_COUPON_CONTRACT_ONLY'))throw Error('TELEGRAM_NATIVE_COUPON_CHAT_DISABLED');
 async function paymentReply(token,working,recoverOnly){
  const reviewed=cleanCheckoutReview(working.catalogReview,working.catalogCart),signed=cleanNativeFoodCustomReview(working);
  let expectedTotal,customPurchase=false;
  try{
   // Recover the authoritative pending order before any new preparation.
   let pending=await pickupCheckout.recover(token);
   const recovered=Boolean(pending);
   if(!pending){
    if(recoverOnly)return {text:'No encontré un pago pendiente recuperable en tu cuenta de prueba. Revisa tu carrito antes de iniciar otro pedido.',reply_markup:keyboard};
    if(working.catalogCustomBasket?.length||working.couponCode){
     if(working.couponCode&&!couponsEnabled)return {text:'Los cupones no están habilitados. Quita el cupón y revisa nuevamente tu carrito.',reply_markup:keyboard};
     if(!customEnabled)return {text:'El pago de pedidos personalizados todavía no está conectado. Conservé tu carrito.',reply_markup:keyboard};
     if(!signed||signed.status!=='confirmed'||signed.proof.expires<=Date.now()||!signed.evidenceId)return {text:'Primero revisa y confirma la cotización personalizada vigente. Después escribe «Pagar».',reply_markup:keyboard};
     expectedTotal=signed.totalMinor;customPurchase=true;
     pending=await pickupCheckout.prepareCustom(token,{evidenceId:signed.evidenceId,totalMinor:expectedTotal,confirmed:true});
    }else{
     if(!reviewed||reviewed.status!=='confirmed'||reviewed.expires<=Date.now())return {text:'Primero revisa tu carrito y confirma la cotización vigente. Después escribe «Pagar».',reply_markup:keyboard};
     expectedTotal=reviewed.totalMinor;
     pending=await pickupCheckout.prepare(token,{cart:linkedPickupCart(working.catalogCart),review:reviewed,confirmed:true});
    }
   }
   if(!pending||pending.status!=='awaiting_payment'||pending.paymentConfirmed!==false||pending.testOnly!==true||pending.commercialReady!==false||typeof pending.orderId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(pending.orderId)||!/^[1-9][0-9]{0,8}$/.test(pending.totalMinor??'')||(!recovered&&(pending.totalMinor!==expectedTotal||Boolean(pending.customPickup)!==customPurchase))||(pending.customPickup===true&&!customEnabled))throw Error('TELEGRAM_NATIVE_PICKUP_PENDING_MISMATCH');
   const link=await (pending.customPickup===true?pickupCheckout.issueCustom:pickupCheckout.issue)(token,pending.orderId);
   const url=new URL(link?.url);
   if(url.origin!=='https://checkout.stripe.com'||url.username||url.password||link.orderId!==pending.orderId||link.totalMinor!==pending.totalMinor||link.paymentConfirmed!==false||link.testOnly!==true||link.commercialReady!==false||link.providerSessionCreated!==true||!/^cs_test_[A-Za-z0-9_]{8,256}$/.test(link.sessionId??'')||!url.pathname.split('/').includes(link.sessionId)||link.expiresAt!==pending.checkoutExpiresAt||Date.parse(link.expiresAt)<=Date.now())throw Error('TELEGRAM_NATIVE_PICKUP_LINK_INVALID');
   delete working.catalogReview;delete working.customReview;
   if(!recovered){working.catalogCart=[];delete working.catalogChoices;delete working.catalogCustomBasket;delete working.couponCode;}
   const amount=(Number(pending.totalMinor)/100).toFixed(2);
   const text=[recovered?'Recuperé tu pedido pendiente de prueba.':'Tu pedido de prueba está reservado.','Pedido #'+pending.orderId.slice(0,8).toUpperCase(),'Total: $'+amount+' MXN','Pago pendiente de verificación. No se realizará un cobro real.'].join('\n');
   return {text,reply_markup:{inline_keyboard:[[{text:'Abrir Stripe Checkout TEST',url:url.href}]]}};
  }catch{
   // The previous request may have committed. Never claim no order exists.
   return {text:'No pude verificar el enlace de pago de prueba. Puede existir un pedido pendiente. Escribe «Recuperar pago» antes de volver a intentar. No confirmamos ningún cobro.',reply_markup:keyboard};
  }
 }
 async function deliveryPaymentReply(token,working,recoverOnly){
  try{
   // Recover before any reservation, including after process/session restart.
   let pending=await deliveryCheckout.recover(token);
   const recovered=Boolean(pending);
   let expectedTotal,customPurchase=false,couponPurchase=false;
   if(!pending){
    if(recoverOnly)return {text:'No encontré un pago a domicilio pendiente recuperable en tu cuenta de prueba. Revisa tu carrito.',reply_markup:keyboard};
    const review=cleanNativeDeliveryReview(working);
    if(!review||review.status!=='confirmed')return {text:'Primero cotiza un domicilio y confirma el envío vigente. Después escribe «Pagar».',reply_markup:keyboard};
    const custom=cleanCustomBasket(working.catalogCustomBasket??[]);
    const combined=cleanFoodCombinedLines(working.catalogCart,custom);
    if(!custom||!combined?.length||!review.tariffVersion.startsWith('distance-lab-')||(custom.length&&!customDeliveryEnabled))return {text:'Esta compra de prueba requiere una tarifa por distancia LAB y personalizaciones habilitadas. Conservé tu carrito.',reply_markup:keyboard};
    const coupon=cleanNativeFoodCoupon(working.couponCode);
    if(coupon&&!deliveryCouponsEnabled)throw Error('TELEGRAM_NATIVE_DELIVERY_COUPON_CHAT_DISABLED');
    expectedTotal=review.totalMinor;customPurchase=custom.length>0||Boolean(coupon);couponPurchase=Boolean(coupon);
    pending=await deliveryCheckout.prepare(token,{delivery:{placeId:review.placeId,placeVersion:review.placeVersion,cart:linkedPickupCart(combined),...(custom.length?{choices:custom.map(l=>({variantId:l.variantId,schemaDigest:l.schemaDigest,selections:l.selections}))}:{}),...(coupon?{couponCode:coupon}:{}),...(tipEnabled&&cleanNativeDeliveryTip(working.deliveryTipMinor)?{tipMinor:working.deliveryTipMinor}:{})},review:review.proof,expectedTotalMinor:expectedTotal,confirmed:true});
   }
   if(!pending||pending.delivery!==true||pending.status!=='awaiting_payment'||pending.paymentConfirmed!==false||pending.testOnly!==true||pending.commercialReady!==false||typeof pending.orderId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(pending.orderId)||typeof pending.totalMinor!=='string'||!/^[1-9][0-9]{0,8}$/.test(pending.totalMinor)||(!recovered&&(pending.totalMinor!==expectedTotal||Boolean(pending.customDelivery)!==customPurchase))||(pending.customDelivery!==undefined&&pending.customDelivery!==true)||(pending.customDelivery===true&&!customDeliveryEnabled)||(pending.couponDelivery!==undefined&&pending.couponDelivery!==true)||(pending.couponDelivery===true&&(!deliveryCouponsEnabled||pending.customDelivery!==true))||(!recovered&&Boolean(pending.couponDelivery)!==couponPurchase)||!Number.isFinite(Date.parse(pending.checkoutExpiresAt))||Date.parse(pending.checkoutExpiresAt)<=Date.now())throw Error('TELEGRAM_NATIVE_DELIVERY_PENDING_MISMATCH');
   const link=await deliveryCheckout.issue(token,pending.orderId);
   const url=new URL(link?.url);
   if(url.origin!=='https://checkout.stripe.com'||url.username||url.password||link.orderId!==pending.orderId||link.totalMinor!==pending.totalMinor||link.paymentConfirmed!==false||link.testOnly!==true||link.commercialReady!==false||link.providerSessionCreated!==true||!/^cs_test_[A-Za-z0-9_]{8,256}$/.test(link.sessionId??'')||!url.pathname.split('/').includes(link.sessionId)||link.expiresAt!==pending.checkoutExpiresAt||Date.parse(link.expiresAt)<=Date.now())throw Error('TELEGRAM_NATIVE_DELIVERY_LINK_INVALID');
   delete working.deliveryReview;
   if(!recovered){working.catalogCart=[];delete working.catalogChoices;delete working.catalogCustomBasket;delete working.deliveryTipMinor;delete working.couponCode;}
   return {text:[recovered?'Recuperé tu pedido a domicilio pendiente de prueba.':'Tu pedido a domicilio de prueba está reservado.','Pedido #'+pending.orderId.slice(0,8).toUpperCase(),'Total: $'+(Number(pending.totalMinor)/100).toFixed(2)+' MXN','Pago pendiente de verificación. No se realizará un cobro real.'].join('\n'),reply_markup:{inline_keyboard:[[{text:'Abrir Stripe Checkout TEST',url:url.href}]]}};
  }catch{
   return {text:'No pude verificar el enlace de pago a domicilio de prueba. Puede existir un pedido pendiente. Escribe «Recuperar pago» antes de volver a intentar. No confirmamos ningún cobro.',reply_markup:keyboard};
  }
 }
 async function orderReply(token,mode,match){
  const safe=text=>({text,protect_content:true});
  try{
   const receipt=await orderRead(token,mode,match[2]);
   if(!receipt)return safe('No encontré un pedido de Food con esa referencia en tu cuenta.');
   const money=v=>{if(typeof v!=='string'||!/^[0-9]{1,12}$/.test(v))throw Error('FOOD_RECEIPT_INVALID');const n=BigInt(v);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
   if(receipt.testOnly!==true||receipt.commercialReady!==false||receipt.fulfillment!==mode||receipt.paymentMethod!=='stripe'||receipt.currency!=='MXN'||typeof receipt.orderId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(receipt.orderId)||(match[2]&&!receipt.orderId.startsWith(match[2])))throw Error('FOOD_RECEIPT_INVALID');
   const states={awaiting_payment:'Pendiente de pago',received:'Recibido',confirmed:'Confirmado',preparing:'En preparación',ready:'Listo',assigned:'Repartidor asignado',picked_up:'Recogido',on_the_way:'En camino',delivered:'Entregado',cancelled:'Cancelado'};
   const state=states[receipt.status];if(!state)throw Error('FOOD_RECEIPT_INVALID');
   const payment=receipt.paymentStatus==='paid'?'Pago de prueba verificado':receipt.paymentStatus==='refunded'?'Reembolso total de prueba confirmado':'Pago no confirmado';
   const header='Pedido Food #'+receipt.orderId.slice(0,8).toUpperCase()+' · '+state;
   if(!match[1].includes('comprobante'))return safe(header+'\n'+payment+'\nTotal: '+money(receipt.totalMinor)+' MXN. No es un cobro real.');
   if(!((receipt.status==='delivered'&&receipt.paymentStatus==='paid')||(receipt.status==='cancelled'&&receipt.paymentStatus==='refunded')))return safe(header+'\n'+payment+'\nEl comprobante final estará disponible al cerrar el pedido.');
   if(!Array.isArray(receipt.lines)||!receipt.lines.length||receipt.lines.length>80)throw Error('FOOD_RECEIPT_INVALID');
   const lines=receipt.lines.map(l=>{
    if(typeof l.name!=='string'||!Number.isSafeInteger(l.quantity)||l.quantity<1)throw Error('FOOD_RECEIPT_INVALID');
    return l.quantity+' × '+l.name.replace(/[\r\n]/g,' ').slice(0,160)+(Array.isArray(l.modifierLabels)&&l.modifierLabels.length?' ('+l.modifierLabels.join(', ').replace(/[\r\n]/g,' ').slice(0,240)+')':'')+' · '+money(l.lineTotalMinor);
   });
   const details=lines.join('\n');
   const totals=['Productos: '+money(receipt.itemsMinor),'Servicio: '+money(receipt.serviceFeeMinor),'Envío: '+money(receipt.deliveryFeeMinor),'Propina: '+money(receipt.tipMinor),...(receipt.discountMinor?['Descuento: −'+money(receipt.discountMinor)]:[]),'Total: '+money(receipt.totalMinor)+' MXN',payment];
   return safe('Comprobante de prueba · '+header+'\n'+(details.length<=3000?details:'Detalle extenso: consulta el historial autorizado.')+'\n'+totals.join('\n'));
  }catch{return safe('No pude verificar el estado o comprobante de este pedido de prueba. Intenta nuevamente; no confirmamos ningún cobro.');}
 }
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
  async browseVerified(userId,session,port,payload){
   if(!Number.isSafeInteger(userId)||!allowed.has(String(userId))||session?.onboarding?.role!=='customer'||!cleanNativeFoodMode(session.nativeFoodMode)||session.nativeFoodMode==='delivery'&&!deliveryPreview)throw Error('ROLE_REQUIRED');
   // Only the Mini App host calls this after signature verification; the synthesized envelope is never committed as a Telegram update.
   const update={update_id:0,message:{date:Math.floor(Date.now()/1000),text:'Ver restaurantes',chat:{type:'private',id:userId},from:{id:userId,is_bot:false}}};
   return registration.withCustomer(update,()=>nativeGridView(port,payload,session.nativeFoodMode));
  },
  matches:(update,session)=>Boolean(intent(update,session)),
  async handle(update,port,session={},assistant){
   const mode=intent(update,session);if(!mode)return null;
   if(typeof port?.discover!=='function')throw Error('TELEGRAM_NATIVE_FOOD_CATALOG_REQUIRED');
   try{
    const result=await registration.withCustomer(update,async token=>{
     if(mode==='table-return')return {next:null,reply:{text:'Volviste al servicio en mesa. Escanea el QR de tu mesa si todavía no tienes una visita activa.',reply_markup:{keyboard:[[{text:'Ver menú'}],[{text:'Mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}}};
     if(mode==='delivery-entry'&&deliveryPreview)return {next:'delivery',reply:{text:'Estás en TALA EATS Food · Domicilio de prueba. Busca un platillo, agrega productos y consulta «Mis domicilios» para cotizar el carrito. '+(deliveryCheckout?'Después de confirmar el envío puedes abrir Stripe Checkout TEST.':'No se habilita el pago.'),reply_markup:{keyboard:[[{text:'Ver restaurantes'},{text:'Mi carrito'}],[{text:'Mis domicilios'}],[{text:'Ver restaurantes para recoger'}],[{text:'Volver al menú de mesa'}]],resize_keyboard:true,one_time_keyboard:true}}};
     if(mode==='delivery-entry')return {next:'delivery',reply:{text:'Estás en TALA EATS Food. La entrega a domicilio todavía no está habilitada en este piloto. Puedes consultar restaurantes para recoger; no se creó ningún pedido.',reply_markup:keyboard}};
     if(mode==='food-context'){
      const current=cleanNativeFoodMode(session.nativeFoodMode);
      const recovery=nativeRecoveryIntent(update.message.text);
      if(recovery)return {next:current,p2Discovery:true,reply:nativeRecoveryReply(recovery,session.nativeFoodBasket?.discoveryContext,current,{enabled:session.nativeMemoryDisabled!==true,deliveryAvailable:Boolean(deliveryPreview)})};
      const social=nativeSocialIntent(update.message.text);
      if(social)return {next:current,reply:nativeSocialReply(social,current,{deliveryAvailable:Boolean(deliveryPreview)})};
      if(current==='delivery'&&/^(?:restaurantes|ver restaurantes|catalogo|ver catalogo)$/.test(normalizeCustomerText(update.message.text))&&deliveryPreview){
       const directory=await nativeSponsoredDirectoryReply(port,current);
       if(directory)return {next:current,reply:directory};
      }
      const restaurant=nativeRestaurantIntent(update.message.text);
      if(restaurant){
       if(current==='delivery'&&!deliveryPreview)return {next:current,reply:{text:'El servicio a domicilio todavía no está habilitado.'}};
       const basket=cleanNativeFoodBasket(session.nativeFoodBasket,false,current==='delivery')??{catalogCart:[]};
       const reply=await nativeRestaurantMenuReply(restaurant,basket,port,current);
       return {next:current,basket:cleanNativeFoodBasket(basket,false,current==='delivery'),reply:{...reply,reply_markup:current==='delivery'?{keyboard:[[{text:'Ver restaurantes'},{text:'Mi carrito'}],[{text:'Mis domicilios'}],[{text:'Ver restaurantes para recoger'}]],resize_keyboard:true,one_time_keyboard:true}:keyboard}};
      }
      const promotion=nativePromotionIntent(update.message.text);
      if(promotion){
       const basket=cleanNativeFoodBasket(session.nativeFoodBasket,false,current==='delivery')??{catalogCart:[]};
       return {next:current,reply:await nativePromotionReply(promotion,basket,port,current)};
      }
      const memoryAction=nativeMemoryIntent(update.message.text);
      if(memoryAction)return {next:current,memoryAction,reply:null};
      const taste=nativeTasteIntent(update.message.text);
      if(taste&&session.nativeMemoryDisabled===true&&taste.kind==='save')return {next:current,reply:{text:'Tu memoria conversacional está desactivada. Si quieres guardar un gusto, primero di «Activa mi memoria».'}};
      if(taste){
       const plan=nativeTastePlan(taste,session.nativeMemoryDisabled===true?null:session.nativeTastePreference);
       const personalized=taste.kind==='search'?personalizedTasteSearch(taste,plan,session.nativeFoodBasket?.discoveryContext,current,session.nativeMemoryDisabled!==true):plan;
       if(personalized.reply){
        const basket=cleanNativeFoodBasket(session.nativeFoodBasket,false,current==='delivery')??{catalogCart:[]};
        if(taste.kind==='forget'){delete basket.discoveryContext;delete basket.catalogChoices;}
        return {next:current,basket,p2Discovery:true,...(Object.hasOwn(plan,'update')?{tasteUpdate:plan.update}:{}),reply:personalized.reply};
       }
       if(!current||current==='delivery'&&!deliveryPreview||typeof port.search!=='function')return {next:current,reply:{text:'El catálogo de este servicio todavía no está disponible. Tu preferencia sigue guardada.'}};
       const basket=cleanNativeFoodBasket(session.nativeFoodBasket,false,current==='delivery')??{catalogCart:[]};
       const reply=await nativeFoodDiscoveryReply(personalized.raw,basket,port,current,undefined,session.nativeMemoryDisabled!==true);
       return {next:current,basket:cleanNativeFoodBasket(basket,false,current==='delivery'),p2Discovery:true,reply:{...reply,text:personalized.prefix+'\n'+reply.text}};
      }
      const orderIntent=normalizeCustomerText(update.message.text).match(/^(mi pedido|estado de mi pedido|donde esta mi pedido|ver comprobante|mi comprobante|comprobante)(?: #?([a-f0-9]{8}))?$/);
      if(current&&orderRead&&orderIntent)return {next:current,reply:await orderReply(token,current,orderIntent)};
      const pinIntent=normalizeCustomerText(update.message.text).match(/^(?:mi pin|generar pin|pin de entrega|pin de recogida)(?: #?([a-f0-9]{8}))?$/);
      if(current&&pinIntent){
       const safe=text=>({next:current,reply:{text,protect_content:true}});
       if(!handoffPin)return safe('El PIN de Food todavía no está habilitado en este piloto.');
       if(!pinIntent[1])return safe('Escribe «Mi PIN» seguido de la referencia de ocho caracteres de tu pedido.');
       try{
        const result=await handoffPin(token,current,pinIntent[1]);
        if(!result)return safe('No encontré ese pedido en tu cuenta de Food.');
        if(result.testOnly!==true||result.commercialReady!==false||result.fulfillment!==current||!/^[0-9]{8}$/.test(result.pin??'')||!result.orderId?.startsWith(pinIntent[1])||result.expiresInSeconds!==600)throw Error('FOOD_PIN_INVALID');
        return safe('PIN de '+(current==='pickup'?'recogida':'entrega')+' de prueba: '+result.pin+'\nVálido por 10 minutos. Compártelo únicamente al recibir tu pedido.');
       }catch{return safe('No pude generar el PIN. Verifica que tu pedido esté pagado y listo para '+(current==='pickup'?'recoger.':'entregarse.'));}
      }
      if((current==='pickup'||current==='delivery'&&deliveryPreview)&&typeof port.search==='function'){
       const discoveryBasket=cleanNativeFoodBasket(session.nativeFoodBasket,false,current==='delivery')??{catalogCart:[]};
       const discovery=await nativeFoodDiscoveryReply(update.message.text,discoveryBasket,port,current,assistant,session.nativeMemoryDisabled!==true);
       if(discovery)return {next:current,p2Discovery:true,basket:cleanNativeFoodBasket(discoveryBasket,false,current==='delivery'),reply:{...discovery,reply_markup:current==='delivery'?{keyboard:[[{text:'Ver restaurantes'},{text:'Mi carrito'}],[{text:'Mis domicilios'}],[{text:'Ver restaurantes para recoger'}],[{text:'Volver al menú de mesa'}]],resize_keyboard:true,one_time_keyboard:true}:keyboard}};
      }
      if(current==='delivery'&&deliveryPreview){
       const basket=cleanNativeFoodBasket(session.nativeFoodBasket,false,true)??{catalogCart:[]};
       const raw=update.message.text,t=normalizeCustomerText(raw);
       if(!tipEnabled&&basket.deliveryTipMinor){delete basket.deliveryTipMinor;delete basket.deliveryReview;}
       if(!deliveryCouponsEnabled&&basket.couponCode){delete basket.couponCode;delete basket.deliveryReview;}
       const couponIntent=/^(?:aplicar cupon|usar cupon|cupon)(?: |$)/.test(t),removeCoupon=/^(?:quitar|eliminar) cupon$/.test(t);
       if(couponIntent||removeCoupon){
        if(!deliveryCouponsEnabled)return {next:current,basket,reply:{text:'Los cupones a domicilio todavía no están habilitados.'}};
        const code=cleanNativeFoodCoupon(t.match(/^(?:aplicar cupon|usar cupon|cupon) ([a-z0-9_-]{4,16})$/)?.[1]?.toUpperCase());
        if(couponIntent&&(!code||!cleanFoodCombinedLines(basket.catalogCart,basket.catalogCustomBasket)?.length))return {next:current,basket,reply:{text:'Agrega productos y escribe «Aplicar cupón CODIGO».'}};
        delete basket.deliveryReview;
        if(removeCoupon)delete basket.couponCode;else basket.couponCode=code;
        return {next:current,basket:cleanNativeFoodBasket(basket,false,true),reply:{text:removeCoupon?'Quité el cupón. Vuelve a cotizar el domicilio.':'Anoté el cupón '+code+'. Cotiza tu domicilio para verificar el descuento. Todavía no hay reserva ni pago.'}};
       }
       if(/^(?:propina(?: |$)|sin propina|quitar propina|agregar propina(?: |$))/.test(t)){
        if(!tipEnabled)return {next:current,basket,reply:{text:'La propina todavía no está habilitada en este piloto.'}};
        const match=t.match(/^(?:agregar )?propina \$?(\d{1,3})(?:[.,](\d{1,2}))?(?: (?:pesos|mxn))?$/);
        const remove=t==='sin propina'||t==='quitar propina';
        const minor=remove?'0':match?String(BigInt(match[1])*100n+BigInt((match[2]??'').padEnd(2,'0')||'0')):null;
        if(minor===null||(minor!=='0'&&!cleanNativeDeliveryTip(minor)))return {next:current,basket,reply:{text:'Escribe «Propina 10» para agregar $10 MXN o «Sin propina». Máximo de prueba: $500 MXN.'}};
        if(minor==='0')delete basket.deliveryTipMinor;else basket.deliveryTipMinor=minor;
        delete basket.deliveryReview;
        return {next:current,basket:cleanNativeFoodBasket(basket,false,true),reply:{text:minor==='0'?'Quité la propina. Vuelve a cotizar tu domicilio.':'Propina de prueba: $'+(Number(minor)/100).toFixed(2)+' MXN, íntegra para tu repartidor. Vuelve a cotizar y confirmar el envío.'}};
       }
       if(deliveryCheckout&&/^(?:pagar|quiero pagar|finalizar pedido|recuperar pago|recuperar enlace de pago)$/.test(t)){
        const reply=await deliveryPaymentReply(token,basket,t.startsWith('recuperar'));
        return {next:current,basket:cleanNativeFoodBasket(basket,false,true),reply};
       }
       const nav=nativeDeliveryNavigation(raw);
       const locationIntent=nav.show||nav.advance||nav.selected||nav.confirm||/^cotizar domicilio(?: |$)/.test(t);
       const edit=locationIntent?null:await nativeDeliveryCartReply(raw,basket,port);
       const reply=edit??await nativeFoodDeliveryReply(raw,basket,{places:()=>deliveryPreview.places(token),quote:input=>deliveryPreview.quote(token,input),...(typeof deliveryPreview.confirm==='function'?{confirm:(input,review)=>deliveryPreview.confirm(token,input,review)}:{})},port);
       const confirmed=cleanNativeDeliveryReview(basket);
       if(deliveryCheckout&&confirmed?.status==='confirmed'&&(!basket.catalogCustomBasket?.length||customDeliveryEnabled)&&confirmed.tariffVersion.startsWith('distance-lab-')&&/^(?:confirmar envio|confirmo|si,? confirmo)$/.test(t))reply.text+=' Escribe «Pagar» para reservar y abrir Stripe Checkout TEST.';
       return {next:current,basket:cleanNativeFoodBasket(basket,false,true),reply:{...reply,reply_markup:reply.reply_markup??{keyboard:[[{text:'Ver restaurantes'},{text:'Mi carrito'}],[{text:'Continuar pedido'},{text:'Mis domicilios'}],[{text:'Ver restaurantes para recoger'}],[{text:'Volver al menú de mesa'}]],resize_keyboard:true,one_time_keyboard:true}}};
      }
      if(current==='pickup'&&typeof port.read==='function'&&typeof port.search==='function'){
       const raw=update.message.text,t=normalizeCustomerText(raw);
       if(pickupCheckout&&/^(?:pagar|quiero pagar|finalizar pedido|recuperar pago|recuperar enlace de pago)$/.test(t)){
        const working={role:'customer',...cleanNativeFoodBasket(session.nativeFoodBasket)};
        const reply=await paymentReply(token,working,t.startsWith('recuperar'));
        return {next:current,basket:cleanNativeFoodBasket(working),reply};
       }
       // Never accept legacy callback payloads, payment commands or table actions here.
       if(!/^(?:catalog:|native:|demo:|role:)/.test(t)&&!/^\/?start\b/.test(t)&&!/^(?:pagar|quiero pagar|finalizar pedido)$/.test(t)){
        const working={role:'customer',...cleanNativeFoodBasket(session.nativeFoodBasket)};
        const signed=customReview?{preview:input=>customReview.preview(token,input),confirm:(input,review)=>customReview.confirm(token,input,review)}:undefined;
        if(!signed)delete working.customReview;
        if(!couponsEnabled&&working.couponCode){delete working.couponCode;delete working.customReview;delete working.catalogReview;}
        const couponIntent=/^(?:aplicar cupon|usar cupon|cupon)(?: |$)/.test(t),removeCoupon=/^(?:quitar|eliminar) cupon$/.test(t);
        if(couponIntent||removeCoupon){
         if(!couponsEnabled)return {next:current,basket:cleanNativeFoodBasket(working),reply:{text:'Los cupones todavía no están habilitados en este piloto.',reply_markup:keyboard}};
         const code=cleanNativeFoodCoupon(t.match(/^(?:aplicar cupon|usar cupon|cupon) ([a-z0-9_-]{4,16})$/)?.[1]?.toUpperCase());
         if(couponIntent&&(!code||!cleanFoodCombinedLines(working.catalogCart,working.catalogCustomBasket)?.length))return {next:current,basket:cleanNativeFoodBasket(working),reply:{text:'Agrega productos y escribe «Aplicar cupón CODIGO».',reply_markup:keyboard}};
         delete working.customReview;delete working.catalogReview;
         if(removeCoupon){delete working.couponCode;return {next:current,basket:cleanNativeFoodBasket(working),reply:{text:'Quité el cupón. Revisa Mi carrito para obtener una nueva cotización.',reply_markup:keyboard}};}
         working.couponCode=code;
         return {next:current,basket:cleanNativeFoodBasket(working),reply:{text:'Anoté el cupón '+code+'. Escribe «Mi carrito» para verificar si aplica y conocer el total. Todavía no se reservó ni aplicó un descuento.',reply_markup:keyboard}};
        }
        // Cart edits must check modifiers too; absent modifier contract is not permission.
        const guarded={read:ref=>port.read(ref),search:q=>port.search(q),modifierPreview:port.modifierPreview??{describe:async()=>{throw Error('TELEGRAM_FOOD_MODIFIER_VERIFICATION_REQUIRED');}},...(typeof port.preview==='function'?{preview:cart=>port.preview(cart)}:{})};
        if(!guarded.preview)delete working.catalogReview;
        const confirm=/^(?:confirmar pedido|confirmo|si,? confirmo)$/.test(t);
        // No confirmation from a local estimate or an expired/missing review.
        if(confirm&&!working.catalogCustomBasket?.length&&!working.couponCode&&(!guarded.preview||!cleanCheckoutReview(working.catalogReview,working.catalogCart)||working.catalogReview.expires<=Date.now())){
         delete working.catalogReview;
         return {next:current,basket:cleanNativeFoodBasket(working),reply:{text:'Primero revisa tu carrito con una cotización vigente validada por el backend. No se creó ningún pedido ni se solicitó un pago.',reply_markup:keyboard}};
        }
        let answer=await nativeFoodModifierReply(raw,working,port)??await nativeFoodCombinedCartReply(raw,working,guarded,signed);
        if(!answer){
         // Plain mutations use the existing helper, then validate against ALL configured lines.
         const custom=working.catalogCustomBasket;delete working.catalogCustomBasket;
         const before=cleanNativeFoodBasket(working);
         answer=await catalogCartReply(t==='mi carrito'?'carrito':raw,working,guarded)??await catalogReply(raw,working,{discover:()=>port.discover(),search:q=>port.search(q)});
         if(custom?.length){
          working.catalogCustomBasket=custom;
          if(!cleanFoodCombinedLines(working.catalogCart,custom)){
           working.catalogCart=before.catalogCart;delete working.catalogChoices;
           answer={text:'No modifiqué el carrito: todos los productos deben ser de una sola sucursal y cada variante debe ser única.'};
          }
          delete working.catalogReview;
         }
        }
        if(answer){
         answer=await visualFoodChoices(answer,working,port);
         if(working.couponCode)delete working.catalogReview;
         const reviewed=cleanCheckoutReview(working.catalogReview,working.catalogCart);
         const signedReview=cleanNativeFoodCustomReview(working);
         if(customEnabled&&confirm&&signedReview?.status==='confirmed'&&signedReview.evidenceId&&signedReview.proof.expires>Date.now())return {next:current,basket:cleanNativeFoodBasket(working),reply:{text:'Cotización personalizada confirmada. Escribe «Pagar» para reservar tu pedido y abrir Stripe Checkout TEST. Aún no se creó ningún pedido ni se solicitó un pago.',reply_markup:keyboard}};
         if(pickupCheckout&&confirm&&reviewed?.status==='confirmed'&&reviewed.expires>Date.now()&&!working.catalogCustomBasket?.length&&!working.couponCode){
          return {next:current,basket:cleanNativeFoodBasket(working),reply:{text:'Cotización confirmada. Escribe «Pagar» para reservar tu pedido y abrir Stripe Checkout TEST. Aún no se creó ningún pedido ni se solicitó un pago.',reply_markup:keyboard}};
         }
         const text=answer.text.replace(' Si estás de acuerdo, puedes decir «sí, confirmo».','');
         const guidance=reviewed?.status==='reviewed'&&reviewed.expires>Date.now()&&text.includes('Cotización M6/M1 conciliada')?(pickupCheckout?'\nPuedes decir «sí, confirmo» y después «Pagar» para abrir Checkout TEST.':'\nPuedes decir «sí, confirmo» para aprobar únicamente esta cotización. El pago aún no está habilitado.'):'';
         return {next:current,basket:cleanNativeFoodBasket(working),reply:{text:nativePickupGuidance(answer,text,guidance),...(answer.menuCards?{menuCards:answer.menuCards}:{}),reply_markup:keyboard}};
        }
       }
      }
      return {next:current,reply:{text:pickupCheckout&&current==='pickup'?'Estás en Food. Busca un platillo, revisa tu carrito o escribe «Recuperar pago» si tienes un pedido pendiente.':'Estás en Food. El pago y las entregas aún no están habilitados aquí. Puedes consultar restaurantes para recoger o volver al menú de mesa.',reply_markup:keyboard}};
     }
     // Read-only directory contract; no callbacks or cart state.
     const reply=await nativeSponsoredDirectoryReply(port,'pickup')??await catalogReply('ver restaurantes',{}, {discover:()=>port.discover()});
     const basket=cleanNativeFoodBasket(session.nativeFoodBasket,true);
     return {next:'pickup',basket,reply:{text:reply?.text?'TALA EATS Food · Recogida de prueba\n'+reply.text+(pickupCheckout?'\nElige un platillo y revisa tu carrito para comprar en modo TEST.':'\nLa compra todavía no está habilitada desde este acceso.'):'El directorio de prueba no está disponible.',...(reply?.menuCards?{menuCards:reply.menuCards}:{}),reply_markup:keyboard}};
    });
    if(result.memoryAction)return nativeMemoryReply(result.memoryAction,session,session.nativeFoodMode);
    // Apply the preference only after the native proof transaction succeeds.
    const previousMode=session.nativeFoodMode,previousChoices=JSON.stringify(session.nativeFoodBasket?.catalogChoices??null);
    if(result.next){
     if(result.next!==session.nativeFoodMode||mode==='delivery-entry'){const saved=cleanNativeFoodBasket(session.nativeFoodBasket,true);if(saved)session.nativeFoodBasket=saved;}
     session.nativeFoodMode=result.next;
    }else{delete session.nativeFoodMode;const saved=cleanNativeFoodBasket(session.nativeFoodBasket,true);if(saved)session.nativeFoodBasket=saved;}
    if(result.basket)session.nativeFoodBasket=result.basket;
    if(Object.hasOwn(result,'tasteUpdate')){if(result.tasteUpdate)session.nativeTastePreference=result.tasteUpdate;else delete session.nativeTastePreference;}
    if(result.next)delete session.nativeTableContext;
    if(session.nativeFoodBasket&&(result.next!==previousMode||mode==='delivery-entry'||mode==='pickup-discovery'||!result.p2Discovery&&previousChoices!==JSON.stringify(session.nativeFoodBasket.catalogChoices??null)))delete session.nativeFoodBasket.discoveryContext;
    return result.reply;
   }catch(e){
    if(['TELEGRAM_CURRENT_CONSENT_REQUIRED','TELEGRAM_NATIVE_CONTACT_REQUIRED','TELEGRAM_NATIVE_ACCOUNT_REQUIRED'].includes(e?.message))return {text:'Primero acepta las condiciones del piloto y vincula tu cuenta de prueba de Telegram.',reply_markup:{keyboard:[[{text:'Registrar mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}};
    return {text:(pickupCheckout||deliveryCheckout)?'No pude verificar tu acceso a Food. Si intentaste pagar, recupera el pedido pendiente antes de volver a intentarlo.':'No pude verificar tu acceso a Food. No se consultaron datos de una cuenta ajena ni se creó un pedido.'};
   }
  }
 };
}
