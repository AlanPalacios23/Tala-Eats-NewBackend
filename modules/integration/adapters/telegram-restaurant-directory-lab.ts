/** Restaurant browsing reuses M6 discovery and its existing offer availability.
 * Directory tokens are opaque selectors, not authorization or persistent state.
 * Each menu request resolves the selector again and checks every M6 offer.
 */
import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {discoverReadyBranches} from '../../restaurants/src/discovery.js';
import {getBranchAvailability} from '../../restaurants/src/stores.js';
import type {FoodCatalogPort,FoodOffer,OfferRef} from '../../../src/modules/whatsapp/food-catalog.ts';
const key=(store:string,branch:string)=>createHash('sha256').update(JSON.stringify([store,branch])).digest('hex').slice(0,24);
export function createTelegramRestaurantDirectoryLab(pool:Pool,port:FoodCatalogPort,sponsors?:()=>Promise<{storeId:string;branchId:string}[]>){
 async function gate(){
  if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('TELEGRAM_DIRECTORY_LAB_ONLY');
  const row=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(row?.db!=='tala_restaurants_v2_test'||row.local!==true)throw Error('TELEGRAM_DIRECTORY_DB_ONLY');
 }
 async function branches(offset=0){
  await gate();
  const page=await discoverReadyBranches(pool,{city:'tala',kind:'restaurant',limit:30,offset});
  return {items:page.items.filter(x=>x.pickupAvailable),nextOffset:page.nextOffset};
 }
 async function findBranch(selector:string){for(let offset=0;offset<300;offset+=30){const page=await branches(offset),found=page.items.find(x=>key(x.storeId,x.branchId)===selector);if(found)return found;if(page.nextOffset===null)break;}return null;}
 const project=(b:Awaited<ReturnType<typeof branches>>['items'][number])=>({key:key(b.storeId,b.branchId),name:b.name,branch:b.branchName,pickup:true as const,delivery:b.deliveryAvailable});
 async function sponsored(){
  if(!sponsors)return [];
  const placements=await sponsors(),out:ReturnType<typeof project>[]=[];
  const seen=new Set<string>();
  for(const p of placements.slice(0,10)){if(seen.has(p.storeId))continue;const b=await findBranch(key(p.storeId,p.branchId));if(b&&b.storeId===p.storeId&&b.branchId===p.branchId){seen.add(p.storeId);out.push(project(b));}}
  return out;
 }
 return {
  async cartDeliveryAvailable(ref:Pick<OfferRef,'storeId'|'branchId'>){
   await gate();
   const status=await getBranchAvailability(pool,ref);
   return status.deliveryAvailable===true;
  },
  async directory(){return (await branches()).items.map(project);},
  async directoryPage(offset:number){if(!Number.isSafeInteger(offset)||offset<0||offset>=300||offset%30!==0)throw Error('TELEGRAM_DIRECTORY_PAGE_INVALID');const page=await branches(offset);return {restaurants:page.items.map(project),...(sponsors&&offset===0?{sponsored:await sponsored()}:{}),nextOffset:page.nextOffset!==null&&page.nextOffset<300?page.nextOffset:null};},
  async menu(selector:string,offset=0,query=''){
   if(!/^[a-f0-9]{24}$/.test(selector))throw Error('TELEGRAM_DIRECTORY_SELECTOR_INVALID');
   if(!Number.isSafeInteger(offset)||offset<0||offset>5000||typeof query!=='string'||(query!==''&&!/^[a-z0-9 ]{2,64}$/.test(query)))throw Error('TELEGRAM_MENU_PAGE_INVALID');
   const branch=await findBranch(selector);if(!branch)return null;
   const rows=await pool.query<OfferRef>(`SELECT v.store_id AS "storeId", $2::uuid AS "branchId", v.id AS "variantId" FROM tala_restaurants_v2.variants v JOIN tala_restaurants_v2.products p ON p.id=v.product_id AND p.store_id=v.store_id WHERE v.store_id=$1::uuid AND v.is_active AND p.is_active AND p.archived_at IS NULL AND ($4='' OR position($4 in translate(lower(p.name||' '||p.category||' '||v.label),'áéíóúüñ','aeiouun'))>0) ORDER BY p.category,p.name,p.id,v.label,v.id LIMIT 41 OFFSET $3`,[branch.storeId,branch.branchId,offset,query]);
   const offers:FoodOffer[]=[];
   let scanned=0;for(const ref of rows.rows.slice(0,40)){scanned++;const offer=await port.read(ref);if(offer&&offer.storeId===branch.storeId&&offer.branchId===branch.branchId&&(!offer.tracked||offer.stock>0))offers.push(offer);if(offers.length===8)break;}
   const fresh=await findBranch(selector);if(!fresh)return null;
   return {restaurant:project(fresh),offers,nextOffset:scanned<rows.rows.length&&offset+scanned<=5000?offset+scanned:null};
  }
 };
}
