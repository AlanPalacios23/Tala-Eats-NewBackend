/** RC20 authenticated, private branch overview. Reads canonical M6 data;
 * no duplicate inventory, no sales/finance metrics, no dispatch or writes.
 * Store-wide owner/manager membership only, not branch-specific staff ACL.
 */
import type {Pool} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {tx,access} from '../../restaurants/src/db.js';
import {IntegrationError,validUuid} from '../src/events.js';
const fail=(code:string):never=>{throw new IntegrationError(code);};
type Row={id:string;branch_name:string;city:string;version:number;is_active:boolean;
 pickup_enabled:boolean;delivery_enabled:boolean;prep_minutes:number;parallel_prep_slots:number;
 schedule_open:boolean;exception_closed:boolean;enabled_variants:number;disabled_variants:number;
 physical_in_stock:number;physical_sold_out:number;physical_low_stock:number;
 shared_tracked:number;shared_sold_out:number;untracked:number};
export async function readCreceBranchOverviewLab(config:{
 usersPool:Pool;restaurantsPool:Pool;usersPasswordPepper:Buffer
},input:{sessionToken:string;storeId:string;limit?:number;afterBranchId?:string}){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')return fail('M11_CRECE_COMMERCIAL_DISABLED');
 const storeId=validUuid(input.storeId),cursor=input.afterBranchId===undefined?null:validUuid(input.afterBranchId);
 const limit=input.limit??25;
 if(!Number.isSafeInteger(limit)||limit<1||limit>50)return fail('M11_CRECE_PAGE_LIMIT_INVALID');
 if(!Buffer.isBuffer(config.usersPasswordPepper)||config.usersPasswordPepper.length<32)
  return fail('M11_CRECE_CONFIG_INVALID');
 const [users,restaurants]=await Promise.all([config.usersPool.query<{db:string}>('SELECT current_database() AS db'),
  config.restaurantsPool.query<{db:string}>('SELECT current_database() AS db')]);
 if(users.rows[0]?.db!=='tala_users_v2_test'||restaurants.rows[0]?.db!=='tala_restaurants_v2_test')
  return fail('M11_CRECE_LAB_ONLY');
 const auth=await requireLabAccountRole(config.usersPool,{
  sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['merchant']
 }).catch(()=>null);
 if(!auth)return fail('M11_CRECE_SESSION_OR_ROLE_DENIED');
 const actor=validUuid(auth.userId);
 return tx(config.restaurantsPool,async c=>{
  // M4 session and M6 membership belong to separate databases. Recheck
  // the membership within the dashboard statement as well.
  const membership=await access(c,storeId,actor,['owner','manager']).catch(()=>null);
  if(!membership)return fail('M11_CRECE_BRANCH_ACCESS_DENIED');
  if(cursor){
   const found=await c.query('SELECT id FROM tala_restaurants_v2.branches WHERE store_id=$1 AND id=$2',[storeId,cursor]);
   if(found.rowCount!==1)return fail('M11_CRECE_BRANCH_CURSOR_INVALID');
  }
  const checkedAt=new Date().toISOString();
  const rows=await c.query<Row>(
   'WITH page AS (SELECT b.* FROM tala_restaurants_v2.branches b WHERE b.store_id=$1::uuid '+
   'AND EXISTS(SELECT 1 FROM tala_restaurants_v2.store_staff m WHERE m.store_id=b.store_id AND m.actor_id=$5::uuid AND m.role IN (\'owner\',\'manager\')) '+
   'AND ($2::uuid IS NULL OR b.id>$2::uuid) ORDER BY b.id LIMIT $3) '+
   'SELECT b.id,b.branch_name,b.city,b.version,b.is_active,b.pickup_enabled,b.delivery_enabled,b.prep_minutes,b.parallel_prep_slots,'+
   'tala_restaurants_v2.is_branch_scheduled_open(b.id,$4::timestamptz) AS schedule_open,'+
   'EXISTS(SELECT 1 FROM tala_restaurants_v2.branch_closures e WHERE e.branch_id=b.id AND e.store_id=b.store_id '+
   'AND e.cancelled_at IS NULL AND e.starts_at<=$4::timestamptz AND e.ends_at>$4::timestamptz) AS exception_closed, counts.* '+
   'FROM page b CROSS JOIN LATERAL (SELECT '+
   'count(*) FILTER(WHERE enabled)::int AS enabled_variants,count(*) FILTER(WHERE NOT enabled)::int AS disabled_variants,'+
   'count(*) FILTER(WHERE enabled AND physical AND quantity>0)::int AS physical_in_stock,'+
   'count(*) FILTER(WHERE enabled AND physical AND quantity=0)::int AS physical_sold_out,'+
   'count(*) FILTER(WHERE enabled AND physical AND quantity BETWEEN 1 AND 5)::int AS physical_low_stock,'+
   'count(*) FILTER(WHERE enabled AND shared)::int AS shared_tracked,'+
   'count(*) FILTER(WHERE enabled AND shared AND quantity=0)::int AS shared_sold_out,'+
   'count(*) FILTER(WHERE enabled AND NOT tracked)::int AS untracked FROM ('+
   'SELECT coalesce(ctrl.enabled,true) AS enabled,v.track_stock AS tracked,'+
   '(v.track_stock AND v.branch_stock_enabled) AS physical,(v.track_stock AND NOT v.branch_stock_enabled) AS shared,'+
   'CASE WHEN v.branch_stock_enabled THEN coalesce(bs.quantity,0) ELSE v.stock_quantity END AS quantity '+
   'FROM tala_restaurants_v2.variants v JOIN tala_restaurants_v2.products p ON p.id=v.product_id AND p.store_id=v.store_id '+
   'LEFT JOIN tala_restaurants_v2.branch_variant_controls ctrl ON ctrl.store_id=v.store_id AND ctrl.branch_id=b.id AND ctrl.variant_id=v.id '+
   'LEFT JOIN tala_restaurants_v2.branch_stock bs ON bs.store_id=v.store_id AND bs.branch_id=b.id AND bs.variant_id=v.id '+
   'WHERE v.store_id=b.store_id AND v.is_active AND p.is_active AND p.archived_at IS NULL) v) counts ORDER BY b.id',
   [storeId,cursor,limit+1,checkedAt,actor]);
  const visible=rows.rows.slice(0,limit);
  return Object.freeze({storeId,role:membership.role,checkedAt,timeZone:'America/Mexico_City' as const,
   nextCursor:rows.rows.length>limit?visible.at(-1)!.id:null,
   branches:visible.map(b=>{
    const open=membership.status==='ready'&&b.is_active&&b.schedule_open&&!b.exception_closed;
    return Object.freeze({branchId:b.id,name:b.branch_name,city:b.city,version:b.version,
     active:b.is_active,open,pickupAvailable:open&&b.pickup_enabled,deliveryAvailable:open&&b.delivery_enabled,
     reason:membership.status!=='ready'?'STORE_NOT_READY':!b.is_active?'BRANCH_PAUSED':
      b.exception_closed?'EXCEPTIONAL_CLOSURE':!b.schedule_open?'OUTSIDE_HOURS':'OPEN',
     prepMinutes:b.prep_minutes,configuredParallelSlots:b.parallel_prep_slots,
     catalog:{enabledVariants:b.enabled_variants,disabledVariants:b.disabled_variants,
      physicalInStock:b.physical_in_stock,physicalSoldOut:b.physical_sold_out,physicalLowStock:b.physical_low_stock,
      sharedTracked:b.shared_tracked,sharedSoldOut:b.shared_sold_out,untracked:b.untracked}
    });
   }),lowStockThreshold:5,sharedStockIsNotAdditive:true as const,
   capacityConfirmed:false as const,commercialReady:false as const,financialWrites:false as const});
 },true);
}
