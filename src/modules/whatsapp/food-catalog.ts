/** Trusted host read port. No checkout, external provider or stock mutation. */
import {createHash,randomBytes} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {InboundText} from './inbox.ts';
import type {Reply} from './replies.ts';
import {quoteOrder} from '../orders/pricing.ts';
import {retailerId,catalogDigest,type MetaProduct} from './meta-catalog.ts';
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
 if(m.kind==='order')return {kind:'native' as const};
 if(m.kind==='button'&&m.text==='food.catalog')return {kind:'discover' as const};
 if(m.kind)return null;
 const value=m.text.trim(),lower=value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
 if(lower==='catalogo whatsapp')return {kind:'native_catalog' as const,query:''};
 const nativeSearch=lower.match(/^catalogo whatsapp\s+(.{2,80})$/);
 if(nativeSearch)return {kind:'native_catalog' as const,query:nativeSearch[1]!.trim()};
 if(/^(restaurantes|menu|catalogo|comida)$/.test(lower))return {kind:'discover' as const};
 const search=value.match(/^buscar\s+(.{2,80})$/iu);
 if(search&&search[1]!.trim().length>=2&&!/[\u0000-\u001f]/.test(search[1]!))return {kind:'search' as const,query:search[1]!.trim()};
 const add=lower.match(/^agregar\s+([a-f0-9]{8})\s+([1-9]|10)$/);
 if(add)return {kind:'add' as const,ref:add[1]!,quantity:Number(add[2])};
 const set=lower.match(/^cantidad\s+([a-f0-9]{8})\s+([1-9]|10)$/);
 if(set)return {kind:'quantity' as const,ref:set[1]!,quantity:Number(set[2])};
 const remove=lower.match(/^quitar\s+([a-f0-9]{8})$/);
 if(remove)return {kind:'remove' as const,ref:remove[1]!};
 if(lower==='revisar carrito')return {kind:'review' as const};
 const confirm=lower.match(/^confirmar carrito ([a-f0-9]{16})$/);
 if(confirm)return {kind:'confirm' as const,code:confirm[1]!};
 if(lower==='carrito'||lower==='ver carrito'||(topic==='catalog'&&lower==='cuanto cuesta'))return {kind:'cart' as const};
 if(lower==='vaciar carrito')return {kind:'clear' as const};
 return null;
}
export async function handleFoodCommand(c:PoolClient,sender:string,m:InboundText,prior:string,port:FoodCatalogPort,catalogId?:string):Promise<Reply|null>{
 const command=foodCommand(m,prior);if(!command)return null;
 // Caller already owns the per-sender advisory transaction lock.
 const result=await c.query<{choices:Selection[],lines:Line[],choices_active:boolean,cart_active:boolean,review_hash:string|null,review_digest:string|null,review_active:boolean,reviewed_at:Date|null}>(
 'SELECT choices,lines,choices_until>clock_timestamp() AS choices_active,cart_until>clock_timestamp() AS cart_active,review_hash,review_digest,review_until>clock_timestamp() AS review_active,reviewed_at FROM tala_whatsapp_v2.food_drafts WHERE sender_hash=$1',[sender]);
 const saved=result.rows[0];
 const state:State={choices:saved?.choices_active?saved.choices:[],lines:saved?.cart_active?saved.lines:[]};
 const save=async(renewChoices=false,renewCart=false)=>{
  await c.query("INSERT INTO tala_whatsapp_v2.food_drafts(sender_hash,choices,lines,choices_until,cart_until) VALUES($1,$2::jsonb,$3::jsonb,clock_timestamp()+interval '5 minutes',clock_timestamp()+interval '30 minutes') ON CONFLICT(sender_hash) DO UPDATE SET choices=excluded.choices,lines=excluded.lines,choices_until=CASE WHEN $4 THEN excluded.choices_until ELSE tala_whatsapp_v2.food_drafts.choices_until END,cart_until=CASE WHEN $5 THEN excluded.cart_until ELSE tala_whatsapp_v2.food_drafts.cart_until END,review_hash=CASE WHEN $5 THEN NULL ELSE tala_whatsapp_v2.food_drafts.review_hash END,review_digest=CASE WHEN $5 THEN NULL ELSE tala_whatsapp_v2.food_drafts.review_digest END,review_until=CASE WHEN $5 THEN NULL ELSE tala_whatsapp_v2.food_drafts.review_until END,reviewed_at=CASE WHEN $5 THEN NULL ELSE tala_whatsapp_v2.food_drafts.reviewed_at END",[sender,JSON.stringify(state.choices),JSON.stringify(state.lines),renewChoices,renewCart]);
 };
 if(command.kind==='native_catalog'){
  if(!catalogId)return text('El catálogo de WhatsApp aún no está conectado.');
  const r=await c.query<{retailer_id:string,store_id:string,branch_id:string,variant_id:string,desired:MetaProduct,desired_digest:string}>(
   "SELECT retailer_id,store_id,branch_id,variant_id,desired,desired_digest FROM tala_whatsapp_v2.meta_catalog_items WHERE catalog_id=$1 AND state='simulated' AND simulated_digest=desired_digest AND desired->>'availability'='in stock' ORDER BY retailer_id LIMIT 30",[catalogId]);
  const ids:string[]=[];
  let selected:FoodOffer|undefined;
  for(const row of r.rows){
   if(catalogDigest(row.desired)!==row.desired_digest)continue;
   const current=await port.read({storeId:row.store_id,branchId:row.branch_id,variantId:row.variant_id});
   if(!current||retailerId(current)!==row.retailer_id||current.priceMinor!==String(row.desired.price)||!available(current,1))continue;
   const name=(current.storeName+' '+current.branchName).toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
   if(command.query&&!name.includes(command.query))continue;
   if(selected&&(selected.storeId!==current.storeId||selected.branchId!==current.branchId))continue;
   selected??=current;ids.push(row.retailer_id);
   if(ids.length===8)break;
  }
  if(!ids.length||!selected)return text('No hay productos sincronizados de prueba disponibles.');
  return {type:'products',body:label(selected.storeName)+' / '+label(selected.branchName)+'. Elige tus productos. Para ver otro restaurante escribe catálogo WhatsApp y su nombre. En esta prueba no se realizan compras.',catalogId,retailerIds:ids};
 }
 if(command.kind==='native'){
  const order=m.order;
  if(!order||!catalogId||order.catalogId!==catalogId||order.items.length<1||order.items.length>20)return text('No puedo importar ese catálogo. Busca productos de TALA EATS.');
  const next:Line[]=[];const refs=new Set<string>();const ids=new Set<string>();
  for(const item of order.items){
   if(ids.has(item.retailerId)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>10)return text('El carrito contiene cantidades no válidas.');
   ids.add(item.retailerId);
   const r=await c.query<{store_id:string,branch_id:string,variant_id:string,desired:MetaProduct,desired_digest:string}>(
    "SELECT store_id,branch_id,variant_id,desired,desired_digest FROM tala_whatsapp_v2.meta_catalog_items WHERE catalog_id=$1 AND retailer_id=$2 AND state='simulated' AND simulated_digest=desired_digest AND desired->>'availability'='in stock'",[catalogId,item.retailerId]);
   const row=r.rows[0];
   if(!row||catalogDigest(row.desired)!==row.desired_digest)return text('Hay productos no disponibles o pendientes de sincronización. Actualiza el catálogo.');
   const current=await port.read({storeId:row.store_id,branchId:row.branch_id,variantId:row.variant_id});
   if(!current||retailerId(current)!==item.retailerId||!available(current,item.quantity))return text('Un producto ya no está disponible. Actualiza el catálogo.');
   if(current.priceMinor!==item.displayMinor||current.priceMinor!==String(row.desired.price))return text('El precio del catálogo cambió. Actualiza el catálogo antes de enviar tu carrito.');
   if(next.some(x=>x.storeId!==current.storeId||x.branchId!==current.branchId))return text('Envía un carrito por restaurante y sucursal.');
   let ref:string;do{ref=randomBytes(4).toString('hex');}while(refs.has(ref));refs.add(ref);
   next.push({...current,ref,quantity:item.quantity});
  }
  if(state.lines.length)return text('Ya tienes un carrito activo. Escribe vaciar carrito y vuelve a enviar la selección de WhatsApp si deseas reemplazarlo.');
  const quote=quoteOrder({lines:next.map(x=>({unitMinor:BigInt(x.priceMinor),quantity:x.quantity})),fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  state.lines=next;state.choices=[];await save(true,true);
  return text('Importé tu carrito de WhatsApp (prueba, recoger):\n'+next.map(x=>x.ref+' · '+x.quantity+' × '+label(x.name)+' / '+label(x.label)).join('\n')+'\nProductos: '+money(quote.itemsMinor)+'\nServicio: '+money(quote.serviceFeeMinor)+'\nTotal estimado: '+money(quote.totalMinor)+' MXN\nNo se creó un pedido ni se realizó un cobro.');
 }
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
 const digest=createHash('sha256').update(JSON.stringify({
  policy:quote.policyVersion,items:quote.itemsMinor.toString(),service:quote.serviceFeeMinor.toString(),total:quote.totalMinor.toString(),
  lines:state.lines.map(x=>[x.storeId,x.branchId,x.variantId,x.version,x.priceMinor,x.quantity,x.name,x.label])
 })).digest('hex');
 if(command.kind==='confirm'){
  const proof=createHash('sha256').update(sender+'|'+command.code).digest('hex');
  if(!saved?.review_active||saved.review_hash!==proof||saved.review_digest!==digest||saved.reviewed_at)
   return text('La confirmación no es válida o ya fue utilizada. Escribe revisar carrito para generar otra.');
  const confirmed=await c.query("UPDATE tala_whatsapp_v2.food_drafts SET reviewed_at=clock_timestamp() WHERE sender_hash=$1 AND review_hash=$2 AND review_digest=$3 AND review_until>clock_timestamp() AND cart_until>clock_timestamp() AND reviewed_at IS NULL",[sender,proof,digest]);
  if(confirmed.rowCount!==1)return text('La confirmación caducó. Escribe revisar carrito.');
  return text('Confirmaste el contenido de tu carrito de prueba. Total estimado: '+money(quote.totalMinor)+' MXN. No es un pedido, no se reservó inventario ni se realizó un pago.');
 }
 if(command.kind==='review'){
  const code=randomBytes(8).toString('hex');
  const proof=createHash('sha256').update(sender+'|'+code).digest('hex');
  const created=await c.query("UPDATE tala_whatsapp_v2.food_drafts SET review_hash=$2,review_digest=$3,review_until=LEAST(cart_until,clock_timestamp()+interval '5 minutes'),reviewed_at=NULL WHERE sender_hash=$1 AND cart_until>clock_timestamp()",[sender,proof,digest]);
  if(created.rowCount!==1)return text('Tu carrito caducó. Busca productos nuevamente.');
  return text('Revisa tu carrito de prueba:\n'+state.lines.map(x=>x.quantity+' × '+label(x.name)+' / '+label(x.label)+' = '+money(BigInt(x.priceMinor)*BigInt(x.quantity))).join('\n')+'\nProductos: '+money(quote.itemsMinor)+'\nServicio: '+money(quote.serviceFeeMinor)+'\nTotal estimado: '+money(quote.totalMinor)+' MXN\nPara confirmar solo el contenido escribe: confirmar carrito '+code+'\nCaduca en 5 minutos o al cambiar el carrito. Sin reserva ni cobro.');
 }
 return text('Carrito de prueba — recoger en tienda:\n'+state.lines.map(x=>x.ref+' · '+x.quantity+' × '+label(x.name)+' / '+label(x.label)+' = '+money(BigInt(x.priceMinor)*BigInt(x.quantity))).join('\n')+'\nPara cambiar unidades: cantidad CÓDIGO 2.\nPara confirmar contenido: revisar carrito.\nProductos: '+money(quote.itemsMinor)+'\nServicio: '+money(quote.serviceFeeMinor)+'\nTotal estimado: '+money(quote.totalMinor)+' MXN\nSin reserva ni pago. Envío todavía no cotizado.');
}
