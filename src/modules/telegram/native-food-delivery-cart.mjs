// Native delivery draft: reuse catalog mutations, not pickup quote/confirmation.
import {normalizeCustomerText,foodOrderIntent} from './customer-intents.mjs';
import {catalogReply} from './catalog-reader.mjs';
import {visualFoodChoices} from './native-food-visual-catalog.mjs';
import {catalogCartReply,cleanCatalogCart,cleanCustomBasket} from './catalog-cart.mjs';
import {cleanFoodCombinedLines,nativeFoodModifierReply} from './native-food-modifiers.mjs';
const say=text=>({text});
export async function nativeDeliveryCartReply(raw,basket,port){
 const t=normalizeCustomerText(raw);
 if(/^(?:catalog:|native:|demo:|role:|onboard:)/.test(t)||/^(?:pagar|quiero pagar|finalizar pedido|confirmar pedido|confirmo|si,? confirmo|confirmar envio)$/.test(t))return null;
 const plain=cleanCatalogCart(basket.catalogCart??[]),custom=cleanCustomBasket(basket.catalogCustomBasket??[]);
 if(!plain||!custom||!cleanFoodCombinedLines(plain,custom))throw Error('TELEGRAM_NATIVE_DELIVERY_CART_INVALID');
 if(/^(?:mi carrito|carrito|ver (?:mi |el )?carrito|cuanto llevo|cuanto es|cuanto seria|cuanto sale|cual es el total|revisar (?:mi |el )?carrito|revisar pedido)$/.test(t)){
  return say(plain.length||custom.length?'Tu carrito para domicilio:\n'+plain.map((l,i)=>(i+1)+'. '+l.quantity+' × '+l.name).concat(custom.map((l,i)=>'Personalización '+(i+1)+': '+l.quantity+' × '+l.name)).join('\n')+'\n'+'Escribe «Mis domicilios» para verificar cobertura y el importe completo.':'Tu carrito está vacío. Busca un platillo y agrega lo que prefieras.');
 }
 if(/^(?:vaciar (?:mi |el )?carrito|quita todo)$/.test(t)){
  basket.catalogCart=[];delete basket.catalogCustomBasket;delete basket.catalogChoices;delete basket.deliveryReview;
  return say('Vacié tu carrito para domicilio.');
 }
 const removeCustom=t.match(/^quitar personalizacion ([1-8])$/);
 if(removeCustom){
  if(!custom[Number(removeCustom[1])-1])return say('No encontré esa personalización.');
  basket.catalogCustomBasket=custom.filter((_,i)=>i!==Number(removeCustom[1])-1);delete basket.deliveryReview;
  return say('Quité esa personalización del carrito para domicilio.');
 }
 if(/^(?:personalizar|cotizar personalizacion|guardar personalizacion)(?: |$)/.test(t)){
  delete basket.deliveryReview;
  const reply=await nativeFoodModifierReply(raw,basket,port,Date.now(),true);
  return reply?{text:reply.text+'\nEl importe completo con envío se verifica al cotizar tu domicilio.'}:null;
 }
 if(typeof port.read!=='function'||typeof port.search!=='function')return null;
 const mutation=Boolean(foodOrderIntent(raw))||/^(?:quiero|agrega|agregame|ponme|dame|me llevo|elijo) (?:(?:un|una|uno|dos|tres|cuatro|cinco|[1-9]|10) (?:del |de la |de el |de )?)?(?:(?:el |la )?(?:primero|primera|segundo|segunda|tercero|tercera|cuarto|cuarta|quinto|quinta)|(?:opcion |numero )[1-8])$/.test(t)||/^(?:quita|elimina|retira) (?:la |el )?(?:opcion |producto )[1-8](?: del carrito)?$/.test(t)||/^(?:deja|dejame|cambia|ajusta) (?:la |el )?(?:opcion |producto )[1-8] (?:a|en) (?:un|una|uno|dos|tres|cuatro|cinco|[1-9]|10)(?: unidades)?$/.test(t)||/^(?:dejame|deja|cambia a|solo quiero) (?:un|una|uno|dos|tres|cuatro|cinco|[1-9]|10)(?: unidades)?$/.test(t);
 const working={role:'customer',catalogCart:plain,catalogChoices:basket.catalogChoices};
 // No preview supplied: no pickup review can be issued by this path.
 const guarded={read:ref=>port.read(ref),search:q=>port.search(q),modifierPreview:port.modifierPreview??{describe:async()=>{throw Error('TELEGRAM_FOOD_MODIFIER_VERIFICATION_REQUIRED');}}};
 let answer=mutation?await catalogCartReply(raw,working,guarded):await catalogReply(t==='ver menu'||t==='ver catalogo'?'ver restaurantes':raw,working,{discover:()=>port.discover(),search:q=>port.search(q)});
 if(!answer){
  // Unrecognized order-like follow-up: ask, never guess a product or mutate the cart.
  if(/^(?:qu )?(?:quiero|quisiera|me das|me puedes dar|dame|ponme|agrega(?:me)?) (?:un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|\d{1,3})\b/.test(t))return say('No entendí bien qué producto quieres. Dime la cantidad y el número de la ficha, por ejemplo «Quiero 4 órdenes de la 5». Tu carrito sigue igual.');
  return null;
 }
 answer=await visualFoodChoices(answer,working,port);
 // Conservatively invalidate approval on every recognized search or edit.
 delete basket.deliveryReview;
 if(!cleanFoodCombinedLines(working.catalogCart,custom))return say('No modifiqué el carrito: todos los productos deben pertenecer a una sola sucursal y cada variante debe ser única.');
 basket.catalogCart=working.catalogCart;
 if(working.catalogChoices)basket.catalogChoices=working.catalogChoices;else delete basket.catalogChoices;
 return {...(answer.menuCards?{menuCards:answer.menuCards}:{}),text:answer.text.replace('Por ahora no hay restaurantes disponibles para recoger en el catálogo de prueba.','Por ahora no hay restaurantes en el catálogo de prueba.').replace('Elige un botón o dime','Dime')+'\nLa disponibilidad de entrega y el importe total se verifican al cotizar tu domicilio. No hay pedido ni pago.'};
}
