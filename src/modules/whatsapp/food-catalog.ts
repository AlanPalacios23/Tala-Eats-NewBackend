/** Trusted host read port. No checkout, external provider or stock mutation. */
import {randomBytes} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {InboundText} from './inbox.ts';
import type {Reply} from './replies.ts';
import {quoteOrder} from '../orders/pricing.ts';
export type OfferRef={storeId:string,branchId:string,variantId:string};
export type FoodOffer=OfferRef&{storeName:string,branchName:string,name:string,label:string,
 priceMinor:string,version:number,stock:number,tracked:boolean};
export type FoodCatalogPort={
 discover():Promise<readonly {name:string,branchName:string}[]>;
 search(query:string):Promise<readonly FoodOffer[]>;
 read(ref:OfferRef):Promise<FoodOffer|null>;
};
type Selection=FoodOffer&{ref:string};
type Line=Selection&{quantity:number};
type State={choices:Selection[],lines:Line[]};
const text=(body:string):Reply=>({type:'text',body});
const money=(minor:bigint|string)=>{const n=BigInt(minor);return '$'+(n/100n).toString()+'.'+(n%100n).toString().padStart(2,'0');};
const label=(s:string)=>s.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,70);
const same=(a:OfferRef,b:OfferRef)=>a.storeId===b.storeId&&a.branchId===b.branchId&&a.variantId===b.variantId;
const stable=(a:FoodOffer,b:FoodOffer)=>same(a,b)&&a.priceMinor===b.priceMinor&&a.version===b.version&&a.name===b.name&&a.label===b.label;
const available=(offer:FoodOffer,n:number)=>!offer.tracked||offer.stock>=n;
export function foodCommand(m:InboundText,topic:string){
 if(m.kind==='button'&&m.text==='food.catalog')return {kind:'discover' as const};
 if(m.kind)return null;
 const value=m.text.trim(),lower=value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
 if(/^(restaurantes|menu|catalogo|comida)$/.test(lower))return {kind:'discover' as const};
 const search=value.match(/^buscar\s+(.{2,80})$/iu);
 if(search&&search[1]!.trim().length>=2&&!/[\u0000-\u001f]/.test(search[1]!))return {kind:'search' as const,query:search[1]!.trim()};
 const add=lower.match(/^agregar\s+([a-f0-9]{8})\s+([1-9]|10)$/);
 if(add)return {kind:'add' as const,ref:add[1]!,quantity:Number(add[2])};
 const set=lower.match(/^cantidad\s+([a-f0-9]{8})\s+([1-9]|10)$/);
 if(set)return {kind:'quantity' as const,ref:set[1]!,quantity:Number(set[2])};
 const remove=lower.match(/^quitar\s+([a-f0-9]{8})$/);
 if(remove)return {kind:'remove' as const,ref:remove[1]!};
 if(lower==='carrito'||lower==='ver carrito'||(topic==='catalog'&&lower==='cuanto cuesta'))return {kind:'cart' as const};
 if(lower==='vaciar carrito')return {kind:'clear' as const};
 return null;
}
export async function handleFoodCommand(c:PoolClient,sender:string,m:InboundText,prior:string,port:FoodCatalogPort):Promise<Reply|null>{
 const command=foodCommand(m,prior);if(!command)return null;
 // Caller already owns the per-sender advisory transaction lock.
 const result=await c.query<{choices:Selection[],lines:Line[],choices_active:boolean,cart_active:boolean}>(
 'SELECT choices,lines,choices_until>clock_timestamp() AS choices_active,cart_until>clock_timestamp() AS cart_active FROM tala_whatsapp_v2.food_drafts WHERE sender_hash=$1',[sender]);
 const saved=result.rows[0];
 const state:State={choices:saved?.choices_active?saved.choices:[],lines:saved?.cart_active?saved.lines:[]};
 const save=async(renewChoices=false,renewCart=false)=>{
  await c.query("INSERT INTO tala_whatsapp_v2.food_drafts(sender_hash,choices,lines,choices_until,cart_until) VALUES($1,$2::jsonb,$3::jsonb,clock_timestamp()+interval '5 minutes',clock_timestamp()+interval '30 minutes') ON CONFLICT(sender_hash) DO UPDATE SET choices=excluded.choices,lines=excluded.lines,choices_until=CASE WHEN $4 THEN excluded.choices_until ELSE tala_whatsapp_v2.food_drafts.choices_until END,cart_until=CASE WHEN $5 THEN excluded.cart_until ELSE tala_whatsapp_v2.food_drafts.cart_until END",[sender,JSON.stringify(state.choices),JSON.stringify(state.lines),renewChoices,renewCart]);
 };
 if(command.kind==='discover'){
  const stores=await port.discover();
  return text(stores.length?'Restaurantes de prueba abiertos en Tala (recoger):\n'+stores.slice(0,10).map(x=>'- '+label(x.name)+' / '+label(x.branchName)).join('\n')+'\nEscribe buscar tacos (o el producto que quieras).':'No encontré restaurantes abiertos para recoger en el catálogo de prueba.');
 }
 if(command.kind==='search'){
  const offers=await port.search(command.query);
  const refs=new Set(state.lines.map(x=>x.ref));
  state.choices=offers.slice(0,8).map(o=>{let ref:string;do{ref=randomBytes(4).toString('hex');}while(refs.has(ref));refs.add(ref);return {...o,ref};});
  await save(true,false);
  return text(state.choices.length?'Productos de prueba disponibles:\n'+state.choices.map(x=>x.ref+' · '+label(x.name)+' / '+label(x.label)+' · '+money(x.priceMinor)+' · '+label(x.storeName)+' / '+label(x.branchName)).join('\n')+'\nPara agregar: agregar CÓDIGO 2. Los códigos caducan en 5 minutos.':'No encontré productos disponibles con esa búsqueda.');
 }
 if(command.kind==='clear'){state.lines=[];await save(false,true);return text('Vacié tu carrito de prueba. No se realizó ningún pedido.');}
 if(command.kind==='remove'){
  if(!state.lines.some(x=>x.ref===command.ref))return text('No encontré ese código en tu carrito.');
  state.lines=state.lines.filter(x=>x.ref!==command.ref);await save(false,true);return text('Producto eliminado. Escribe carrito para revisar.');
 }
 if(command.kind==='quantity'){
  const line=state.lines.find(x=>x.ref===command.ref);
  if(!line)return text('No encontré ese código en tu carrito.');
  const current=await port.read(line);
  if(!current||!stable(line,current)||!available(current,command.quantity))
   return text('El precio o la disponibilidad cambió. Quita el producto y búscalo nuevamente.');
  line.quantity=command.quantity;
  await save(false,true);
  return text('Cantidad actualizada a '+command.quantity+'. Escribe carrito para revisar el total.');
 }
 if(command.kind==='add'){
  const selected=state.choices.find(x=>x.ref===command.ref);
  if(!selected)return text('Ese código no está disponible en tu búsqueda actual. Busca el producto de nuevo.');
  const current=await port.read(selected);
  if(!current||!stable(selected,current))return text('El precio o la disponibilidad cambió. Busca el producto nuevamente antes de agregarlo.');
  if(state.lines.some(x=>x.storeId!==current.storeId||x.branchId!==current.branchId))return text('Tu carrito pertenece a otro restaurante o sucursal. Vacíalo primero si deseas cambiar.');
  const previous=state.lines.find(x=>same(x,current));
  if(previous&&!stable(previous,current))return text('El producto cambió desde que lo agregaste. Quita la línea anterior y vuelve a buscarlo.');
  const quantity=(previous?.quantity??0)+command.quantity;
  if(quantity>10||!available(current,quantity)||(!previous&&state.lines.length>=20))return text('No puedo agregar esa cantidad al carrito. Revisa disponibilidad o reduce la cantidad.');
  if(previous)previous.quantity=quantity;else state.lines.push({...current,ref:selected.ref,quantity});
  await save(false,true);
  return text('Agregué '+command.quantity+' × '+label(current.name)+'. Escribe carrito para ver el total estimado. Todavía no se reserva inventario.');
 }
 if(!state.lines.length)return text('Tu carrito de prueba está vacío. Escribe buscar y el nombre del producto.');
 for(const line of state.lines){
  const current=await port.read(line);
  if(!current||!stable(line,current)||!available(current,line.quantity))return text('Tu carrito cambió: '+label(line.name)+' ('+line.ref+'). Quita ese producto y búscalo de nuevo. No se generó un cobro.');
 }
 const quote=quoteOrder({lines:state.lines.map(x=>({unitMinor:BigInt(x.priceMinor),quantity:x.quantity})),
 fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
 return text('Carrito de prueba — recoger en tienda:\n'+state.lines.map(x=>x.ref+' · '+x.quantity+' × '+label(x.name)+' / '+label(x.label)+' = '+money(BigInt(x.priceMinor)*BigInt(x.quantity))).join('\n')+'\nPara cambiar unidades: cantidad CÓDIGO 2.\nProductos: '+money(quote.itemsMinor)+'\nServicio: '+money(quote.serviceFeeMinor)+'\nTotal estimado: '+money(quote.totalMinor)+' MXN\nSin reserva ni pago. Envío todavía no cotizado.');
}
