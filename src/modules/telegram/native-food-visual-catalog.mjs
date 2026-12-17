// Presentation-only: enrich the exact bounded catalog choices using M6's existing reader.
// Photos never enter persisted session, price fingerprints or cart mutations.
import {cleanCatalogChoices,catalogChoiceKey} from './catalog-cart.mjs';
const clean=(v,max=120)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max):'';
const money=n=>'$'+(BigInt(n)/100n)+'.'+String(BigInt(n)%100n).padStart(2,'0');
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
  if(offer.tracked&&offer.stock<quantity)continue;
  visible.push(offer);
  const caption=[visible.length+'. '+offer.name+' — '+offer.label,offer.storeName+' · '+offer.branchName,money(offer.priceMinor)+' MXN por unidad',quantity>1?quantity+' unidades: '+money(BigInt(offer.priceMinor)*BigInt(quantity))+' MXN (productos)':null,clean(details.category,60),clean(details.description,240)].filter(Boolean).join('\n');
  menuCards.push({caption,photo:typeof details.photo==='string'&&details.photo.length<=175000?details.photo:null});
 }
 if(choices.expires<=Date.now()||!visible.length){
  delete session.catalogChoices;
  return {text:'No pude verificar las opciones vigentes. Busca el platillo nuevamente; no agregué productos.'};
 }
 session.catalogChoices={offers:visible,expires:choices.expires};
 return {text:'¡Mira estas opciones del catálogo! '+(quantity>1?'Busqué '+quantity+' unidades. ':'')+'Dime «quiero '+quantity+' de la opción 1» (o el número que prefieras). Los precios se verifican nuevamente al elegir. No agregué productos.',menuCards};
}
