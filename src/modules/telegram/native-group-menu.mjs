// Bounded suggestions, not meal plans or cart mutations. One sale unit per
// requested person; product portions/nutritional sufficiency are not inferred.
import {quoteOrder} from '../orders/pricing.ts';
import {cleanOffer} from './catalog-cart.mjs';
const same=(a,b)=>b&&['storeId','branchId','variantId','version','priceMinor','name','label','tracked'].every(k=>a[k]===b[k]);
const estimate=lines=>quoteOrder({fulfillment:'dine_in',lines:lines.map(({offer,quantity})=>({unitMinor:BigInt(offer.priceMinor),quantity})),deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
const available=o=>o.tracked?Math.min(100,o.stock):0;
const money=n=>{n=BigInt(n);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
export async function suggestGroupCombinations(rawOffers,port,people,budgetMinor){
 if(!Number.isSafeInteger(people)||people<2||people>200||typeof port.quoteCombination!=='function'||typeof port.describeModifiers!=='function')return [];
 if(budgetMinor!==null&&(!Number.isSafeInteger(budgetMinor)||budgetMinor<100||budgetMinor>1000000))return [];
 const offers=[];
 for(const raw of rawOffers.slice(0,6)){
  const o=cleanOffer(raw);
  if(!o||o.storeId!==port.visit.storeId||o.branchId!==port.visit.branchId||offers.some(x=>x.variantId===o.variantId))continue;
  const current=cleanOffer(await port.read(o));
  if(!same(o,current)||available(current)<1)continue;
  const m=await port.describeModifiers(current).catch(()=>null);
  if(!m||m.version!==current.version||m.baseUnitMinor!==current.priceMinor||!Array.isArray(m.groups)||m.groups.length)continue;
  offers.push(current);
 }
 const candidates=[];
 for(let i=0;i<offers.length;i++)for(let j=i+1;j<offers.length;j++){
  const a=offers[i],b=offers[j];
  const lo=Math.max(1,people-available(b)),hi=Math.min(people-1,available(a));
  if(lo>hi)continue;
  // Prefer a balanced split, then a cheaper feasible split.
  const cheaper=BigInt(a.priceMinor)<=BigInt(b.priceMinor)?hi:lo;
  for(const count of new Set([Math.max(lo,Math.min(hi,Math.floor(people/2))),cheaper])){
   const lines=[{offer:a,quantity:count},{offer:b,quantity:people-count}];
   const q=estimate(lines);
   if(budgetMinor!==null&&q.totalMinor>BigInt(budgetMinor))continue;
   candidates.push({lines,q});
  }
 }
 candidates.sort((a,b)=>a.q.totalMinor<b.q.totalMinor?-1:a.q.totalMinor>b.q.totalMinor?1:Math.abs(a.lines[0].quantity-a.lines[1].quantity)-Math.abs(b.lines[0].quantity-b.lines[1].quantity));
 const results=[];
 for(const candidate of candidates.slice(0,4)){
  const lines=candidate.lines.map(({offer,quantity})=>({variantId:offer.variantId,quantity,expectedVariantVersion:offer.version}));
  const quote=await port.quoteCombination(lines).catch(()=>null);
  if(!quote||quote.stockReserved!==false||quote.paymentAuthorized!==false||quote.itemsMinor!==String(candidate.q.itemsMinor)||quote.serviceFeeMinor!==String(candidate.q.serviceFeeMinor)||quote.totalMinor!==String(candidate.q.totalMinor)||!Array.isArray(quote.lines)||quote.lines.length!==lines.length)continue;
  if(!candidate.lines.every(({offer,quantity})=>quote.lines.some(q=>q.variantId===offer.variantId&&q.quantity===quantity&&q.expectedVariantVersion===offer.version&&q.unitMinor===offer.priceMinor)))continue;
  let unchanged=true;
  for(const {offer,quantity} of candidate.lines){
   const current=cleanOffer(await port.read(offer));
   if(!same(offer,current)||available(current)<quantity){unchanged=false;break;}
   const m=await port.describeModifiers(current).catch(()=>null);
   if(!m||m.version!==offer.version||m.baseUnitMinor!==offer.priceMinor||!Array.isArray(m.groups)||m.groups.length){unchanged=false;break;}
  }
  if(!unchanged)continue;
  results.push({lines:candidate.lines.map(({offer,quantity})=>({name:offer.name+' — '+offer.label,quantity})),itemsMinor:quote.itemsMinor,serviceFeeMinor:quote.serviceFeeMinor,totalMinor:quote.totalMinor});
  if(results.length===2)break;
 }
 await port.assertVisit();
 return results;
}
export function groupCombinationText(results,people){
 if(!results.length)return '';
 return '\n\nCombinaciones para '+people+' unidades (una por comensal; verifica el tamaño de las porciones):\n'+results.map((r,i)=>'Opción '+(i+1)+': '+r.lines.map(l=>l.quantity+' × '+l.name).join(' + ')+'\nProductos '+money(r.itemsMinor)+' · Servicio '+money(r.serviceFeeMinor)+' · Total '+money(r.totalMinor)+' MXN').join('\n\n')+'\nNo se agregaron productos ni se reservaron existencias. Precios sujetos a nueva validación.';
}
