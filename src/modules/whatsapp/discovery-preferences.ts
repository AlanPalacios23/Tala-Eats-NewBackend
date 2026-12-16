/** Bounded guest discovery. Budget is a pickup estimate for one unit, never a payment authorization. */
import type {FoodOffer,FoodCatalogPort} from './food-catalog.ts';
import {quoteOrder} from '../orders/pricing.ts';
export type DiscoveryPreference={kind:'budget',maxMinor:number,query:string}|{kind:'multiple',queries:string[]};
const normalize=(s:string)=>s.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/^[¿¡]/,'').replace(/[?!.,]+$/,'').trim();
function foodQuery(s:string):string|null{
 const q=s.trim().replace(/^(?:unos?|unas?|el|la|los|las)\s+/,'').trim();
 return q.length>=2&&q.length<=50&&/^[\p{L}\p{M}][\p{L}\p{M} '-]*$/u.test(q)&&!/\b(?:pagar|cobrar|comprar|pedido|tarjeta|cancelar|eliminar|agregar|quita|confirmar|domicilio|direccion|contraseña|instrucciones|ignora|sin|con|para|menos|hasta|pesos|mxn|y|o)\b/u.test(q)?q:null;
}
export function discoveryPreference(message:string):DiscoveryPreference|null{
 if(typeof message!=='string'||message.length>180||/[\u0000-\u001f\u007f]/.test(message))return null;
 const t=normalize(message);
 const b=t.match(/^(?:tengo|mi presupuesto es(?: de)?|cuento con)\s+\$?([1-9][0-9]{0,3})(?:\s*(?:pesos|mxn))?(?:\s+para\s+(?:comer|cenar|desayunar))?$/)
  ??t.match(/^(?:que puedo comer|que puedo pedir|algo|recomiendame algo|busco algo)(?:\s+de)?\s+(?:por|hasta|por menos de|menos de|con)\s+\$?([1-9][0-9]{0,3})(?:\s*(?:pesos|mxn))?$/);
 if(b)return {kind:'budget',maxMinor:Number(b[1])*100,query:'comida'};
 const item=t.match(/^(?:busco|quiero ver|tienen|hay|recomiendame)\s+(.+?)\s+(?:por|hasta|por menos de|menos de)\s+\$?([1-9][0-9]{0,3})(?:\s*(?:pesos|mxn))?$/);
 if(item){const query=foodQuery(item[1]!);return query?{kind:'budget',maxMinor:Number(item[2])*100,query}:null;}
 const multi=t.match(/^(?:quiero ver|busco|tienen|hay|muestrame|recomiendame|quiero)\s+(.+)$/);
 if(!multi)return null;
 const parts=multi[1]!.split(/\s+(?:y|o)\s+|,\s*/);
 if(parts.length<2||parts.length>3)return null;
 const queries=parts.map(foodQuery);
 if(queries.some(q=>q===null))return null;
 return {kind:'multiple',queries:[...new Set(queries as string[])]};
}
export function pickupEstimate(offer:FoodOffer):bigint{
 return quoteOrder({lines:[{unitMinor:BigInt(offer.priceMinor),quantity:1}],fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n}).totalMinor;
}
export async function findPreferredOffers(port:FoodCatalogPort,p:DiscoveryPreference):Promise<FoodOffer[]>{
 const results:FoodOffer[]=[];const seen=new Set<string>();
 for(const q of p.kind==='budget'?[p.query]:p.queries){
  for(const offer of (await port.search(q)).slice(0,8)){
   const key=[offer.storeId,offer.branchId,offer.variantId].join('/');
   if(seen.has(key)||offer.tracked&&offer.stock<1)continue;
   if(p.kind==='budget'&&pickupEstimate(offer)>BigInt(p.maxMinor))continue;
   seen.add(key);results.push(offer);
  }
 }
 if(p.kind==='budget')results.sort((a,b)=>pickupEstimate(a)<pickupEstimate(b)?-1:pickupEstimate(a)>pickupEstimate(b)?1:0);
 return results.slice(0,8);
}
