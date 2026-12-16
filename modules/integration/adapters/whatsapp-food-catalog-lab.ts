/** M12 LAB4: authoritative M6 read adapter for Food (restaurant, Tala, pickup). */
import type {Pool} from 'pg';
import {discoverReadyBranches} from '../../restaurants/src/discovery.js';
import {readOfferSnapshot} from '../../restaurants/src/catalog.js';
import {RestaurantError} from '../../restaurants/src/domain.js';
import type {FoodCatalogPort,FoodOffer,OfferRef} from '../../../src/modules/whatsapp/food-catalog.ts';
type Candidate=OfferRef&{storeName:string,branchName:string};
async function gate(pool:Pool){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M12_LAB_ONLY');
 const db=await pool.query<{name:string,local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(db.rows[0]?.name!=='tala_restaurants_v2_test'||db.rows[0]?.local!==true)throw Error('M12_LAB_DB_ONLY');
}
export function createWhatsAppFoodCatalogLab(pool:Pool):FoodCatalogPort{
 const read=async(ref:OfferRef):Promise<FoodOffer|null>=>{
  await gate(pool);
  // Restrict the candidate to Tala, restaurant, active pickup before calling M6.
  const r=await pool.query<{storeName:string,branchName:string}>(
   "SELECT s.display_name AS \"storeName\", b.branch_name AS \"branchName\" FROM tala_restaurants_v2.stores s JOIN tala_restaurants_v2.branches b ON b.store_id=s.id WHERE s.id=$1::uuid AND b.id=$2::uuid AND s.kind='restaurant' AND s.status='ready' AND b.city='tala' AND b.is_active AND b.pickup_enabled",[ref.storeId,ref.branchId]);
  if(!r.rows[0])return null;
  try{
   const o=await readOfferSnapshot(pool,ref);
   if(!o.available)return null;
   return {storeId:o.store_id,branchId:o.branch_id,variantId:o.variant_id,
    ...r.rows[0],name:o.product_name,label:o.variant_label,priceMinor:o.price_cents,
    version:o.variant_version,stock:o.stock_quantity,tracked:o.track_stock};
  }catch(e){if(e instanceof RestaurantError&&e.code==='M6_OFFER_UNAVAILABLE')return null;throw e;}
 };
 return {
  async discover(){
   await gate(pool);
   const page=await discoverReadyBranches(pool,{city:'tala',kind:'restaurant',limit:30});
   return page.items.filter(x=>x.pickupAvailable).slice(0,10).map(x=>({name:x.name,branchName:x.branchName}));
  },
  async search(query){
   await gate(pool);
   if(typeof query!=='string'||query.trim().length<2||query.length>80||/[\u0000-\u001f]/.test(query))throw Error('M12_SEARCH_INVALID');
   const normalized=query.trim().normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/\s+/g,' ');
   if(normalized.length<2)return [];
   // Bounded candidates; the existing M6 offer contract is the final availability gate.
   const rows=await pool.query<Candidate>(
    "SELECT s.id AS \"storeId\",b.id AS \"branchId\",v.id AS \"variantId\",s.display_name AS \"storeName\",b.branch_name AS \"branchName\" FROM tala_restaurants_v2.stores s JOIN tala_restaurants_v2.branches b ON b.store_id=s.id JOIN tala_restaurants_v2.products p ON p.store_id=s.id JOIN tala_restaurants_v2.variants v ON v.product_id=p.id AND v.store_id=s.id WHERE s.kind='restaurant' AND s.status='ready' AND b.city='tala' AND b.is_active AND b.pickup_enabled AND p.is_active AND p.archived_at IS NULL AND v.is_active AND (position($1 in translate(lower(p.name),'áéíóúüñ','aeiouun'))>0 OR position($1 in translate(lower(p.category),'áéíóúüñ','aeiouun'))>0 OR position($1 in translate(lower(s.display_name),'áéíóúüñ','aeiouun'))>0 OR position($1 in translate(lower(v.label),'áéíóúüñ','aeiouun'))>0) ORDER BY s.id,b.id,p.id,v.id LIMIT 40",[normalized]);
   const found:FoodOffer[]=[];
   for(const candidate of rows.rows){const o=await read(candidate);if(o)found.push(o);if(found.length===8)break;}
   return found;
  },read
 };
}
