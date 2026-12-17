// P1 native Food discovery, reusing M6 and existing visual choices. No cart writes.
import {nativeCombinationIntent,foodCombinationReply} from './native-food-combinations.mjs';
import {nativeEconomicIntent,readEconomicFoodOffers} from './native-economic-recommendations.mjs';
import {resolveNativeContext,nativeInitialFoodContextIntent,makeNativeDiscoveryContext} from './native-discovery-context.mjs';
import {nativeDiscoveryIntent,nativeDiscoveryHint} from './native-discovery-intent.mjs';
import {cleanOffer,cleanCatalogCart,cleanCatalogChoices,rememberCatalogOffers,catalogChoiceKey} from './catalog-cart.mjs';
import {quoteOrder} from '../orders/pricing.ts';
import {visualFoodChoices} from './native-food-visual-catalog.mjs';
const money=n=>'$'+BigInt(n)/100n+'.'+String(BigInt(n)%100n).padStart(2,'0');
// Use the existing scoped catalog choices only, and freshly revalidate every quoted offer.
async function quoteVisible(intent,working,port,mode){
 const choices=cleanCatalogChoices(working.catalogChoices),qty=intent.quantity??1;
 if(qty>10)return {text:'Para Food puedo consultar hasta 10 unidades por producto. ¿Qué cantidad quieres revisar?'};
 if(!choices||choices.expires<=Date.now()||typeof port.read!=='function')return {text:'Las opciones anteriores ya no están vigentes. Busquemos de nuevo para consultar precios actuales.'};
 const selected=intent.followup==='price'||intent.followup==='details'?[choices.offers[intent.index-1]]:choices.offers;
 const valid=[];
 for(const expected of selected){
  if(!expected)continue;
  let fresh;
  try{fresh=cleanOffer(await port.read({storeId:expected.storeId,branchId:expected.branchId,variantId:expected.variantId}));}catch{continue;}
  if(!fresh||!['storeId','branchId','variantId','version','priceMinor','name','label','storeName','branchName'].every(k=>fresh[k]===expected[k])||fresh.tracked&&fresh.stock<qty)continue;
  valid.push(fresh);
 }
 if(choices.expires<=Date.now()||!valid.length)return {text:'Cambió el precio o la disponibilidad, o no pude verificar esa opción. Busquemos de nuevo.'};
 // Do not describe an unverified comparison as the cheapest.
 if(intent.followup==='cheapest'&&valid.length!==selected.length)return {text:'No pude verificar todas las opciones anteriores. Actualicemos la búsqueda antes de comparar precios.'};
 if(intent.followup==='details'){
  const o=valid[0];
  let p;try{p=typeof port.present==='function'?await port.present(o):null;}catch{}
  if(choices.expires<=Date.now()||!p)return {text:'No pude verificar la ficha actual. Busquemos de nuevo para consultar sus detalles.'};
  const description=typeof p.description==='string'?p.description.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,240):'';
  return {text:o.name+' — '+o.label+' de '+o.storeName+'. '+(description?'Descripción del restaurante: '+description+'. ':'No tengo una descripción verificada. ')+'No puedo garantizar ingredientes ni ausencia de alérgenos; consulta al restaurante. No agregué nada.'};
 }
 valid.sort((a,b)=>Number(a.priceMinor)-Number(b.priceMinor));
 const o=valid[0],total=quoteOrder({lines:[{unitMinor:BigInt(o.priceMinor),quantity:qty}],fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n}).totalMinor;
 return {text:(intent.followup==='cheapest'?'La opción de menor precio entre las fichas vigentes es ':'Para esa cantidad: ')+o.name+' — '+o.label+' de '+o.storeName+'. '+qty+' unidad(es): '+money(total)+' MXN con servicio incluido'+(mode==='delivery'?', sin envío ni propina; el total a domicilio se verifica al cotizar.':'.')+' No incluye otros productos del carrito. No agregué nada.'};
}

