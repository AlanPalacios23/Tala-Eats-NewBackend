// Presentation-only: enrich the exact bounded catalog choices using M6's existing reader.
// Photos never enter persisted session, price fingerprints or cart mutations.
import {productCard} from './native-product-card.mjs';
import {cleanOffer,cleanCatalogChoices,catalogChoiceKey} from './catalog-cart.mjs';
export async function visualFoodChoices(answer,session,port,now=Date.now()){
 if(!answer||typeof port?.present!=='function')return answer;
 const choices=cleanCatalogChoices(session.catalogChoices);
 if(!choices||choices.expires<=now||!choices.offers.length)return answer;
 const key=catalogChoiceKey(choices),buttons=answer.reply_markup?.inline_keyboard?.flat();
 // Only a fresh, exact selection response may produce cards; never decorate a payment or cart receipt.
 if(!Array.isArray(buttons)||buttons.length!==choices.offers.length)return answer;
 const quantities=buttons.map((b,i)=>{
  const m=/^catalog:pick:([1-8]):([a-f0-9]{12})(?::([1-9]|10))?$/.exec(b?.callback_data??'');
  return m&&Number(m[1])===i+1&&m[2]===key?Number(m[3]??1):null;
 });
 if(quantities.some(q=>q===null)||new Set(quantities).size!==1)return answer;
 const quantity=quantities[0],visible=[],menuCards=[];
 for(const offer of choices.offers.slice(0,6)){
  let details;
  try{details=await port.present(offer);}catch{continue;}
  // Null means the adapter could not revalidate the offer. Do not display stale price.
  if(!details||typeof details!=='object'||Array.isArray(details))continue;
  if(typeof port.read==='function'){
   try{
    const fresh=cleanOffer(await port.read({storeId:offer.storeId,branchId:offer.branchId,variantId:offer.variantId}));
    if(!fresh||!['storeId','branchId','variantId','version','priceMinor','name','label','storeName','branchName','tracked'].every(k=>fresh[k]===offer[k])||fresh.tracked&&fresh.stock<quantity)continue;
   }catch{continue;}
  }
  if(offer.tracked&&offer.stock<quantity)continue;
  visible.push(offer);
  menuCards.push(productCard({offer,details,index:visible.length,quantity}));
 }
 if(choices.expires<=Date.now()||!visible.length){
  delete session.catalogChoices;
  return {text:'No pude verificar las opciones vigentes. Busca el platillo nuevamente; no agregué productos.'};
 }
 session.catalogChoices={offers:visible,expires:choices.expires};
 return {text:'¡Mira estas opciones del catálogo! '+(quantity>1?'Busqué '+quantity+' unidades. ':'')+'Dime «agrega '+quantity+' opción 1» (o el número que prefieras). Los precios se verifican nuevamente al elegir. No agregué productos.',menuCards};
}
