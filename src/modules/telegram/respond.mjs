// Single conversational entrypoint for runtime and acceptance tests.
import {serviceTopic} from '../whatsapp/service-guidance.ts';
import {connectedConversation} from './connected-conversation.mjs';
import {visualCatalogReply,cartViewButton} from './catalog-view.mjs';
import {accountIntent,normalizeCustomerText} from './customer-intents.mjs';
import {recommendationReply} from './recommendations.mjs';
import {onboardingReply} from './onboarding.mjs';
import {route,navigationRequest} from './pilot.mjs';
import {conversationalReply} from './conversational.mjs';
import {pilotJourney,pilotOperatorJourney,demoBudgetReply} from './food-journey.mjs';
import {catalogCartReply,cleanCheckoutReview} from './catalog-cart.mjs';
import {catalogReply} from './catalog-reader.mjs';
import {miniAppButton} from './miniapp-auth.mjs';
import {chatDirectoryReply} from './chat-directory.mjs';
import {catalogMedia} from './chat-media.mjs';
import {chatCheckoutReply} from './chat-checkout.mjs';
import {chatCustomSelection} from './chat-custom-selection.mjs';
import {chatServiceReply} from './chat-service.mjs';
export async function respondToPilot(text,session,{port,assistant,mini,onboarding,demoAccountEnabled=false,demoPurchaseEnabled=false,offlinePaymentEnabled=false,deliveryPurchaseEnabled=false,operatorAvailable=false,visualCatalogEnabled=false,chatFirstCatalog=false}={}){
 const present=async reply=>{const answer=visualCatalogEnabled?visualCatalogReply(reply,session,mini,{chatFirst:chatFirstCatalog}):reply;return chatFirstCatalog?catalogMedia(answer,session,port):answer;};
 const optionalCart=reply=>{const extra=cartViewButton(mini,'Abrir vista del carrito (opcional)');return extra?{...reply,reply_markup:{inline_keyboard:[...(reply.reply_markup?.inline_keyboard??[]),...extra.inline_keyboard]}}:reply;};
 const customerHome=()=>({inline_keyboard:[...cartViewButton(mini,session.catalogCart?.length?'Continuar mi carrito':'Explorar catálogo').inline_keyboard,...miniAppButton(mini,'customer').inline_keyboard]});
 if(onboarding){const firstConsent=!session.onboarding;const reply=onboardingReply(text,session,{mini,...onboarding,hasCatalog:Boolean(port),foodFirst:chatFirstCatalog});if(reply){if(chatFirstCatalog&&onboarding.chatVerified===true&&session.onboarding?.role==='customer'&&(firstConsent||navigationRequest(text)==='customer')&&!session.catalogCart?.length&&!session.catalogCustomBasket?.length&&!session.journey){const directory=await chatDirectoryReply(text,session,port,{home:true,media:true});if(directory)return directory;}if(visualCatalogEnabled&&mini&&session.onboarding?.role==='customer'&&navigationRequest(text)==='customer'&&reply.reply_markup?.inline_keyboard?.some(row=>row.some(b=>b.web_app)))return {text:'¡Bienvenido a TALA EATS! 😊 ¿Qué se te antoja hoy? Puedes pedirme comida directamente por aquí. Si prefieres, también tienes el catálogo y tu cuenta como opciones adicionales.',reply_markup:customerHome()};return reply;}}
 if(chatFirstCatalog){const custom=await chatCustomSelection(text,session,port);if(custom)return custom;const service=chatServiceReply(text,session,{mini,demoPurchaseEnabled,operatorAvailable});if(service)return service;const checkout=await chatCheckoutReply(text,session,{port,mini,demoPurchaseEnabled,offlinePaymentEnabled,deliveryPurchaseEnabled});if(checkout)return checkout;}
 const demoActions=new Map([['demo:menu','menu'],['demo:cart','carrito'],['demo:review','revisar carrito'],['demo:status','seguimiento']]);
 const demoAction=demoActions.get(text);
 if(/^catalog:pick:[1-8]:[a-f0-9]{12}(?::(?:[1-9]|10))?$/.test(text)){
  if(session.role!=='customer'||session.journey)return {text:'Selecciona primero el perfil cliente.'};
  return await catalogCartReply(text,session,port)??{text:'Busca nuevamente el platillo.'};
 }
 const confirmButton=text.match(/^catalog:confirm:([a-f0-9-]{36})$/);
 if(confirmButton){
  if(session.role!=='customer'||session.journey||!session.catalogCart?.length)return {text:'Este carrito ya no está activo.'};
  const review=cleanCheckoutReview(session.catalogReview,session.catalogCart);
  if(!review||review.id!==confirmButton[1]||review.expires<=Date.now())return {text:'Esta cotización caducó o cambió. Revisa tu carrito otra vez.',reply_markup:{inline_keyboard:[[{text:'Revisar carrito',callback_data:'catalog:review'}]]}};
  text='sí, confirmo';
 }
 if(text==='catalog:cart'&&!chatFirstCatalog&&visualCatalogEnabled&&session.role==='customer'&&!session.journey&&mini)return {text:'Aquí tienes tu carrito. Puedes cambiar cantidades, buscar más comida o revisar el total.',reply_markup:cartViewButton(mini)};
 if(text==='catalog:cart'||text==='catalog:review'){
  if(session.role!=='customer'||session.journey||!session.catalogCart?.length&&!(chatFirstCatalog&&session.catalogCustomBasket?.length))return {text:'Ese carrito ya no está activo. Puedes buscar otro platillo desde el chat.'};
  const answer=await catalogCartReply(text==='catalog:cart'?'carrito':'revisar carrito',session,port)??{text:'No pude consultar ese carrito de prueba.'};
  const review=cleanCheckoutReview(session.catalogReview,session.catalogCart);
  if(demoPurchaseEnabled&&review?.status==='reviewed'&&review.expires>Date.now())return {...answer,reply_markup:{inline_keyboard:[[{text:'Confirmar pedido de prueba',callback_data:'catalog:confirm:'+review.id}]]}};
  return chatFirstCatalog?optionalCart(answer):answer;
 }
 if(demoAction){if(session.role!=='customer'||!session.journey)return {text:'Esta acción pertenece a una demostración anterior. Cuéntame qué necesitas ahora.'};text=demoAction;}
 const t=normalizeCustomerText(text);
 if(chatFirstCatalog&&session.role==='customer'&&!session.journey){const greet=/^(?:hola|buenas|buenos dias|buenas tardes|buenas noches)$/.test(t)&&!session.catalogCart?.length&&!session.catalogCustomBasket?.length;const directory=await chatDirectoryReply(text,session,port,{home:greet,media:true});if(directory)return directory;}
 if(!chatFirstCatalog&&visualCatalogEnabled&&mini&&typeof port?.directory==='function'&&session.role==='customer'&&!session.journey&&/^(?:restaurantes|ver restaurantes|que restaurantes hay|que restaurantes tienen)$/.test(t))return {text:'¡Claro! Explora los restaurantes disponibles y abre el menú del que más se te antoje.',reply_markup:cartViewButton(mini,'Explorar restaurantes',true)};
 if(visualCatalogEnabled&&mini&&session.role==='customer'&&!session.journey&&/^(?:hola|buenas|buenos dias|buenas tardes|buenas noches)$/.test(t))return {text:session.catalogCart?.length?'¡Hola de nuevo! 😊 Dejaste productos en tu carrito. ¿Continuamos o prefieres buscar algo más?':'¡Hola! 😊 ¿Qué se te antoja hoy? Puedes pedirme un platillo o explorar el catálogo.',reply_markup:customerHome()};
 if(chatFirstCatalog&&port&&session.role==='customer'&&!session.journey&&/^(?:mi carrito|ver mi carrito|ver carrito|abrir mi carrito|abrir carrito|carrito|quiero ver mi carrito|cuanto llevo)$/.test(t)){
  const summary=await catalogCartReply('carrito',session,port);
  if(summary){const review=cleanCheckoutReview(session.catalogReview,session.catalogCart);const safe=demoPurchaseEnabled&&review?.status==='reviewed'&&review.expires>Date.now()?{...summary,reply_markup:{inline_keyboard:[[{text:'Confirmar pedido de prueba',callback_data:'catalog:confirm:'+review.id}]]}}:summary;return optionalCart(safe);}
 }
 if(chatFirstCatalog&&port&&session.role==='customer'&&!session.journey&&/^(?:seguir comprando|continuar comprando|quiero seguir comprando)$/.test(t))return {text:'Tu carrito sigue guardado. ¿Qué más se te antoja? Puedes decirme el nombre del platillo.'};
 if(!chatFirstCatalog&&visualCatalogEnabled&&session.role==='customer'&&!session.journey&&mini&&/^(?:mi carrito|ver mi carrito|ver carrito|abrir mi carrito|abrir carrito|carrito|seguir comprando|continuar comprando|ver catalogo|abrir catalogo|menu|ver menu|que tienen|que hay de comer|quiero ver el menu|quiero ver mi carrito|quiero seguir comprando)$/.test(t))return {text:session.catalogCart?.length?'Tu selección está guardada. Puedes continuar comprando o revisar el total.':'¡Claro! Aquí puedes buscar comida y agregar lo que se te antoje.',reply_markup:cartViewButton(mini,session.catalogCart?.length?'Abrir mi carrito':'Explorar catálogo')};
 if(chatFirstCatalog&&/^(?:mi identidad|identidad|estoy registrado|ya estoy registrado|mi registro|verificar mi identidad|iniciar sesion|registrarme|crear cuenta|quiero registrarme|quiero crear mi cuenta)$/.test(t)){
  if(session.role!=='customer')return {text:'Para consultar tu cuenta de cliente, cambia al espacio de comida.'};
  const verified=onboarding?.chatVerified===true;
  const markup=demoAccountEnabled?miniAppButton(mini,'customer'):null;
  const intro=verified?'Tu acceso a este chat de Telegram está verificado.':'Para verificar tu identidad necesitamos un acceso seguro.';
  return markup?{text:intro+' La vinculación de tu cuenta TALA EATS se comprueba por separado. Puedes crearla o recuperarla en el acceso seguro, sin compartir contraseñas en el chat. (Entorno de prueba)',reply_markup:{inline_keyboard:[[{text:'Acceder a mi cuenta',web_app:markup.inline_keyboard[0][0].web_app}]]}}:{text:intro+' La vinculación de cuenta aún no está disponible. Puedes seguir explorando el catálogo sin comprar.'};
 }
 if(demoAccountEnabled&&accountIntent(t)){
  if(session.role!=='customer')return {text:'Para consultar tu cuenta de cliente de prueba, primero cambia al perfil cliente diciendo «quiero pedir comida».'};
  const markup=miniAppButton(mini,'customer');
  if(markup)return {text:chatFirstCatalog?'¡Claro! Puedes crear o recuperar tu cuenta desde el acceso seguro. No compartas contraseñas ni datos bancarios por chat. (Entorno de prueba)':'¡Claro! Abre tu cuenta y elige «Crear o recuperar cuenta DEMO». No necesitas escribir datos personales en el chat.',reply_markup:{inline_keyboard:[[{text:'Abrir mi cuenta',web_app:markup.inline_keyboard[0][0].web_app}]]}};
 }
 if(demoPurchaseEnabled&&session.role==='customer'&&/^(?:mis pedidos|ver mis pedidos|historial de pedidos|donde esta mi pedido|como va mi pedido|como va el pedido|que paso con mi pedido|estado de mi pedido|seguimiento de mi pedido|ya esta listo mi pedido|quiero ver mis pedidos|puedo ver mi pedido)$/.test(t)){const markup=miniAppButton(mini,'customer');if(markup)return {text:'Claro, aquí puedes consultar el estado actualizado de tus pedidos de prueba. 🍽️',reply_markup:markup};}
 const nav=navigationRequest(text);
 if(nav||/^\/start(?: |$)/.test(text)||/^(cambiar perfil|cambiar espacio|que puedes hacer|ayuda)$/.test(t)||(t==='ver opciones'&&!session.journey)){
  const answer=route(text,session);
  // A role here is only a synthetic navigation preference, never an operator grant.
  if(nav&&onboarding?.chatVerified===true&&session.onboarding){session.onboarding={...session.onboarding,role:nav};onboarding.access.revoke(onboarding.subject);}
  const response=nav==='customer'&&port?{text:'¡Perfecto! Busca un platillo o consulta tu carrito. Si quieres comprar, abre tu cuenta y confirma el pedido.'}:demoPurchaseEnabled&&nav==='merchant'?{text:'Tu restaurante de prueba está conectado. Abre el panel para aceptar y preparar pedidos pagados.'}:demoPurchaseEnabled&&nav==='driver'?{text:'Tu perfil de repartidor está conectado. Abre el panel para cambiar tu disponibilidad. Las entregas a domicilio todavía no están habilitadas.'}:answer;
  if(nav&&onboarding?.chatVerified===true){const markup=nav==='customer'&&visualCatalogEnabled&&mini?customerHome():miniAppButton(mini,nav);if(markup)return {...response,reply_markup:markup};}
  return response;
 }
 if(/^(?:abrir|ver|mostrar)(?: mi| el)? (?:espacio|panel|mini app|aplicacion)$/.test(t)){
  const markup=miniAppButton(mini,session.role??'customer');
  return markup?{text:'Aquí tienes tu espacio de prueba en TALA EATS.',reply_markup:markup}:{text:'Tu espacio todavía no está disponible en este piloto. Podemos seguir por aquí.'};
 }
 const contextual=await connectedConversation(text,session,{port,mini,demoAccountEnabled,demoPurchaseEnabled});if(contextual)return contextual;
 if(port&&serviceTopic({providerId:'',sender:'',timestamp:'',text},session.role??null))return route(text,session);
 const operator=pilotOperatorJourney(text,session);
 if(operator)return operator;
 const customer=!session.role||session.role==='customer';
 if(!customer&&/^(?:quiero probar (?:un )?pedido|probar pedido|quiero (?:hacer |realizar )?(?:un )?pedido de prueba)$/.test(t))return {text:'Podemos hacerlo desde el espacio de cliente. Dime «quiero pedir comida» y retomamos la prueba.'};
 if(customer){
  if(port&&/^(?:quiero (?:hacer |realizar )?(?:un )?pedido de prueba|quiero probar (?:un )?pedido|probar pedido|probar tala eats|iniciar demostracion)$/.test(t)&&!session.journey)return {text:'Tenemos un catálogo de prueba conectado. Dime qué platillo buscas y revisaremos su disponibilidad. No crearemos pedidos reales.'};
  if(onboarding?.chatVerified===true&&!port&&!session.catalogCart?.length){const budget=demoBudgetReply(text,session);if(budget)return budget;}
  const demo=pilotJourney(text,session);
  if(demo)return demo;
  // Only the authenticated transport can opt into automatic fictional selections.
  // Never substitute a fictional catalog for a connected authoritative one.
  if(onboarding?.chatVerified===true&&!port&&!session.journey&&!session.catalogCart?.length){
   const draft={...session};
   pilotJourney('quiero hacer un pedido de prueba',draft);
   const selection=pilotJourney(text,draft);
   if(selection&&draft.journey?.lines?.length){Object.assign(session,draft);return selection;}
   if(/^(?:menu|ver menu|ver opciones|que tienen|que hay de comer)$/.test(t)){
    Object.assign(session,draft);return pilotJourney('menu',session);
   }
  }
  if(session.catalogCart?.length&&/^(?:quiero pagar|pagar|finalizar pedido)$/.test(t)){
   const review=cleanCheckoutReview(session.catalogReview,session.catalogCart);
   if(!review||review.status!=='confirmed'||review.expires<=Date.now())return {text:'Antes de pagar, revisemos el importe de tu carrito. Dime «cuánto llevo» y después confirma la selección.'};
   const markup=miniAppButton(mini,'customer');
   return {text:offlinePaymentEnabled?'Tu selección está confirmada. Abre tu espacio y pulsa «Simular pago y crear pedido». La prueba se concilia localmente, sin conexión a Stripe ni cobros.':demoPurchaseEnabled?'Tu selección está confirmada. Abre tu espacio y pulsa «Preparar pedido de prueba». Guardaremos un pedido pendiente de pago; no se realizará ningún cobro.':'Tu selección de prueba está confirmada. Puedes consultar el resumen en tu espacio. El pago de Stripe Checkout todavía no está habilitado; no se ha realizado ningún cargo.',...(markup?{reply_markup:markup}:{})};
  }
  const cart=await catalogCartReply(text,session,port);
  if(cart){
   const review=cleanCheckoutReview(session.catalogReview,session.catalogCart);
   if(review?.status==='confirmed'&&review.expires>Date.now()&&/^(?:si,? confirmo|confirmo|confirmar pedido)$/.test(t)){
    const markup=miniAppButton(mini,'customer');if(markup)return {...cart,...(offlinePaymentEnabled?{text:'Tu selección está confirmada. Abre el panel para simular el pago y crear el pedido. Si aún no tienes cuenta de prueba, puedes crearla ahí mismo.'}:{}),reply_markup:markup};
   }
   if(demoPurchaseEnabled&&review?.status==='reviewed'&&review.expires>Date.now())return {...cart,reply_markup:{inline_keyboard:[[{text:'Confirmar pedido de prueba',callback_data:'catalog:confirm:'+review.id}]]}};
   return present(cart);
  }
  const rec=await recommendationReply(text,session,port);if(rec)return present(rec);
  const result=await catalogReply(text,session,port);
  if(result)return present(result);
  if(/^(?:hola[, ]+)?(?:tengo hambre|no se que comer|no se que pedir|que me recomiendas)$/.test(t)){
   session.welcomed=true;session.role='customer';
   return {text:'¡Vamos a encontrar algo rico! ¿Se te antojan tacos, una hamburguesa o prefieres algo más ligero?'+(port?' Puedo buscar opciones del catálogo de prueba.':' Si quieres ver cómo funciona un pedido, podemos hacer una demostración.')};
  }
 }
 if(port&&customer&&!session.journey){
  if(/\b(?:domicilio|entrega a casa|enviar a casa)\b/.test(t))return {text:'Por ahora podemos preparar pedidos para recoger. El envío a domicilio aún está en pruebas. ¿Te sirve recogerlo?'};
  if(/\b(?:sin|extra)\s+(?:cebolla|cilantro|queso|chile|salsa|mayonesa|jitomate)\b/.test(t))return {text:'Entiendo tu preferencia. Todavía no puedo guardar cambios de ingredientes en un pedido del catálogo; no la agregaré como si estuviera confirmada.'};
  if(/^(?:gracias|muchas gracias|hola|buenas|adios|hasta luego)$/.test(t))return route(text,session);
  if(/\b(?:cuenta|registrar|registro|perfil)\b/.test(t)&&demoAccountEnabled){const markup=miniAppButton(mini,'customer');return {text:'¿Quieres crear o consultar tu cuenta? Puedes hacerlo desde aquí.',...(markup?{reply_markup:markup}:{})};}
  if(/\b(?:carrito|pedido|pagar|confirmar)\b/.test(t))return {text:session.catalogCart?.length?'Tengo tu selección guardada. ¿Revisamos el importe antes de confirmar?':'Aún no hay productos en tu carrito. Dime qué quieres comer y te muestro opciones.',...(session.catalogCart?.length?{reply_markup:{inline_keyboard:[[{text:'Revisar carrito',callback_data:'catalog:review'}]]}}:{})};
  // Model may suggest only read navigation; server reuses existing authoritative ports.
  // It cannot select a product, set a quantity, confirm, create an account or pay.
  if(assistant){
   const hint=await assistant(text,session,{catalogConnected:true}).catch(()=>null);
   if(hint?.intent==='search'){const found=await catalogReply('buscar '+hint.query,session,port);if(found)return present(found);}
   if(hint?.intent==='cart'){if(!chatFirstCatalog&&visualCatalogEnabled&&mini)return {text:'Aquí tienes tu carrito. Puedes revisar tu selección y el total.',reply_markup:cartViewButton(mini)};const summary=await catalogCartReply('revisar carrito',session,port);if(summary)return chatFirstCatalog?optionalCart(summary):summary;}
   if((hint?.intent==='account'&&demoAccountEnabled||hint?.intent==='orders'&&demoPurchaseEnabled)&&mini){
    const markup=miniAppButton(mini,'customer');return {text:hint.intent==='account'?'Puedes crear o consultar tu cuenta aquí.':'Aquí puedes consultar tus pedidos.',reply_markup:markup};
   }
   if(hint?.text&&typeof hint.text==='string')return {text:hint.text};
  }
  return {text:session.catalogChoices?.offers?.length?'¿Te gustaría elegir alguna de las opciones que te mostré o buscar otro platillo?':'Cuéntame qué se te antoja o cuánto quieres gastar. Te ayudo a encontrar algo del catálogo.'};
 }
 return conversationalReply(text,session,route,assistant);
}
