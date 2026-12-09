// Deterministic recommendations from M6, never generated prices or availability.
import {cleanOffer,cleanCatalogCart,rememberCatalogOffers,catalogChoiceKey} from './catalog-cart.mjs';
import {quoteOrder} from '../orders/pricing.ts';
const foods=['tacos al pastor','tacos','hamburguesas','hamburguesa','quesadillas','quesadilla','pizza','birria','pozole','enchiladas','tortas','sushi','pollo','burritos','tamales','ensaladas'];
const foodSet=new Set(foods);
const norm=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
export function cleanRecommendationPreference(v){
 if(!v||typeof v!=='object'||Array.isArray(v))return null;
 const out={};
 if(foodSet.has(v.food))out.food=v.food;
 if(Number.isSafeInteger(v.budgetMinor)&&v.budgetMinor>=100&&v.budgetMinor<=1000000)out.budgetMinor=v.budgetMinor;
 return Object.keys(out).length?out:null;
}
export function rememberSearchPreference(session,query){
 const current=cleanRecommendationPreference(session.recommendation)??{};
 if(foodSet.has(query))session.recommendation={...current,food:query};
}
const money=n=>'$'+n/100n+'.'+String(n%100n).padStart(2,'0');
export async function recommendationReply(raw,session,port){
 if(typeof raw!=='string'||raw.length>240||session.journey||['merchant','driver'].includes(session.role))return null;
 const t=norm(raw).replace(/^[¿¡]+|[?!.]+$/g,'');
 if(/^(?:borra|olvida|reinicia)(?: mis| las)? preferencias$/.test(t)){
  delete session.recommendation;delete session.food;delete session.catalogChoices;
  return {text:'Listo, borré las preferencias de esta sesión de prueba. No modifiqué tu carrito.'};
 }
 if(/^(?:sin presupuesto|quita el presupuesto|ya no tengo limite)$/.test(t)){
  const p=cleanRecommendationPreference(session.recommendation)??{};delete p.budgetMinor;session.recommendation=p;delete session.catalogChoices;
  return {text:'Entendido, dejamos de filtrar por presupuesto. ¿Qué se te antoja?'};
 }
 if(!port||typeof port.search!=='function'||/\b(?:pagar|comprar|confirmar|cancelar|pedido|tarjeta|alergia|direccion|domicilio|sin)\b/.test(t))return null;
 const budget=t.match(/\b(?:tengo|presupuesto(?: de)?|hasta|maximo|no mas de|menos de) ?\$?(\d{1,4})(?:\s*(?:pesos|mxn))?(?=$|[ ,])/);
 const follow=/^(?:algo (?:mas )?(?:barato|economico)|opciones (?:economicas|baratas)|que me recomiendas con ese presupuesto|recomiendame lo mas barato)$/.test(t);
 const queryOnly=/^(?:quiero|busca|se me antojan?|recomiendame) (?:unos? |unas? )?(.+)$/.exec(t)?.[1];
 const exactFood=queryOnly&&foodSet.has(queryOnly)?queryOnly:null;
 const prior=cleanRecommendationPreference(session.recommendation)??{};
 if(!budget&&!follow&&!(exactFood&&prior.budgetMinor))return null;
 const candidate=foods.find(x=>new RegExp('\\b'+x+'\\b').test(t));
 const food=candidate??exactFood??prior.food;
 const limit=budget?Number(budget[1])*100:prior.budgetMinor;
 if(budget&&(!Number.isSafeInteger(limit)||limit<100||limit>1000000))return {text:'Indícame un presupuesto de prueba entre $1 y $10,000 MXN.'};
 session.recommendation={...(food?{food}:{}),...(limit?{budgetMinor:limit}:{})};
 session.role='customer';session.welcomed=true;delete session.catalogChoices;
 if(!food)return {text:'¡Va!'+(limit?' Tomo en cuenta tu presupuesto de '+money(BigInt(limit))+' MXN.':'')+' ¿Qué se te antoja: tacos, hamburguesas o algo diferente?'};
 try{
  const rows=await port.search(food);if(!Array.isArray(rows))throw Error('INVALID_CATALOG');
  const cart=cleanCatalogCart(session.catalogCart??[])??[];
  const options=rows.map(cleanOffer).filter(o=>{if(!o||cart.length&&(cart[0].storeId!==o.storeId||cart[0].branchId!==o.branchId))return false;const existing=cart.find(l=>l.variantId===o.variantId&&l.branchId===o.branchId)?.quantity??0;return existing<10&&(!o.tracked||o.stock>existing)&&(existing>0||cart.length<8);}).map(o=>{
   const q=quoteOrder({lines:[{unitMinor:BigInt(o.priceMinor),quantity:1}],fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
   return {o,total:q.totalMinor};
  }).filter(x=>!limit||x.total<=BigInt(limit)).sort((a,b)=>a.total<b.total?-1:a.total>b.total?1:0).slice(0,8);
  const offers=rememberCatalogOffers(session,options.map(x=>x.o));
  if(!offers.length)return {text:'No encontré opciones disponibles'+(limit?' dentro de '+money(BigInt(limit))+' MXN':'')+' en la búsqueda de prueba. ¿Quieres cambiar de platillo o presupuesto?'};
  const lines=offers.map((o,i)=>(i+1)+'. '+o.name+' · '+o.storeName+' · '+money(options.find(x=>x.o.variantId===o.variantId&&x.o.branchId===o.branchId).total));
  return {text:'Estas opciones de prueba encajan'+(limit?' en tu presupuesto de '+money(BigInt(limit))+' MXN':' y están ordenadas por precio')+':\n'+lines.join('\n')+'\nImportes estimados para una unidad, recogida y servicio incluido; sin envío. Revalidaremos el carrito antes de confirmar. ¿Cuál prefieres?',reply_markup:{inline_keyboard:offers.map((o,i)=>[{text:'Elegir '+(i+1)+' · '+o.name.slice(0,28),callback_data:'catalog:pick:'+(i+1)+':'+catalogChoiceKey(session.catalogChoices)}])}};
 }catch{return {text:'No pude consultar opciones disponibles. No voy a inventar precios; podemos volver a intentar.'};}
}
