// Explicit Food context, native customer proof, read-only M6 discovery.
// The mode is a presentation preference, never an account or payment authority.
import {normalizeCustomerText} from './customer-intents.mjs';
import {catalogReply} from './catalog-reader.mjs';
import {catalogCartReply,cleanCatalogCart,cleanCatalogChoices,cleanCheckoutReview,cleanCustomBasket,linkedPickupCart} from './catalog-cart.mjs';
import {nativeFoodModifierReply,nativeFoodCombinedCartReply,cleanFoodCombinedLines,cleanNativeFoodCustomReview} from './native-food-modifiers.mjs';
import {nativeDeliveryCartReply} from './native-food-delivery-cart.mjs';
import {nativeFoodDeliveryReply,cleanNativeDeliveryReview} from './native-food-delivery.mjs';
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
 if(!restore&&delivery){
  const choices=cleanCatalogChoices(value.catalogChoices);if(choices)out.catalogChoices=choices;
  const review=cleanNativeDeliveryReview({...out,deliveryReview:value.deliveryReview});if(review)out.deliveryReview=review;
 }else if(!restore){
  const choices=cleanCatalogChoices(value.catalogChoices);if(choices)out.catalogChoices=choices;
  const review=cleanCheckoutReview(value.catalogReview,cart);if(review&&!custom.length)out.catalogReview=review;
  const signed=cleanNativeFoodCustomReview({...out,customReview:value.customReview});if(signed)out.customReview=signed;
 }
 return out;
}
const keyboard={keyboard:[[{text:'Ver restaurantes para recoger'}],[{text:'Pedir a domicilio'}],[{text:'Volver al menú de mesa'}]],resize_keyboard:true,one_time_keyboard:true};
export function createNativeFoodEntry({env,registration,allowed,customReview,deliveryPreview,pickupCheckout}){
 if(env?.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL!==NATIVE_FOOD_APPROVAL||typeof registration?.withCustomer!=='function'||!(allowed instanceof Set))throw Error('TELEGRAM_NATIVE_FOOD_DISABLED');
 if(pickupCheckout&&(env.TALA_TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_CHAT_CHECKOUT_ONLY'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||typeof pickupCheckout.prepare!=='function'||typeof pickupCheckout.recover!=='function'||typeof pickupCheckout.issue!=='function'))throw Error('TELEGRAM_NATIVE_FOOD_CHAT_CHECKOUT_DISABLED');
 async function paymentReply(token,working,recoverOnly){
  const reviewed=cleanCheckoutReview(working.catalogReview,working.catalogCart);
  try{
   // Pending order is authoritative even after restart. Never create a
   // second payment merely because the last response was lost.
   let pending=await pickupCheckout.recover(token);
   const recovered=Boolean(pending);
   if(!pending){
    if(recoverOnly)return {text:'No encontré un pago pendiente recuperable en tu cuenta de prueba. Revisa tu carrito antes de iniciar otro pedido.',reply_markup:keyboard};
    if(working.catalogCustomBasket?.length)return {text:'El pago de pedidos personalizados todavía no está conectado. Conservé tu carrito.',reply_markup:keyboard};
    if(!reviewed||reviewed.status!=='confirmed'||reviewed.expires<=Date.now())return {text:'Primero revisa tu carrito y confirma la cotización vigente. Después escribe «Pagar».',reply_markup:keyboard};
    pending=await pickupCheckout.prepare(token,{cart:linkedPickupCart(working.catalogCart),review:reviewed,confirmed:true});
   }
   if(!pending||pending.status!=='awaiting_payment'||pending.paymentConfirmed!==false||pending.testOnly!==true||pending.commercialReady!==false||typeof pending.orderId!=='string'||!/^[a-f0-9-]{36}$/.test(pending.orderId)||!/^[1-9][0-9]{0,8}$/.test(pending.totalMinor??'')||(!recovered&&pending.totalMinor!==reviewed.totalMinor))throw Error('TELEGRAM_NATIVE_PICKUP_PENDING_MISMATCH');
   const link=await pickupCheckout.issue(token,pending.orderId);
   const url=new URL(link?.url);
   if(url.origin!=='https://checkout.stripe.com'||url.username||url.password||link.orderId!==pending.orderId||link.totalMinor!==pending.totalMinor||link.paymentConfirmed!==false||link.testOnly!==true||link.commercialReady!==false||link.providerSessionCreated!==true||!/^cs_test_[A-Za-z0-9_]{8,256}$/.test(link.sessionId??'')||!url.pathname.split('/').includes(link.sessionId)||link.expiresAt!==pending.checkoutExpiresAt||Date.parse(link.expiresAt)<=Date.now())throw Error('TELEGRAM_NATIVE_PICKUP_LINK_INVALID');
   // A recovered checkout may belong to an older basket; invalidate any
   // current approval, but never silently discard a different selection.
   delete working.catalogReview;
   if(!recovered){working.catalogCart=[];delete working.catalogChoices;}
   const amount=(Number(pending.totalMinor)/100).toFixed(2);
   return {text:(recovered?'Recuperé tu pedido pendiente de prueba.':'Tu pedido de prueba está reservado.')+'\\nPedido #'+pending.orderId.slice(0,8).toUpperCase()+'\\nTotal: 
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
    const result=await registration.withCustomer(update,async token=>{
     if(mode==='table-return')return {next:null,reply:{text:'Volviste al servicio en mesa. Escanea el QR de tu mesa si todavía no tienes una visita activa.',reply_markup:{keyboard:[[{text:'Ver menú'}],[{text:'Mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}}};
     if(mode==='delivery-entry'&&deliveryPreview)return {next:'delivery',reply:{text:'Estás en TALA EATS Food · Domicilio de prueba. Busca un platillo, agrega productos y consulta «Mis domicilios» para cotizar el carrito. No se habilita el pago.',reply_markup:{keyboard:[[{text:'Ver restaurantes'},{text:'Mi carrito'}],[{text:'Mis domicilios'}],[{text:'Ver restaurantes para recoger'}],[{text:'Volver al menú de mesa'}]],resize_keyboard:true,one_time_keyboard:true}}};
     if(mode==='delivery-entry')return {next:'delivery',reply:{text:'Estás en TALA EATS Food. La entrega a domicilio todavía no está habilitada en este piloto. Puedes consultar restaurantes para recoger; no se creó ningún pedido.',reply_markup:keyboard}};
     if(mode==='food-context'){
      const current=cleanNativeFoodMode(session.nativeFoodMode);
      if(current==='delivery'&&deliveryPreview){
       const basket=cleanNativeFoodBasket(session.nativeFoodBasket,false,true)??{catalogCart:[]};
       const raw=update.message.text,t=normalizeCustomerText(raw);
       const locationIntent=/^(?:mis domicilios|ver domicilios|elegir domicilio|cotizar envio|confirmar envio|confirmo|si,? confirmo|confirmar pedido)$/.test(t)||/^cotizar domicilio(?: |$)/.test(t);
       const edit=locationIntent?null:await nativeDeliveryCartReply(raw,basket,port);
       const reply=edit??await nativeFoodDeliveryReply(raw,basket,{places:()=>deliveryPreview.places(token),quote:input=>deliveryPreview.quote(token,input),...(typeof deliveryPreview.confirm==='function'?{confirm:(input,review)=>deliveryPreview.confirm(token,input,review)}:{})},port);
       return {next:current,basket:cleanNativeFoodBasket(basket,false,true),reply:{...reply,reply_markup:{keyboard:[[{text:'Ver restaurantes'},{text:'Mi carrito'}],[{text:'Mis domicilios'}],[{text:'Ver restaurantes para recoger'}],[{text:'Volver al menú de mesa'}]],resize_keyboard:true,one_time_keyboard:true}}};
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
        // Cart edits must check modifiers too; absent modifier contract is not permission.
        const guarded={read:ref=>port.read(ref),search:q=>port.search(q),modifierPreview:port.modifierPreview??{describe:async()=>{throw Error('TELEGRAM_FOOD_MODIFIER_VERIFICATION_REQUIRED');}},...(typeof port.preview==='function'?{preview:cart=>port.preview(cart)}:{})};
        if(!guarded.preview)delete working.catalogReview;
        const confirm=/^(?:confirmar pedido|confirmo|si,? confirmo)$/.test(t);
        // No confirmation from a local estimate or an expired/missing review.
        if(confirm&&!working.catalogCustomBasket?.length&&(!guarded.preview||!cleanCheckoutReview(working.catalogReview,working.catalogCart)||working.catalogReview.expires<=Date.now())){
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
         const reviewed=cleanCheckoutReview(working.catalogReview,working.catalogCart);
         if(pickupCheckout&&confirm&&reviewed?.status==='confirmed'&&reviewed.expires>Date.now()&&!working.catalogCustomBasket?.length){
          return {next:current,basket:cleanNativeFoodBasket(working),reply:{text:'Cotización confirmada. Escribe «Pagar» para reservar tu pedido y abrir Stripe Checkout TEST. Aún no se creó ningún pedido ni se solicitó un pago.',reply_markup:keyboard}};
         }
         const text=answer.text.replace(' Si estás de acuerdo, puedes decir «sí, confirmo».','');
         const guidance=reviewed?.status==='reviewed'&&reviewed.expires>Date.now()&&text.includes('Cotización M6/M1 conciliada')?(pickupCheckout?'\nPuedes decir «sí, confirmo» y después «Pagar» para abrir Checkout TEST.':'\nPuedes decir «sí, confirmo» para aprobar únicamente esta cotización. El pago aún no está habilitado.'):'';
         return {next:current,basket:cleanNativeFoodBasket(working),reply:{text:text+guidance+'\n\nPuedes elegir por número, pedir una cantidad o escribir «Mi carrito». No hay reserva ni pago.',reply_markup:keyboard}};
        }
       }
      }
      return {next:current,reply:{text:pickupCheckout&&current==='pickup'?'Estás en Food. Busca un platillo, revisa tu carrito o escribe «Recuperar pago» si tienes un pedido pendiente.':'Estás en Food. El pago y las entregas aún no están habilitados aquí. Puedes consultar restaurantes para recoger o volver al menú de mesa.',reply_markup:keyboard}};
     }
     // Read-only directory contract; no callbacks or cart state.
     const reply=await catalogReply('ver restaurantes',{}, {discover:()=>port.discover()});
     const basket=cleanNativeFoodBasket(session.nativeFoodBasket,true);
     return {next:'pickup',basket,reply:{text:reply?.text?'TALA EATS Food · Recogida de prueba\n'+reply.text+(pickupCheckout?'\nElige un platillo y revisa tu carrito para comprar en modo TEST.':'\nLa compra todavía no está habilitada desde este acceso.'):'El directorio de prueba no está disponible.',reply_markup:keyboard}};
    });
    // Apply the preference only after the native proof transaction succeeds.
    if(result.next){
     if(result.next!==session.nativeFoodMode||mode==='delivery-entry'){const saved=cleanNativeFoodBasket(session.nativeFoodBasket,true);if(saved)session.nativeFoodBasket=saved;}
     session.nativeFoodMode=result.next;
    }else{delete session.nativeFoodMode;const saved=cleanNativeFoodBasket(session.nativeFoodBasket,true);if(saved)session.nativeFoodBasket=saved;}
    if(result.basket)session.nativeFoodBasket=result.basket;
    return result.reply;
   }catch(e){
    if(['TELEGRAM_CURRENT_CONSENT_REQUIRED','TELEGRAM_NATIVE_CONTACT_REQUIRED','TELEGRAM_NATIVE_ACCOUNT_REQUIRED'].includes(e?.message))return {text:'Primero acepta las condiciones del piloto y vincula tu cuenta de prueba de Telegram.',reply_markup:{keyboard:[[{text:'Registrar mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}};
    return {text:pickupCheckout?'No pude verificar tu acceso a Food. Si intentaste pagar, recupera el pedido pendiente antes de volver a intentarlo.':'No pude verificar tu acceso a Food. No se consultaron datos de una cuenta ajena ni se creó un pedido.'};
   }
  }
 };
}
+amount+' MXN\\nPago pendiente de verificación. No se realizará un cobro real.',reply_markup:{inline_keyboard:[[{text:'Abrir Stripe Checkout TEST',url:url.href}]]}};
  }catch{
   // Preparation or issuance may have committed before an error. Do not
   // assert that no order was created, or initiate another checkout.
   return {text:'No pude verificar el enlace de pago de prueba. Puede existir un pedido pendiente. Escribe «Recuperar pago» antes de volver a intentar. No confirmamos ningún cobro.',reply_markup:keyboard};
  }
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
  matches:(update,session)=>Boolean(intent(update,session)),
  async handle(update,port,session={}){
   const mode=intent(update,session);if(!mode)return null;
   if(typeof port?.discover!=='function')throw Error('TELEGRAM_NATIVE_FOOD_CATALOG_REQUIRED');
   try{
    const result=await registration.withCustomer(update,async token=>{
     if(mode==='table-return')return {next:null,reply:{text:'Volviste al servicio en mesa. Escanea el QR de tu mesa si todavía no tienes una visita activa.',reply_markup:{keyboard:[[{text:'Ver menú'}],[{text:'Mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}}};
     if(mode==='delivery-entry'&&deliveryPreview)return {next:'delivery',reply:{text:'Estás en TALA EATS Food · Domicilio de prueba. Busca un platillo, agrega productos y consulta «Mis domicilios» para cotizar el carrito. No se habilita el pago.',reply_markup:{keyboard:[[{text:'Ver restaurantes'},{text:'Mi carrito'}],[{text:'Mis domicilios'}],[{text:'Ver restaurantes para recoger'}],[{text:'Volver al menú de mesa'}]],resize_keyboard:true,one_time_keyboard:true}}};
     if(mode==='delivery-entry')return {next:'delivery',reply:{text:'Estás en TALA EATS Food. La entrega a domicilio todavía no está habilitada en este piloto. Puedes consultar restaurantes para recoger; no se creó ningún pedido.',reply_markup:keyboard}};
     if(mode==='food-context'){
      const current=cleanNativeFoodMode(session.nativeFoodMode);
      if(current==='delivery'&&deliveryPreview){
       const basket=cleanNativeFoodBasket(session.nativeFoodBasket,false,true)??{catalogCart:[]};
       const raw=update.message.text,t=normalizeCustomerText(raw);
       const locationIntent=/^(?:mis domicilios|ver domicilios|elegir domicilio|cotizar envio|confirmar envio|confirmo|si,? confirmo|confirmar pedido)$/.test(t)||/^cotizar domicilio(?: |$)/.test(t);
       const edit=locationIntent?null:await nativeDeliveryCartReply(raw,basket,port);
       const reply=edit??await nativeFoodDeliveryReply(raw,basket,{places:()=>deliveryPreview.places(token),quote:input=>deliveryPreview.quote(token,input),...(typeof deliveryPreview.confirm==='function'?{confirm:(input,review)=>deliveryPreview.confirm(token,input,review)}:{})},port);
       return {next:current,basket:cleanNativeFoodBasket(basket,false,true),reply:{...reply,reply_markup:{keyboard:[[{text:'Ver restaurantes'},{text:'Mi carrito'}],[{text:'Mis domicilios'}],[{text:'Ver restaurantes para recoger'}],[{text:'Volver al menú de mesa'}]],resize_keyboard:true,one_time_keyboard:true}}};
      }
      if(current==='pickup'&&typeof port.read==='function'&&typeof port.search==='function'){
       const raw=update.message.text,t=normalizeCustomerText(raw);
       // Never accept legacy callback payloads, payment commands or table actions here.
       if(!/^(?:catalog:|native:|demo:|role:)/.test(t)&&!/^\/?start\b/.test(t)&&!/^(?:pagar|quiero pagar|finalizar pedido)$/.test(t)){
        const working={role:'customer',...cleanNativeFoodBasket(session.nativeFoodBasket)};
        const signed=customReview?{preview:input=>customReview.preview(token,input),confirm:(input,review)=>customReview.confirm(token,input,review)}:undefined;
        if(!signed)delete working.customReview;
        // Cart edits must check modifiers too; absent modifier contract is not permission.
        const guarded={read:ref=>port.read(ref),search:q=>port.search(q),modifierPreview:port.modifierPreview??{describe:async()=>{throw Error('TELEGRAM_FOOD_MODIFIER_VERIFICATION_REQUIRED');}},...(typeof port.preview==='function'?{preview:cart=>port.preview(cart)}:{})};
        if(!guarded.preview)delete working.catalogReview;
        const confirm=/^(?:confirmar pedido|confirmo|si,? confirmo)$/.test(t);
        // No confirmation from a local estimate or an expired/missing review.
        if(confirm&&!working.catalogCustomBasket?.length&&(!guarded.preview||!cleanCheckoutReview(working.catalogReview,working.catalogCart)||working.catalogReview.expires<=Date.now())){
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
         const reviewed=cleanCheckoutReview(working.catalogReview,working.catalogCart);
         const text=answer.text.replace(' Si estás de acuerdo, puedes decir «sí, confirmo».','');
         const guidance=reviewed?.status==='reviewed'&&reviewed.expires>Date.now()&&text.includes('Cotización M6/M1 conciliada')?'\nPuedes decir «sí, confirmo» para aprobar únicamente esta cotización. El pago aún no está habilitado.':'';
         return {next:current,basket:cleanNativeFoodBasket(working),reply:{text:text+guidance+'\n\nPuedes elegir por número, pedir una cantidad o escribir «Mi carrito». No hay reserva ni pago.',reply_markup:keyboard}};
        }
       }
      }
      return {next:current,reply:{text:'Estás en Food. El pago y las entregas aún no están habilitados aquí. Puedes consultar restaurantes para recoger o volver al menú de mesa.',reply_markup:keyboard}};
     }
     // Read-only directory contract; no callbacks or cart state.
     const reply=await catalogReply('ver restaurantes',{}, {discover:()=>port.discover()});
     const basket=cleanNativeFoodBasket(session.nativeFoodBasket,true);
     return {next:'pickup',basket,reply:{text:reply?.text?'TALA EATS Food · Recogida de prueba\n'+reply.text+'\nLa compra todavía no está habilitada desde este acceso.':'El directorio de prueba no está disponible.',reply_markup:keyboard}};
    });
    // Apply the preference only after the native proof transaction succeeds.
    if(result.next){
     if(result.next!==session.nativeFoodMode||mode==='delivery-entry'){const saved=cleanNativeFoodBasket(session.nativeFoodBasket,true);if(saved)session.nativeFoodBasket=saved;}
     session.nativeFoodMode=result.next;
    }else{delete session.nativeFoodMode;const saved=cleanNativeFoodBasket(session.nativeFoodBasket,true);if(saved)session.nativeFoodBasket=saved;}
    if(result.basket)session.nativeFoodBasket=result.basket;
    return result.reply;
   }catch(e){
    if(['TELEGRAM_CURRENT_CONSENT_REQUIRED','TELEGRAM_NATIVE_CONTACT_REQUIRED','TELEGRAM_NATIVE_ACCOUNT_REQUIRED'].includes(e?.message))return {text:'Primero acepta las condiciones del piloto y vincula tu cuenta de prueba de Telegram.',reply_markup:{keyboard:[[{text:'Registrar mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}};
    return {text:'No pude verificar tu acceso a Food. No se consultaron datos de una cuenta ajena ni se creó un pedido.'};
   }
  }
 };
}
