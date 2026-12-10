/** Restaurant browsing reuses M6 discovery and its existing offer availability.
 * Directory tokens are opaque selectors, not authorization or persistent state.
 * Each menu request resolves the selector again and checks every M6 offer.
 */
import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {discoverReadyBranches} from '../../restaurants/src/discovery.js';
import type {FoodCatalogPort,FoodOffer,OfferRef} from '../../../src/modules/whatsapp/food-catalog.ts';
const key=(store:string,branch:string)=>createHash('sha256').update(JSON.stringify([store,branch])).digest('hex').slice(0,24);
export function createTelegramRestaurantDirectoryLab(pool:Pool,port:FoodCatalogPort){
 async function gate(){
  if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('TELEGRAM_DIRECTORY_LAB_ONLY');
  const row=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(row?.db!=='tala_restaurants_v2_test'||row.local!==true)throw Error('TELEGRAM_DIRECTORY_DB_ONLY');
 }
 async function branches(){
  await gate();
  const page=await discoverReadyBranches(pool,{city:'tala',kind:'restaurant',limit:30});
  return page.items.filter(x=>x.pickupAvailable);
 }
 const project=(b:Awaited<ReturnType<typeof branches>>[number])=>({key:key(b.storeId,b.branchId),name:b.name,branch:b.branchName,pickup:true as const,delivery:b.deliveryAvailable});
 return {
  async directory(){return (await branches()).map(project);},
  async menu(selector:string){
   if(!/^[a-f0-9]{24}$/.test(selector))throw Error('TELEGRAM_DIRECTORY_SELECTOR_INVALID');
   const branch=(await branches()).find(x=>key(x.storeId,x.branchId)===selector);if(!branch)return null;
   const rows=await pool.query<OfferRef>(`SELECT v.store_id AS "storeId", $2::uuid AS "branchId", v.id AS "variantId" FROM tala_restaurants_v2.variants v JOIN tala_restaurants_v2.products p ON p.id=v.product_id AND p.store_id=v.store_id WHERE v.store_id=$1::uuid AND v.is_active AND p.is_active AND p.archived_at IS NULL ORDER BY p.category,p.name,p.id,v.label,v.id LIMIT 40`,[branch.storeId,branch.branchId]);
   const offers:FoodOffer[]=[];
   for(const ref of rows.rows){const offer=await port.read(ref);if(offer&&offer.storeId===branch.storeId&&offer.branchId===branch.branchId&&(!offer.tracked||offer.stock>0))offers.push(offer);if(offers.length===8)break;}
   const fresh=(await branches()).find(x=>x.storeId===branch.storeId&&x.branchId===branch.branchId);if(!fresh)return null;
   return {restaurant:project(fresh),offers};
  }
 };
}
