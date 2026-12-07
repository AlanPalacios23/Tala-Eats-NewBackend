/** Native WhatsApp order message is a cart proposal, NOT a paid order. */
export type NativeOrder={catalogId:string,items:readonly {retailerId:string,quantity:number,displayMinor:string}[]};
export function parseNativeOrder(value:unknown):NativeOrder{
 const fail=():never=>{throw Error('M12_NATIVE_ORDER_INVALID');};
 if(!value||typeof value!=='object'||Array.isArray(value))return fail();
 const v=value as Record<string,unknown>;
 if(typeof v.catalog_id!=='string'||!/^[0-9]{8,20}$/.test(v.catalog_id)||!Array.isArray(v.product_items)||v.product_items.length<1||v.product_items.length>20)return fail();
 const seen=new Set<string>();
 const items=v.product_items.map((entry:unknown)=>{
  if(!entry||typeof entry!=='object'||Array.isArray(entry))return fail();
  const i=entry as Record<string,unknown>;
  if(typeof i.product_retailer_id!=='string'||!/^te-food-[a-f0-9]{40}$/.test(i.product_retailer_id)||seen.has(i.product_retailer_id)||i.currency!=='MXN')return fail();
  const quantity=typeof i.quantity==='number'||typeof i.quantity==='string'?String(i.quantity):'';
  // Order webhook display price is in currency units, not Graph catalog cents.
  const price=typeof i.item_price==='number'||typeof i.item_price==='string'?String(i.item_price):'';
  if(!/^(?:[1-9]|10)$/.test(quantity)||!/^(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,2})?$/.test(price))return fail();
  const [whole,fraction='']=price.split('.');
  const minor=BigInt(whole!)*100n+BigInt(fraction.padEnd(2,'0'));
  if(minor<1n||minor>100000000n)return fail();
  seen.add(i.product_retailer_id);
  return {retailerId:i.product_retailer_id,quantity:Number(quantity),displayMinor:minor.toString()};
 });
 return {catalogId:v.catalog_id,items};
}
