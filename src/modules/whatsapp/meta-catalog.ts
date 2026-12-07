/** M12 LAB5 — Meta product projection. No network I/O. */
import {createHash} from 'node:crypto';
import type {FoodOffer,OfferRef} from './food-catalog.ts';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const numeric=/^[0-9]{8,20}$/;
export type CatalogAsset={imageUrl:string,productUrl:string,description:string,brand:string};
export type MetaProduct={retailer_id:string,name:string,description:string,brand:string,
 image_url:string,url:string,price:number,currency:'MXN',condition:'new',
 availability:'in stock'|'out of stock',visibility:'staging',allow_upsert:true};
export function retailerId(ref:OfferRef){
 const keys=[ref.storeId,ref.branchId,ref.variantId];
 if(!keys.every(x=>typeof x==='string'&&uuid.test(x)))throw Error('M12_META_REF_INVALID');
 return 'te-food-'+createHash('sha256').update(keys.map(x=>x.toLowerCase()).join('|')).digest('hex').slice(0,40);
}
function safeText(value:string,max:number){
 if(typeof value!=='string'||!value.trim()||/[\u0000-\u001f\u007f]/.test(value))throw Error('M12_META_TEXT_INVALID');
 return Array.from(value.trim()).slice(0,max).join('');
}
function safeUrl(value:string,origin:string){
 const configured=new URL(origin),url=new URL(value);
 if(configured.protocol!=='https:'||configured.origin!==origin||configured.username||configured.password||
 url.origin!==origin||url.username||url.password||url.search||url.hash||value.length>1000)
  throw Error('M12_META_ASSET_INVALID');
 return url.href;
}
export function projectMetaProduct(offer:FoodOffer,asset:CatalogAsset,origin:string):MetaProduct{
 if(!/^[1-9][0-9]{0,8}$/.test(offer.priceMinor)||BigInt(offer.priceMinor)>100000000n||
 !Number.isSafeInteger(offer.stock)||offer.stock<0||typeof offer.tracked!=='boolean')throw Error('M12_META_PRICE_INVALID');
 return {retailer_id:retailerId(offer),name:safeText(offer.name+' / '+offer.label+' — '+offer.storeName+' / '+offer.branchName,150),
 description:safeText(asset.description,5000),brand:safeText(asset.brand,100),
 image_url:safeUrl(asset.imageUrl,origin),url:safeUrl(asset.productUrl,origin),price:Number(offer.priceMinor),currency:'MXN',
 condition:'new',availability:offer.tracked&&offer.stock===0?'out of stock':'in stock',visibility:'staging',allow_upsert:true};
}
export function catalogDigest(product:MetaProduct){
 // JSONB can reorder keys, so the digest must not depend on property insertion order.
 return createHash('sha256').update(JSON.stringify(Object.entries(product).sort(([a],[b])=>a.localeCompare(b)))).digest('hex');
}
export function metaUpsertRequest(catalogId:string,version:string,product:MetaProduct){
 if(!numeric.test(catalogId)||!/^v[1-9][0-9]?\.[0-9]$/.test(version)||product.visibility!=='staging'||
 product.currency!=='MXN'||product.allow_upsert!==true)throw Error('M12_META_CONFIG_INVALID');
 return {url:'https://graph.facebook.com/'+version+'/'+catalogId+'/products',
 method:'POST' as const,body:{...product}};
}
