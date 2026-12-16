/** Multi-item request: explicit quantities only, no inferred purchase or partial execution. */
import type {FoodCatalogPort,FoodOffer} from './food-catalog.ts';
const numbers:Record<string,number>={uno:1,una:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
const norm=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').trim();
export type BatchItem={query:string,quantity:number};
export function parseBatchRequest(message:string):BatchItem[]|null{
 if(message.length>180||/[\u0000-\u001f\u007f]/.test(message))return null;
 const t=norm(message).replace(/[.!?]+$/,'').replace(/(?:,?\s+(?:por favor|porfa))$/,'').replace(/^(?:quiero|dame|ponme|agregame)\s+/,'');
 const parts=t.split(/\s+y\s+|,\s*/);
 if(parts.length<2||parts.length>3)return null;
 const items:BatchItem[]=[];
 for(const part of parts){
  const m=part.match(/^(uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|10|[1-9])\s+(?:orden(?:es)?\s+de\s+)?([\p{L}][\p{L} '-]{1,49})$/u);
  if(!m||/\b(?:sin|con|para|pagar|cobrar|pedido|tarjeta|ignora|domicilio|direccion|cancelar|confirmar|comprar|eliminar|agregar|quita|o)\b/.test(m[2]!))return null;
  items.push({query:m[2]!.trim(),quantity:numbers[m[1]!]??Number(m[1])});
 }
 if(new Set(items.map(x=>x.query)).size!==items.length)return null;
 return items;
}
export async function resolveBatch(port:FoodCatalogPort,items:readonly BatchItem[]):Promise<{offer:FoodOffer,quantity:number}[]|null>{
 const result:{offer:FoodOffer,quantity:number}[]=[];
 for(const item of items){
  // Catalog uses substring matching; retry a singular spelling only when no matches exist.
  let offers=await port.search(item.query);
  if(!offers.length&&item.query.endsWith('s')&&item.query.length>3)offers=await port.search(item.query.slice(0,-1));
  if(offers.length!==1)return null;
  const offer=offers[0]!;
  if(offer.tracked&&offer.stock<item.quantity)return null;
  if(result.some(x=>x.offer.storeId!==offer.storeId||x.offer.branchId!==offer.branchId||x.offer.variantId===offer.variantId))return null;
  result.push({offer,quantity:item.quantity});
 }
 return result;
}
export function parseKitchenPreference(message:string):string|null{
 const t=norm(message).replace(/[.!?]+$/,'').replace(/(?:,?\s+(?:por favor|porfa))$/,'').replace(/^(?:lo quiero|los quiero|la quiero|las quiero|ponlo|ponlos|que sea|que sean)\s+/,'');
 if(/^(?:sin (?:cebolla|cilantro|salsa|jitomate|tomate|queso|mayonesa|picante)|con (?:poca salsa|salsa aparte)|salsa aparte)$/.test(t))return t;
 return null;
}
