import {normalizeCustomerText} from './customer-intents.mjs';
import {cleanCatalogChoices,catalogChoiceKey,cleanCatalogCart,catalogCartReply} from './catalog-cart.mjs';
import {miniAppButton} from './miniapp-auth.mjs';
import {quoteOrder} from '../orders/pricing.ts';
const money=n=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(n)/100);
const indexWords={primera:1,primero:1,segunda:2,segundo:2,tercera:3,tercero:3,cuarta:4,cuarto:4,quinta:5,quinto:5,sexta:6,sexto:6,septima:7,septimo:7,octava:8,octavo:8};
const qtyWords={una:1,uno:1,un:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
const button=(label,command)=>({inline_keyboard:[[{text:label,callback_data:command}]]});
export async function connectedConversation(raw,session,{port,mini,demoAccountEnabled=false,demoPurchaseEnabled=false}={}){
 if(!port||session.journey||typeof raw!=='string'||raw.length>240)return null;
 const t=normalizeCustomerText(raw);
 const role=session.role;
 const cart=cleanCatalogCart(session.catalogCart??[])??[];
 const choices=cleanCatalogChoices(session.catalogChoices),offers=choices&&choices.expires>Date.now()?choices.offers:[];
 if(/^(?:eres (?:una persona|humano|humana|un bot)|hablo con (?:una persona|un robot)|quien eres)$/.test(t))return {text:'Soy el asistente virtual de TALA EATS. 😊 Puedo ayudarte a encontrar comida y gestionar tu pedido sin que tengas que usar comandos.'};
 if(/^(?:gracias(?: por tu ayuda)?|muchas gracias|muchisimas gracias|te agradezco|excelente gracias)$/.test(t))return {text:cart.length&&role==='customer'?'¡Con gusto! Tu carrito sigue guardado por si quieres continuar.':'¡Con gusto! Aquí estoy cuando me necesites. 😊'};
 if(/^(?:no me entiendes|no entendiste|eso no fue lo que pedi|eso no es lo que quiero|no me ayudas|no funciona|me estas confundiendo)$/.test(t))return {text:role==='customer'?'Perdón por la confusión. '+(cart.length?'Tu carrito sigue intacto. ¿Qué quieres cambiar?':offers.length?'Tengo las opciones anteriores. ¿Quieres elegir una o buscar algo distinto?':'Dime qué estabas intentando hacer y retomamos desde ahí.'):'Perdón por la confusión. Cuéntame qué operación intentabas hacer y te ayudo a retomarla.'};
 if(role==='merchant'&&demoPurchaseEnabled&&/^(?:(?:quiero |puedo |me gustaria )?(?:ver|consultar|revisar|aceptar|preparar) (?:mis |los |un )?pedidos?|(?:tengo|hay) (?:algun |nuevos? )?pedidos?|mis pedidos|que pedidos tengo|pedidos pendientes)$/.test(t)){
  const markup=miniAppButton(mini,'merchant');if(markup)return {text:'Vamos a revisar los pedidos de tu restaurante. Desde aquí puedes aceptar los nuevos y actualizar su preparación.',reply_markup:markup};
 }
 if(role==='driver'&&/^(?:quiero (?:ver|consultar) mis entregas|mis entregas|ver mis entregas|tengo entregas|tengo entregas asignadas|que entregas tengo|hay entregas para mi)$/.test(t)){
  const markup=miniAppButton(mini,'driver');if(markup)return {text:'Aquí puedes consultar tus entregas de prueba asignadas, desde «Consultar mis entregas». No hay nuevas asignaciones a domicilio habilitadas.',reply_markup:markup};
 }
 if(role==='driver'&&/^(?:quiero (?:conectarme|desconectarme|repartir|ponerme disponible)|mi disponibilidad|estoy disponible|quiero estar en linea)$/.test(t)){
  const markup=miniAppButton(mini,'driver');if(markup)return {text:'Te abro tu espacio de repartidor para revisar o cambiar tu disponibilidad. Las asignaciones a domicilio aún no están habilitadas.',reply_markup:markup};
 }
 if(role!=='customer')return null;
 // Read-only follow-up: quantity quotes use the currently visible, freshly read
 // offer, never add an item or confirm a purchase based on a price question.
 const quantityQuote=t.match(/^(?:cuanto (?:cuesta[n]?|vale[n]?|sale[n]?)|en cuanto (?:queda[n]?|sale[n]?)|cuanto pagaria por) (?:(?:por|si pido) )?(un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|[1-9]|10)(?: ordenes?)? (?:de la |del |de el )?(primera|primero|segunda|segundo|tercera|tercero|cuarta|cuarto|quinta|quinto|sexta|sexto|septima|septimo|octava|octavo)(?: opcion)?$/);
 if(quantityQuote){
  const count=qtyWords[quantityQuote[1]]??Number(quantityQuote[1]),index=indexWords[quantityQuote[2]],o=offers[index-1];
  if(!o)return {text:'Esa búsqueda ya no está vigente. Dime qué platillo quieres y revisamos el precio de nuevo.'};
  const fresh=await port.read({storeId:o.storeId,branchId:o.branchId,variantId:o.variantId}).catch(()=>null);
  if(!fresh||fresh.version!==o.version||fresh.priceMinor!==o.priceMinor)return {text:'Cambió el precio o la disponibilidad. Prefiero actualizar la búsqueda antes de darte un total.'};
  if(fresh.tracked&&fresh.stock<count)return {text:'Por ahora no hay suficientes órdenes de '+o.name+' para esa cantidad. ¿Te muestro otras opciones?'};
  const q=quoteOrder({lines:[{unitMinor:BigInt(o.priceMinor),quantity:count}],fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  const compatible=!cart.length||cart[0].storeId===o.storeId&&cart[0].branchId===o.branchId;
  const existing=cart.find(l=>l.variantId===o.variantId&&l.branchId===o.branchId)?.quantity??0;
  const canAdd=compatible&&existing+count<=10&&(!fresh.tracked||existing+count<=fresh.stock)&&(existing>0||cart.length<8);
  return {text:count+' '+(count===1?'orden':'órdenes')+' de '+o.name+' quedarían en '+money(q.totalMinor)+' para recoger, con servicio incluido. No incluye envío ni el resto de tu carrito. No agregué nada.'+(canAdd?' ¿Las agregamos?':''),...(canAdd?{reply_markup:button('Agregar '+count+(count===1?' orden':' órdenes'),'catalog:pick:'+index+':'+catalogChoiceKey(choices)+':'+count)}:{})};
 }
 if(/^(?:que incluye|que trae|de que son|que ingredientes tiene) (?:la |el )?(primera|primero|segunda|segundo|tercera|tercero|cuarta|cuarto|quinta|quinto|sexta|sexto|septima|septimo|octava|octavo)(?: opcion)?$/.test(t)){
  const which=t.match(/(?:primera|primero|segunda|segundo|tercera|tercero|cuarta|cuarto|quinta|quinto|sexta|sexto|septima|septimo|octava|octavo)/);
  const o=offers[indexWords[which[0]]-1];
  if(!o)return {text:'Ya no tengo vigente esa opción. ¿Buscamos el platillo otra vez?'};
  const fresh=await port.read({storeId:o.storeId,branchId:o.branchId,variantId:o.variantId}).catch(()=>null);
  if(!fresh||fresh.version!==o.version||fresh.priceMinor!==o.priceMinor)return {text:'Esa opción cambió. Busquemos de nuevo antes de revisar sus detalles.'};
  return {text:'Es '+o.name+' de '+o.storeName+(o.label?' ('+o.label+')':'')+'. El restaurante aún no proporciona una lista de ingredientes verificada en este catálogo; prefiero no inventártela.'};
 }
 if(/^(?:cuanto cuesta|cuanto vale|cuanto sale|que precio tiene) (?:la |el )?(primera|primero|segunda|segundo|tercera|tercero|cuarta|cuarto|quinta|quinto|sexta|sexto|septima|septimo|octava|octavo)(?: opcion)?$/.test(t)){
  const m=t.match(/(?:primera|primero|segunda|segundo|tercera|tercero|cuarta|cuarto|quinta|quinto|sexta|sexto|septima|septimo|octava|octavo)/);
  const o=offers[indexWords[m[0]]-1];if(!o)return {text:'Esa opción ya no está disponible en la búsqueda anterior. ¿Qué platillo quieres que vuelva a buscar?'};
  const current=await port.read({storeId:o.storeId,branchId:o.branchId,variantId:o.variantId}).catch(()=>null);
  if(!current||current.version!==o.version||current.priceMinor!==o.priceMinor)return {text:'El precio o la disponibilidad cambió. Busquemos el platillo nuevamente para darte un importe actualizado.'};
  const q=quoteOrder({lines:[{unitMinor:BigInt(o.priceMinor),quantity:1}],fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  return {text:o.name+' de '+o.storeName+' cuesta '+money(o.priceMinor)+' por orden. Con servicio, una orden para recoger queda en '+money(q.totalMinor)+'. ¿Te gustaría agregarla?',reply_markup:button('Agregar una orden','catalog:pick:'+indexWords[m[0]]+':'+catalogChoiceKey(choices))};
 }
 if(/^(?:cual (?:es la|es el) (?:mas barat[oa]|mas economic[oa])|cual me recomiendas(?: de esos| de esas| de las opciones)?|de esos cual me recomiendas|la mas barata|el mas barato)$/.test(t)&&offers.length){
  const ranked=offers.map((o,i)=>({o,i})).filter(({o})=>!cart.length||cart[0].storeId===o.storeId&&cart[0].branchId===o.branchId).sort((a,b)=>Number(a.o.priceMinor)-Number(b.o.priceMinor)||a.i-b.i);
  if(!ranked.length)return {text:'Tu carrito pertenece a otro restaurante. Si quieres, buscamos opciones del mismo lugar para no mezclar pedidos.'};
  const {o,i}=ranked[0];const fresh=await port.read({storeId:o.storeId,branchId:o.branchId,variantId:o.variantId}).catch(()=>null);
  if(!fresh||fresh.version!==o.version||fresh.priceMinor!==o.priceMinor)return {text:'La opción que te iba a recomendar cambió. Mejor actualizamos la búsqueda.'};
  return {text:'Si buscas ahorrar, elegiría '+o.name+' de '+o.storeName+'. Es la opción de menor precio entre las que te mostré: '+money(o.priceMinor)+' por orden, antes del servicio. ¿Te late?',reply_markup:button('Agregar una orden','catalog:pick:'+(i+1)+':'+catalogChoiceKey(choices))};
 }
 const short=t.match(/^(?:mejor |entonces |va,? |ok,? )?(un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|[1-9]|10)(?: ordenes?)? (?:de la |del |de el )?(primera|primero|segunda|segundo|tercera|tercero|cuarta|cuarto|quinta|quinto|sexta|sexto|septima|septimo|octava|octavo)(?: opcion)?$/);
 if(short&&offers.length)return catalogCartReply('catalog:pick:'+indexWords[short[2]]+':'+catalogChoiceKey(choices)+':'+(qtyWords[short[1]]??Number(short[1])),session,port);
 if(/^(?:mejor (?:no|otra cosa)|cambie de opinion|ya no quiero eso)$/.test(t)){
  delete session.catalogChoices;delete session.recommendation;return {text:cart.length?'Sin problema. Dejamos de buscar eso; tu carrito no cambió. ¿Qué se te antoja ahora?':'Sin problema. ¿Se te antoja algo distinto?'};
 }
 if(/^(?:como va mi pedido|donde esta mi pedido|ya esta listo mi pedido|que paso con mi pedido|ver estado de mi pedido|seguimiento de mi pedido)$/.test(t)&&demoPurchaseEnabled){
  const markup=miniAppButton(mini,'customer');if(markup)return {text:'Te abro tus pedidos para que consultes el estado actualizado. Así no tengo que adivinar si ya está listo.',reply_markup:markup};
 }
 if(/^(?:que sigue|y ahora(?: que)?|que hago ahora|como seguimos)$/.test(t)){
  if(cart.length)return {text:'Ya tienes '+cart.reduce((n,l)=>n+l.quantity,0)+' unidades en tu carrito. Revisemos el importe y después decides si confirmas.',reply_markup:button('Revisar pedido','catalog:review')};
  if(offers.length)return {text:'Ya encontramos opciones. Elige la que te guste y cuántas órdenes quieres; también puedes decirme «dos de la primera».'};
  return {text:'Primero encontremos algo que se te antoje. ¿Qué te gustaría comer? 😊'};
 }
 return null;
}
