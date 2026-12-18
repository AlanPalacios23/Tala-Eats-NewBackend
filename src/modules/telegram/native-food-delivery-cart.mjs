// Native delivery draft: reuse catalog mutations, not pickup quote/confirmation.
import {normalizeCustomerText,foodOrderIntent} from './customer-intents.mjs';
import {catalogReply} from './catalog-reader.mjs';
import {visualFoodChoices} from './native-food-visual-catalog.mjs';
import {catalogCartReply,cleanCatalogCart,cleanCustomBasket,catalogChoiceKey,cleanCatalogChoices} from './catalog-cart.mjs';
import {cleanFoodCombinedLines,nativeFoodModifierReply} from './native-food-modifiers.mjs';
const say=text=>({text});
const counts={un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
const format=n=>'$'+n/100n+'.'+String(n%100n).padStart(2,'0');
export function cleanDeliveryCartFocus(v,basket,now=Date.now()){
 const plain=cleanCatalogCart(basket?.catalogCart??[]),custom=cleanCustomBasket(basket?.catalogCustomBasket??[]);
 if(!v||plain?.length!==1||custom?.length!==0||v.variantId!==plain[0].variantId||v.choiceKey!==catalogChoiceKey(basket.catalogChoices)||!Number.isSafeInteger(v.expires)||v.expires<=now||v.expires>now+300000)return null;
 return {variantId:v.variantId,choiceKey:v.choiceKey,expires:v.expires};
}
function focusCart(basket){
 if(basket.catalogCart?.length===1&&!basket.catalogCustomBasket?.length)basket.deliveryCartFocus={variantId:basket.catalogCart[0].variantId,choiceKey:catalogChoiceKey(basket.catalogChoices),expires:Date.now()+300000};
 else delete basket.deliveryCartFocus;
}
export async function nativeDeliveryCartReply(raw,basket,port){
 const t=normalizeCustomerText(raw);
 if(/^(?:catalog:|native:|demo:|role:|onboard:)/.test(t)||/^(?:pagar|quiero pagar|finalizar pedido|confirmar pedido|confirmo|si,? confirmo|confirmar envio)$/.test(t))return null;
 const plain=cleanCatalogCart(basket.catalogCart??[]),custom=cleanCustomBasket(basket.catalogCustomBasket??[]);
 if(!plain||!custom||!cleanFoodCombinedLines(plain,custom))throw Error('TELEGRAM_NATIVE_DELIVERY_CART_INVALID');
 if(/^(?:revisa|revisar|ver) (?:el |mi )?pedido anterior$/.test(t))return say('¿Te refieres a lo que acabas de agregar o a un pedido que ya hiciste? Escribe «Mi carrito» para ver tu selección actual o «Mi pedido» para consultar un pedido realizado.');
 if(/^(?:mi carrito|carrito|ver (?:mi |el )?carrito|cuanto llevo|cuanto es|cuanto seria|cuanto sale|cual es el total|revis(?:a|ar) (?:mi |el )?(?:carrito|pedido))$/.test(t)){
  focusCart(basket);
  return say(plain.length||custom.length?'Tu carrito para domicilio:\n'+plain.map((l,i)=>(i+1)+'. '+l.quantity+' × '+l.name).concat(custom.map((l,i)=>'Personalización '+(i+1)+': '+l.quantity+' × '+l.name)).join('\n')+(!custom.length?'\nSubtotal de productos (por verificar): '+format(plain.reduce((sum,l)=>sum+BigInt(l.priceMinor)*BigInt(l.quantity),0n))+' MXN.':'')+'\n¿Listo? Dime «Continuar pedido» o «Mis domicilios» para calcular el envío.':'Tu carrito está vacío. Busca un platillo y agrega lo que prefieras.');
 }
 if(/^(?:vaciar (?:mi |el )?carrito|quita todo)$/.test(t)){
  basket.catalogCart=[];delete basket.catalogCustomBasket;delete basket.catalogChoices;delete basket.deliveryReview;delete basket.deliveryPlaces;delete basket.deliveryCartFocus;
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
 // A quantity-only add refers to the single plain item already in the cart, never a search result.
 const extra=t.match(/^(?:agrega(?:me)?|anade(?:me)?|suma|ponme|dame|me das|me puedes dar) (un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|\d{1,3}) (?:orden(?:es)?|unidades?|porciones?|piezas?)(?: mas)?$/);
 const total=t.match(/^(?:dejame|deja|solo quiero|quiero) (un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|\d{1,3}) (?:orden(?:es)?|unidades?|porciones?|piezas?)(?: en total)?$/);
 if(extra||total){
  if(plain.length!==1||custom.length)return say(plain.length+custom.length?'¿De cuál producto? Dime el nombre o revisa «Mi carrito». No cambié las cantidades.':'Aún no tienes productos en tu carrito. ¿Qué platillo quieres pedir?');
  const visible=cleanCatalogChoices(basket.catalogChoices);
  if(visible&&visible.expires>Date.now()&&!cleanDeliveryCartFocus(basket.deliveryCartFocus,basket))return say('¿Te refieres a '+plain[0].name+' que ya tienes en el carrito, o a una de las opciones de la búsqueda? Dime el platillo o revisa «Mi carrito».');
  const n=counts[(extra??total)[1]]??Number((extra??total)[1]);
  // Require explicit total semantics for plain 'quiero N'; no silent increment or overwrite.
  if(total&&t.startsWith('quiero ')&&!t.endsWith(' en total'))return say('¿Quieres '+n+' órdenes en total o '+n+' más? Dime «Deja '+n+' órdenes» o «Agrega '+n+' órdenes».');
  const target=extra?plain[0].quantity+n:n;
  if(!Number.isSafeInteger(n)||n<1||target>10)return say('Puedes tener de 1 a 10 órdenes de este producto. Ahora tienes '+plain[0].quantity+'.');
  raw='deja '+target+' unidades';
 }
 const mutation=Boolean(extra||total)||Boolean(foodOrderIntent(raw))||/^(?:quiero|agrega|agregame|ponme|dame|me llevo|elijo) (?:(?:un|una|uno|dos|tres|cuatro|cinco|[1-9]|10) (?:del |de la |de el |de )?)?(?:(?:el |la )?(?:primero|primera|segundo|segunda|tercero|tercera|cuarto|cuarta|quinto|quinta)|(?:opcion |numero )[1-8])$/.test(t)||/^(?:quita|elimina|retira) (?:la |el )?(?:opcion |producto )[1-8](?: del carrito)?$/.test(t)||/^(?:deja|dejame|cambia|ajusta) (?:la |el )?(?:opcion |producto )[1-8] (?:a|en) (?:un|una|uno|dos|tres|cuatro|cinco|[1-9]|10)(?: unidades)?$/.test(t)||/^(?:dejame|deja|cambia a|solo quiero) (?:un|una|uno|dos|tres|cuatro|cinco|[1-9]|10)(?: unidades)?$/.test(t);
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
 delete basket.deliveryReview;delete basket.deliveryPlaces;
 if(!cleanFoodCombinedLines(working.catalogCart,custom))return say('No modifiqué el carrito: todos los productos deben pertenecer a una sola sucursal y cada variante debe ser única.');
 basket.catalogCart=working.catalogCart;
 if(working.catalogChoices)basket.catalogChoices=working.catalogChoices;else delete basket.catalogChoices;
 if(mutation&&JSON.stringify(plain)!==JSON.stringify(working.catalogCart))focusCart(basket);
 else if(!mutation)delete basket.deliveryCartFocus;
 return {...(answer.menuCards?{menuCards:answer.menuCards}:{}),text:answer.text.replace('Por ahora no hay restaurantes disponibles para recoger en el catálogo de prueba.','Por ahora no hay restaurantes en el catálogo de prueba.').replace('Elige un botón o dime','Dime')+(mutation&&JSON.stringify(plain)!==JSON.stringify(working.catalogCart)?'\nCuando termines, dime «Continuar pedido».':'\nEl envío se calcula al elegir tu domicilio. Aún no hay pedido ni pago.')};
}
