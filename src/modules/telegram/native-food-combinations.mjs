// P3.2: read-only combinations; reuse M6 economic candidates and M11/M1 pickup preview.
import {normalizeCustomerText} from './customer-intents.mjs';
import {readEconomicFoodOffers} from './native-economic-recommendations.mjs';
import {cleanOffer,cleanCatalogCart,cleanCustomBasket,linkedPickupCart,validateMappedQuote} from './catalog-cart.mjs';
import {quoteOrder} from '../orders/pricing.ts';
import {groupCombinationText} from './native-group-menu.mjs';
const counts={dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
export function nativeCombinationIntent(raw){
 if(typeof raw!=='string'||raw.length>180||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const m=normalizeCustomerText(raw).match(/^(?:recomiendame combinaciones|busca combinaciones|combinaciones|armame una combinacion) para (dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|[1-9][0-9]{0,2}) (?:personas|comensales)(?: (?:con|hasta) \$?([1-9][0-9]{0,3})(?: pesos| mxn)?)?$/);
 if(!m)return null;
 const quantity=counts[m[1]]??Number(m[1]);
 if(quantity<2||quantity>200)return {clarify:'Para combinar dos platillos, indica entre 2 y 200 comensales en mesa.'};
 return {query:'',quantity,budgetMinor:m[2]?Number(m[2])*100:null,p3Combination:true};
}
const same=(a,b)=>b&&['storeId','branchId','variantId','version','priceMinor','name','label','storeName','branchName','tracked'].every(k=>a[k]===b[k]);
const ref=o=>({storeId:o.storeId,branchId:o.branchId,variantId:o.variantId});
const sameVariant=(a,b)=>a.storeId===b.storeId&&a.branchId===b.branchId&&a.variantId===b.variantId;
const sameBranch=(a,b)=>a.storeId===b.storeId&&a.branchId===b.branchId;
const estimate=lines=>quoteOrder({fulfillment:'pickup',lines:lines.map(l=>({unitMinor:BigInt(l.priceMinor),quantity:l.quantity})),deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
export async function foodCombinationReply(intent,working,port,mode){
 // Existing ordinal choices must not accidentally select an unrelated old result.
 delete working.catalogChoices;
 if(intent.quantity>10)return {text:'Para Food puedo comparar combinaciones de 2 a 10 unidades. En mesa se admiten grupos mayores.'};
 if(typeof port?.preview!=='function'||typeof port?.modifierPreview?.describe!=='function')return {text:'Todavía no puedo verificar combinaciones en este catálogo. Puedes consultar platillos individuales.'};
 const cart=cleanCatalogCart(working.catalogCart??[]),custom=cleanCustomBasket(working.catalogCustomBasket??[]);
 if(!cart||!custom)return {text:'No pude verificar tu carrito actual. Revísalo antes de consultar combinaciones.'};
 const all=[...cart,...custom];
 const existing=o=>all.filter(l=>sameVariant(l,o)).reduce((n,l)=>n+l.quantity,0);
 const capacity=o=>o.tracked&&!custom.some(l=>sameVariant(l,o))?Math.max(0,Math.min(10,o.stock)-existing(o)):0;
 async function verify(expected,quantity){
  try{
   const o=cleanOffer(await port.read(ref(expected)));
   if(!same(expected,o)||capacity(o)<quantity)return false;
   const m=await port.modifierPreview.describe(ref(o));
   return m?.previewOnly===true&&m.commercialReady===false&&m.stockReserved===false&&m.cartChanged===false&&m.paymentConfirmed===false&&m.version===o.version&&m.baseUnitMinor===o.priceMinor&&Array.isArray(m.groups)&&m.groups.length===0;
  }catch{return false;}
 }
 let offers;
 try{offers=await readEconomicFoodOffers(port,working,{quantity:1,budgetMinor:null});}
 catch{return {text:'No pude verificar el catálogo para comparar combinaciones. No inventaré precios.'};}
 const candidates=[];
 for(let i=0;i<offers.length;i++)for(let j=i+1;j<offers.length;j++){
  const a=offers[i],b=offers[j];
  if(!sameBranch(a,b)||all.length+[a,b].filter(o=>!existing(o)).length>8)continue;
  const lo=Math.max(1,intent.quantity-capacity(b)),hi=Math.min(intent.quantity-1,capacity(a));
  if(lo>hi)continue;
  const cheaper=BigInt(a.priceMinor)<=BigInt(b.priceMinor)?hi:lo;
  for(const count of new Set([Math.max(lo,Math.min(hi,Math.floor(intent.quantity/2))),cheaper])){
   const lines=[{...a,quantity:count},{...b,quantity:intent.quantity-count}],q=estimate(lines);
   if(intent.budgetMinor===null||q.totalMinor<=BigInt(intent.budgetMinor))candidates.push({lines,q});
  }
 }
 candidates.sort((a,b)=>a.q.totalMinor<b.q.totalMinor?-1:a.q.totalMinor>b.q.totalMinor?1:Math.abs(a.lines[0].quantity-a.lines[1].quantity)-Math.abs(b.lines[0].quantity-b.lines[1].quantity));
 const results=[];
 for(const {lines,q} of candidates.slice(0,6)){
  if(!(await verify(lines[0],lines[0].quantity))||!(await verify(lines[1],lines[1].quantity)))continue;
  try{validateMappedQuote(await port.preview(linkedPickupCart(lines)),lines,q);}catch{continue;}
  if(!(await verify(lines[0],lines[0].quantity))||!(await verify(lines[1],lines[1].quantity)))continue;
  results.push({lines:lines.map(l=>({name:l.name+' — '+l.label+' · '+l.storeName+' / '+l.branchName,quantity:l.quantity})),itemsMinor:q.itemsMinor,serviceFeeMinor:q.serviceFeeMinor,totalMinor:q.totalMinor});
  if(results.length===2)break;
 }
 if(!results.length)return {text:'No encontré una combinación verificable de dos platillos de la misma sucursal en las categorías consultadas. Prueba otro presupuesto o busca platillos individuales.'};
 return {text:'Comparé combinaciones de tacos, hamburguesas, pizzas y quesadillas disponibles para recogida.'+groupCombinationText(results,intent.quantity).replace(/Opción (\d+):/g,'Combinación $1:')+'\nEstimaciones independientes de otros productos del carrito'+(mode==='delivery'?'; sin envío ni propina. Para domicilio falta verificar cobertura y cotizar el total.':'.')+' Para elegir, busca cada platillo y agrégalo explícitamente. No se puede comprar la combinación por su número.'};
}
