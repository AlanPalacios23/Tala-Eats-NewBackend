// P1 native Food discovery, reusing M6 and existing visual choices. No cart writes.
import {nativeDiscoveryIntent,nativeDiscoveryHint} from './native-discovery-intent.mjs';
import {cleanOffer,cleanCatalogCart,rememberCatalogOffers,catalogChoiceKey} from './catalog-cart.mjs';
import {quoteOrder} from '../orders/pricing.ts';
import {visualFoodChoices} from './native-food-visual-catalog.mjs';
const money=n=>'$'+BigInt(n)/100n+'.'+String(BigInt(n)%100n).padStart(2,'0');
export async function nativeFoodDiscoveryReply(raw,working,port,mode,assistant){
 const intent=nativeDiscoveryIntent(raw);if(!intent)return null;
 if(intent.clarify)return {text:intent.clarify};
 if(typeof port.search!=='function')return {text:'El catálogo no está disponible. Podemos intentarlo de nuevo.'};
 if(intent.quantity>10)return {text:'Para Food puedo consultar hasta 10 unidades por producto. ¿Buscamos una cantidad menor?'};
 const query=intent.query||(intent.assist?await nativeDiscoveryHint(assistant):null);
 if(!query)return {text:'¡Vamos a encontrar algo rico! ¿Se te antojan tacos, hamburguesas, pizza o algo diferente?'};
 const cart=cleanCatalogCart(working.catalogCart??[])??[];
 delete working.catalogChoices;
 let rows;
 try{rows=await port.search(query);if(!Array.isArray(rows))throw Error('CATALOG_INVALID');}
 catch{return {text:'No pude consultar el catálogo en este momento. No voy a inventar precios.'};}
 const valid=rows.map(cleanOffer).filter(o=>o&&(!cart.length||o.storeId===cart[0].storeId&&o.branchId===cart[0].branchId)&&(!o.tracked||o.stock>=intent.quantity));
 const ranked=valid.map(o=>({o,total:quoteOrder({lines:[{unitMinor:BigInt(o.priceMinor),quantity:intent.quantity}],fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n}).totalMinor})).filter(x=>intent.budgetMinor===null||x.total<=BigInt(intent.budgetMinor)).sort((a,b)=>a.total<b.total?-1:a.total>b.total?1:0);
 const offers=rememberCatalogOffers(working,ranked.map(x=>x.o));
 if(!offers.length)return {text:'No encontré opciones vigentes para esa búsqueda y cantidad'+(intent.budgetMinor!==null?' dentro del presupuesto':'')+'. ¿Probamos otra cosa?'};
 const key=catalogChoiceKey(working.catalogChoices);
 const answer={text:offers.map((o,i)=>(i+1)+'. '+o.name+' · '+money(o.priceMinor)+' MXN por unidad').join('\n'),reply_markup:{inline_keyboard:offers.map((o,i)=>[{text:'Elegir '+(i+1),callback_data:'catalog:pick:'+(i+1)+':'+key+':'+intent.quantity}])}};
 const visual=await visualFoodChoices(answer,working,port);
 return {...visual,text:visual.text+(visual===answer?'\nDime «agrega '+intent.quantity+' opción 1» o el número que prefieras.':'')+'\n'+(intent.budgetMinor!==null?'Presupuesto: '+money(intent.budgetMinor)+' MXN. ':'')+'Filtro estimado para '+intent.quantity+' unidad(es), con servicio, sin incluir otros productos del carrito'+(mode==='delivery'?' ni envío o propina; el total a domicilio se verifica al cotizar.':'. El total se verifica al revisar el carrito.')+' No agregué productos.'};
}
