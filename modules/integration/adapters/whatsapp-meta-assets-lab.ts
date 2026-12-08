/** Trusted host adapter: M6 primary photo metadata and explicit LAB approval.
 * Public URL existence and merchant consent are external prerequisites; no
 * file is uploaded or network request made here.
 */
import type {Pool} from 'pg';
import {retailerId,type CatalogAsset} from '../../../src/modules/whatsapp/meta-catalog.ts';
import type {OfferRef} from '../../../src/modules/whatsapp/food-catalog.ts';
export function createApprovedMetaAssetResolverLab(config:{
 pool:Pool,origin:string,approvedRetailerIds:ReadonlySet<string>
}):(ref:OfferRef)=>Promise<CatalogAsset|null>{
 const origin=new URL(config.origin);
 if(origin.protocol!=='https:'||origin.origin!==config.origin)throw Error('M12_META_ASSET_INVALID');
 const approved=new Set(config.approvedRetailerIds);
 return async ref=>{
  if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M12_LAB_ONLY');
  const sku=retailerId(ref);
  if(!approved.has(sku))return null;
  const db=await config.pool.query<{name:string,local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
  if(db.rows[0]?.name!=='tala_restaurants_v2_test'||db.rows[0]?.local!==true)throw Error('M12_LAB_DB_ONLY');
  const r=await config.pool.query<{object_key:string,description:string,brand:string,name:string}>(
   "SELECT ph.object_key,p.description,s.display_name AS brand,p.name FROM tala_restaurants_v2.stores s JOIN tala_restaurants_v2.branches b ON b.store_id=s.id JOIN tala_restaurants_v2.variants v ON v.store_id=s.id JOIN tala_restaurants_v2.products p ON p.id=v.product_id AND p.store_id=s.id JOIN tala_restaurants_v2.product_photos ph ON ph.product_id=p.id AND ph.store_id=s.id WHERE s.id=$1::uuid AND b.id=$2::uuid AND v.id=$3::uuid AND s.kind='restaurant' AND s.status='ready' AND b.city='tala' AND b.is_active AND b.pickup_enabled AND p.is_active AND p.archived_at IS NULL AND v.is_active AND ph.status='ready' AND ph.is_primary",[ref.storeId,ref.branchId,ref.variantId]);
  const row=r.rows[0];if(!row)return null;
  if(!/^m6\/[a-z0-9/_-]+\.(webp|jpeg|png)$/.test(row.object_key)||row.object_key.includes('..'))throw Error('M12_META_ASSET_INVALID');
  return {imageUrl:origin.origin+'/media/'+row.object_key,productUrl:origin.origin+'/food/'+sku,
   description:row.description.trim()||row.name,brand:row.brand};
 };
}