export async function nativeFoodDiscoveryReply(raw,working,port,mode,assistant,remember=true){
 if(!remember)delete working.discoveryContext;
 const combination=nativeCombinationIntent(raw);
 if(combination){if(combination.clarify)return {text:combination.clarify};delete working.discoveryContext;return foodCombinationReply(combination,working,port,mode);}
 const intent=nativeEconomicIntent(raw)??resolveNativeContext(raw,working.discoveryContext,mode)??nativeDiscoveryIntent(raw)??nativeInitialFoodContextIntent(raw);if(!intent)return null;
 if(intent.clarify)return {text:intent.clarify};
 if(intent.resetSearch){delete working.discoveryContext;delete working.catalogChoices;return {text:'Sin problema. Dejamos atrás esas opciones; tu carrito y pedidos no cambiaron. ¿Qué se te antoja ahora?'};}
 if(intent.followup)return quoteVisible(intent,working,port,mode);
 if(typeof port.search!=='function')return {text:'El catálogo no está disponible. Podemos intentarlo de nuevo.'};
 if(intent.quantity>10)return {text:'Para Food puedo consultar hasta 10 unidades por producto. ¿Buscamos una cantidad menor?'};
 const query=intent.query||(intent.assist?await nativeDiscoveryHint(assistant,intent.profile):null);
 // Remember the effective allowlisted category, not merely the empty recommendation intent.
 const context=makeNativeDiscoveryContext({...intent,query:query??''},mode);
 if(context&&remember)working.discoveryContext=context;else delete working.discoveryContext;
 if(!query&&!intent.p3Economic){delete working.catalogChoices;return {text:(intent.profile==='breakfast'?'¡Busquemos un desayuno! ':intent.profile==='dinner'?'¡Busquemos algo para cenar! ':intent.profile==='economical'?'Busquemos opciones de buen precio. ':'¡Vamos a encontrar algo rico! ')+(intent.budgetMinor!==null?'Buscas '+intent.quantity+' unidad(es) con un presupuesto de '+money(intent.budgetMinor)+' MXN. ':'')+'¿Se te antojan tacos, hamburguesas, pizza o algo diferente?'};}
 const cart=cleanCatalogCart(working.catalogCart??[])??[];
 delete working.catalogChoices;
 let rows;
 try{rows=intent.p3Economic?await readEconomicFoodOffers(port,working,intent):await port.search(query);if(!Array.isArray(rows))throw Error('CATALOG_INVALID');}
 catch{return {text:'No pude consultar el catálogo en este momento. No voy a inventar precios.'};}
 const valid=rows.map(cleanOffer).filter(o=>o&&(!cart.length||o.storeId===cart[0].storeId&&o.branchId===cart[0].branchId)&&(!o.tracked||o.stock>=intent.quantity));
 const ranked=valid.map(o=>({o,total:quoteOrder({lines:[{unitMinor:BigInt(o.priceMinor),quantity:intent.quantity}],fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n}).totalMinor})).filter(x=>intent.budgetMinor===null||x.total<=BigInt(intent.budgetMinor)).sort((a,b)=>a.total<b.total?-1:a.total>b.total?1:0);
 const offers=rememberCatalogOffers(working,ranked.map(x=>x.o));
 if(!offers.length)return {text:'No encontré opciones vigentes para esa búsqueda y cantidad'+(intent.budgetMinor!==null?' dentro del presupuesto':'')+'. ¿Probamos otra cosa?'};
 const key=catalogChoiceKey(working.catalogChoices);
 const answer={text:offers.map((o,i)=>(i+1)+'. '+o.name+' · '+money(o.priceMinor)+' MXN por unidad').join('\n'),reply_markup:{inline_keyboard:offers.map((o,i)=>[{text:'Elegir '+(i+1),callback_data:'catalog:pick:'+(i+1)+':'+key+':'+intent.quantity}])}};
 const visual=await visualFoodChoices(answer,working,port);
 return {...visual,text:(intent.p3Economic?'Comparé opciones de tacos, hamburguesas, pizza y quesadillas del catálogo consultado; no es una búsqueda de todo el mercado.\n':'')+visual.text+(visual===answer?'\nDime «agrega '+intent.quantity+' opción 1» o el número que prefieras.':'')+'\n'+(intent.budgetMinor!==null?'Presupuesto: '+money(intent.budgetMinor)+' MXN. ':'')+'Filtro estimado para '+intent.quantity+' unidad(es), con servicio, sin incluir otros productos del carrito'+(mode==='delivery'?' ni envío o propina; el total a domicilio se verifica al cotizar.':'. El total se verifica al revisar el carrito.')+' No agregué productos.'};
}
