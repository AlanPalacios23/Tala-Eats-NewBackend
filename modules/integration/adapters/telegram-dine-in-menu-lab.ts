/** Read-only native dine-in menu. No pickup requirement, no cross-branch
 * search, no mutations. Actor is the existing M4 session, not chat text. */
import type {Pool} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {readOfferSnapshot} from '../../restaurants/src/catalog.js';
import {RestaurantError} from '../../restaurants/src/domain.js';
import type {FoodCatalogPort,FoodOffer,OfferRef} from '../../../src/modules/whatsapp/food-catalog.ts';
import {resolveLinkedBuyer,previewLinkedDineInQuote,type LinkedCartLine,type CatalogLabConfig} from './catalog-checkout-lab.js';
import {createTelegramCatalogPresentationLab,createLocalCatalogPhotoReader} from './telegram-catalog-presentation-lab.js';
import {IntegrationError} from '../src/events.js';
type Visit={sessionId:string;storeId:string;branchId:string;label:string;version:number};
const deny=(code:string):never=>{throw new IntegrationError(code);};
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_DINE_IN_MENU_APPROVAL!=='I_APPROVE_ISOLATED_TELEGRAM_DINE_IN_MENU_ONLY')deny('DINE_IN_MENU_DISABLED');
}
async function db(pool:Pool,name:string){
 const r=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(r?.db!==name||r.local!==true)deny('DINE_IN_DB_ONLY');
}
export function createTelegramDineInMenuLab(config:CatalogLabConfig,photoReader?:Awaited<ReturnType<typeof createLocalCatalogPhotoReader>>){
 async function active(token:string):Promise<Visit>{
  guard();
  await Promise.all([db(config.integrationPool,'tala_integration_v2_test'),db(config.usersPool,'tala_users_v2_test'),db(config.ordersPool,'tala_core_v2_test'),db(config.restaurantsPool,'tala_restaurants_v2_test')]);
  const actor=await requireLabAccountRole(config.usersPool,{sessionToken:token,secret:config.usersPasswordPepper,allowedRoles:['customer']});
  const c=await config.integrationPool.connect();
  try{
   await resolveLinkedBuyer(config,token,c);
   const rows=(await c.query<Visit>(`SELECT s.id AS "sessionId",s.store_id AS "storeId",s.branch_id AS "branchId",t.label,s.version
    FROM tala_integration_v2.dine_in_participants p JOIN tala_integration_v2.dine_in_sessions s ON s.id=p.session_id
    JOIN tala_integration_v2.dine_in_tables t ON t.id=s.table_id AND t.store_id=s.store_id AND t.branch_id=s.branch_id
    WHERE p.customer_id=$1 AND s.closed_at IS NULL AND t.enabled ORDER BY s.id LIMIT 2`,[actor.userId])).rows;
   if(rows.length!==1)return deny(rows.length?'DINE_IN_MENU_MULTIPLE_VISITS':'DINE_IN_MENU_VISIT_REQUIRED');
   return rows[0]!;
  }finally{c.release();}
 }
 return Object.freeze({
  async forCustomer(token:string){
   const visit=await active(token);
   async function assertVisit(){
    const current=await active(token);
    if(JSON.stringify(current)!==JSON.stringify(visit))deny('DINE_IN_MENU_VISIT_CHANGED');
   }
   const names=async()=>(await config.restaurantsPool.query<{storeName:string;branchName:string}>(
    `SELECT s.display_name AS "storeName",b.branch_name AS "branchName" FROM tala_restaurants_v2.stores s
     JOIN tala_restaurants_v2.branches b ON b.store_id=s.id WHERE s.id=$1 AND b.id=$2 AND s.kind='restaurant' AND s.status='ready' AND b.is_active`,[visit.storeId,visit.branchId])).rows[0];
   const read=async(ref:OfferRef):Promise<FoodOffer|null>=>{
    await assertVisit();
    if(ref.storeId!==visit.storeId||ref.branchId!==visit.branchId)return null;
    const branch=await names();if(!branch)return null;
    try{
     const o=await readOfferSnapshot(config.restaurantsPool,ref);
     if(!o.available)return null;
     await assertVisit();
     return {storeId:o.store_id,branchId:o.branch_id,variantId:o.variant_id,...branch,name:o.product_name,label:o.variant_label,priceMinor:o.price_cents,version:o.variant_version,stock:o.stock_quantity,tracked:o.track_stock};
    }catch(e){if(e instanceof RestaurantError&&e.code==='M6_OFFER_UNAVAILABLE')return null;throw e;}
   };
   async function page(query='',offset=0,sort:'category'|'price'='category'){
    await assertVisit();
    if(typeof query!=='string'||query.length>80||!Number.isSafeInteger(offset)||offset<0||offset>5000||!['category','price'].includes(sort))return deny('DINE_IN_MENU_QUERY_INVALID');
    const q=query.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().replace(/\s+/g,' ');
    if(q&&!/^[a-z0-9 ,'-]{2,80}$/.test(q))return deny('DINE_IN_MENU_QUERY_INVALID');
    const branch=await names();if(!branch)return deny('DINE_IN_MENU_BRANCH_UNAVAILABLE');
    const rows=(await config.restaurantsPool.query<{variantId:string}>(`SELECT v.id AS "variantId" FROM tala_restaurants_v2.variants v
     JOIN tala_restaurants_v2.products p ON p.id=v.product_id AND p.store_id=v.store_id
     WHERE v.store_id=$1 AND v.is_active AND p.is_active AND p.archived_at IS NULL
     AND ($2='' OR position($2 in translate(lower(p.name||' '||p.category||' '||v.label),'áéíóúüñ','aeiouun'))>0)
     ORDER BY CASE WHEN $4='price' THEN v.price_cents END ASC,p.category,p.name,p.id,v.label,v.id LIMIT 41 OFFSET $3`,[visit.storeId,q,offset,sort])).rows;
    const offers:FoodOffer[]=[];let scanned=0;
    for(const row of rows.slice(0,40)){
     scanned++;const offer=await read({storeId:visit.storeId,branchId:visit.branchId,variantId:row.variantId});
     if(offer)offers.push(offer);if(offers.length===6)break;
    }
    await assertVisit();
    return {restaurant:branch,table:visit.label,offers,nextOffset:scanned<rows.length&&offset+scanned<=5000?offset+scanned:null};
   }
   const base:FoodCatalogPort={read,search:async q=>(await page(q)).offers,discover:async()=>{await assertVisit();const n=await names();return n?[{name:n.storeName,branchName:n.branchName}]:[];}};
   const quoteCombination=async(lines:LinkedCartLine[])=>{await assertVisit();const quote=await previewLinkedDineInQuote(config,{storeId:visit.storeId,branchId:visit.branchId,lines});await assertVisit();return quote;};
   return Object.freeze({...base,page,quoteCombination,present:createTelegramCatalogPresentationLab(config.restaurantsPool,base,photoReader),visit,assertVisit});
  }
 });
}
