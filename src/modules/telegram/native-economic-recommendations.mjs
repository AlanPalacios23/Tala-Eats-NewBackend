// P3.1: explicit budget comparison over bounded catalog categories, not a global cheapest claim.
import {normalizeCustomerText} from './customer-intents.mjs';
import {cleanOffer,cleanCatalogCart,cleanCustomBasket} from './catalog-cart.mjs';
import {quoteOrder} from '../orders/pricing.ts';
const categories=['tacos','hamburguesa','pizza','quesadilla'];
const counts={un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
const pattern=/^(?:compara opciones economicas|busca opciones economicas de varios platillos|compara platillos economicos)(?: para (un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|[1-9][0-9]{0,2}) (?:personas|comensales))?(?: (?:con|hasta) \$?([1-9][0-9]{0,3})(?: pesos| mxn)?)?$/;
export function nativeEconomicIntent(raw){
 if(typeof raw!=='string'||raw.length>180||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const m=normalizeCustomerText(raw).match(pattern);if(!m)return null;
 const quantity=m[1]?(counts[m[1]]??Number(m[1])):1;
 if(quantity>200)return {clarify:'Puedo consultar hasta 200 comensales en mesa. ¿Qué cantidad quieres revisar?'};
 return {query:'',quantity,budgetMinor:m[2]?Number(m[2])*100:null,p3Economic:true};
}
const same=(a,b)=>b&&['storeId','branchId','variantId','version','priceMinor','name','label','storeName','branchName','tracked'].every(k=>a[k]===b[k]);
const id=o=>o.storeId+'|'+o.branchId+'|'+o.variantId;
const compare=(a,b)=>BigInt(a.priceMinor)<BigInt(b.priceMinor)?-1:BigInt(a.priceMinor)>BigInt(b.priceMinor)?1:0;
// Fail closed on a failed category or missing canonical read. Inspect a bounded set,
// respect the existing one-branch cart and count already-requested quantities.
export async function readEconomicFoodOffers(port,working,intent){
 if(typeof port?.search!=='function'||typeof port?.read!=='function')throw Error('ECONOMIC_CATALOG_UNAVAILABLE');
 const cart=cleanCatalogCart(working.catalogCart??[]),custom=cleanCustomBasket(working.catalogCustomBasket??[]);
 if(!cart||!custom)throw Error('ECONOMIC_CART_INVALID');
 const lines=[...cart,...custom],branch=lines[0];
 if(branch&&lines.some(l=>l.storeId!==branch.storeId||l.branchId!==branch.branchId))throw Error('ECONOMIC_CART_INVALID');
 const eligible=o=>{
  if(!o||branch&&(o.storeId!==branch.storeId||o.branchId!==branch.branchId))return false;
  const existing=lines.filter(l=>id(l)===id(o)).reduce((n,l)=>n+l.quantity,0);
  if(custom.some(l=>id(l)===id(o)))return false;
  if(existing+intent.quantity>10||o.tracked&&o.stock<existing+intent.quantity||!existing&&lines.length>=8)return false;
  const total=quoteOrder({lines:[{unitMinor:BigInt(o.priceMinor),quantity:intent.quantity}],fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n}).totalMinor;
  return intent.budgetMinor===null||total<=BigInt(intent.budgetMinor);
 };
 const candidates=new Map();
 for(const category of categories){
  const rows=await port.search(category);
  if(!Array.isArray(rows))throw Error('ECONOMIC_CATALOG_INVALID');
  for(const o of rows.slice(0,32).map(cleanOffer).filter(eligible).sort(compare).slice(0,4)){
   const prior=candidates.get(id(o));if(prior&&!same(prior,o))throw Error('ECONOMIC_CATALOG_CHANGED');
   candidates.set(id(o),o);
  }
 }
 const fresh=[];
 for(const expected of [...candidates.values()].sort(compare)){
  const o=cleanOffer(await port.read({storeId:expected.storeId,branchId:expected.branchId,variantId:expected.variantId}));
  if(same(expected,o)&&eligible(o))fresh.push(o);
 }
 return fresh.sort(compare).slice(0,6);
}
