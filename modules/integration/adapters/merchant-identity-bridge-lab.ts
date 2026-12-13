/** RC25A: private merchant identity bridge. Dual session custody at enrollment;
 * subsequent M4-only read authorization resolves existing M1 membership and M6
 * ownership, never creates them. No production session exchange or mutation.
 */
import type {Pool,PoolClient} from 'pg';
import {readAuthenticatedProfile,requireLabAccountRole} from '../../users/src/auth.js';
import {resolveSession} from '../../../src/modules/orders/lab-auth.js';
import {attestCashMerchantRemittance} from '../../../src/modules/orders/cash-remittance.js';
import {OrderServiceError} from '../../../src/modules/orders/checkout.js';
import {advanceMerchantOrder,MerchantOrderError,type MerchantOrderAction} from '../../../src/modules/orders/merchant-orders.js';
import {completeDineInServiceLab} from '../m1-extension/dine-in-service.js';
import {readStore} from '../../restaurants/src/stores.js';
import {IntegrationError,validUuid} from '../src/events.js';
type Config={usersPool:Pool;ordersPool:Pool;restaurantsPool:Pool;integrationPool:Pool;usersPasswordPepper:Buffer};
type Scope={storeId:string;branchId:string};
const fail=(code:string):never=>{throw new IntegrationError(code);};
const flags={commercialReady:false as const,mutationAuthorized:false as const,sessionIssued:false as const};
function guard(){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')fail('M11_COMMERCIAL_DISABLED');
}
async function verifyConfig(config:Config){
 guard();
 if(!Buffer.isBuffer(config.usersPasswordPepper)||config.usersPasswordPepper.length<32)fail('M11_AUTH_CONFIGURATION_INVALID');
 const dbs:[Pool,string][]=[[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],
  [config.restaurantsPool,'tala_restaurants_v2_test'],[config.integrationPool,'tala_integration_v2_test']];
 const checks=await Promise.all(dbs.map(async([pool,name])=>(await pool.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db===name));
 if(!checks.every(Boolean))fail('M11_LAB_ONLY');
}
async function tx<T>(config:Config,fn:(c:PoolClient)=>Promise<T>){
 guard();const c=await config.integrationPool.connect();
 try{
  await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='12000ms'");await c.query("SET LOCAL lock_timeout='3000ms'");
  if((await c.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!=='tala_integration_v2_test')fail('M11_LAB_ONLY');
  const result=await fn(c);await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
async function merchant(config:Config,sessionToken:string){
 const auth=await requireLabAccountRole(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,allowedRoles:['merchant']}).catch(()=>null);
 return auth?validUuid(auth.userId):fail('M11_MERCHANT_SESSION_REQUIRED');
}
async function lock(c:PoolClient,id:string){
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['commercial.merchant.identity|'+id]);
}
async function linked(c:PoolClient,id:string){
 return (await c.query<{m1_merchant_id:string;revoked:boolean}>(
  'SELECT l.m1_merchant_id,EXISTS(SELECT 1 FROM tala_integration_v2.merchant_identity_revocations r WHERE r.m4_user_id=l.m4_user_id) AS revoked FROM tala_integration_v2.merchant_identity_links l WHERE l.m4_user_id=$1',[id])).rows[0];
}
async function verifyScope(config:Config,c:PoolClient,m4:string,m1:string,input:Scope){
 const storeId=validUuid(input.storeId),branchId=validUuid(input.branchId);
 const store=await readStore(config.restaurantsPool,{actorId:m4},storeId).catch(()=>null);
 if(store?.store.owner_id!==m4)return fail('M11_MERCHANT_OWNER_REQUIRED');
 const branch=await config.restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.branches WHERE id=$1 AND store_id=$2',[branchId,storeId]);
 if(!branch.rowCount)return fail('M11_MERCHANT_BRANCH_NOT_LINKED');
 const link=(await c.query<{m1_restaurant_id:string}>('SELECT m1_restaurant_id FROM tala_integration_v2.branch_catalog_links WHERE m6_store_id=$1 AND m6_branch_id=$2',[storeId,branchId])).rows[0];
 if(!link)return fail('M11_MERCHANT_BRANCH_NOT_LINKED');
 const membership=await config.ordersPool.query<{ok:boolean}>(
  "SELECT EXISTS(SELECT 1 FROM tala_core_v2.accounts a JOIN tala_core_v2.restaurant_memberships m ON m.member_id=a.id JOIN tala_core_v2.restaurants r ON r.id=m.restaurant_id WHERE a.id=$1 AND a.role='merchant' AND a.is_active AND m.is_active AND r.id=$2) AS ok",
  [m1,link.m1_restaurant_id]);
 if(membership.rows[0]?.ok!==true)return fail('M11_MERCHANT_MEMBERSHIP_REQUIRED');
 return {storeId,branchId,m1RestaurantId:link.m1_restaurant_id};
}
type OrderRow={id:string;status:string;version:string;fulfillment:string;payment_method:string;payment_status:string;currency:string;total_minor:string;created_at:Date};
type OrderCursor={createdAt:string;orderId:string};
const orderFields='o.id,o.status,o.version::text,o.fulfillment,o.payment_method,o.payment_status,o.currency,o.total_minor::text,o.created_at';
const activeMembership="EXISTS(SELECT 1 FROM tala_core_v2.restaurant_memberships m JOIN tala_core_v2.accounts a ON a.id=m.member_id WHERE m.restaurant_id=o.restaurant_id AND m.member_id=$2 AND m.is_active AND a.is_active AND a.role='merchant')";
function orderProjection(r:OrderRow){
 return {orderId:r.id,status:r.status,version:r.version,fulfillment:r.fulfillment,paymentMethod:r.payment_method,
  paymentStatus:r.payment_status,currency:r.currency,totalMinor:r.total_minor,createdAt:new Date(r.created_at).toISOString()};
}
async function withReadScope<T>(config:Config,input:Scope&{sessionToken:string},fn:(scope:Scope&{m1RestaurantId:string},m1:string,c:PoolClient)=>Promise<T>){
 await verifyConfig(config);const m4=await merchant(config,input.sessionToken);
 return tx(config,async c=>{
  await lock(c,m4);
  const binding=await linked(c,m4);
  if(!binding)return fail('M11_IDENTITY_LINK_NOT_FOUND');
  if(binding.revoked)return fail('M11_IDENTITY_LINK_REVOKED');
  const scope=await verifyScope(config,c,m4,binding.m1_merchant_id,input);
  return fn(scope,binding.m1_merchant_id,c);
 });
}
export function createMerchantIdentityBridgeLab(config:Config){
 guard();
 return Object.freeze({
  link:async(input:Scope&{m4SessionToken:string;m1SessionToken:string})=>{
   await verifyConfig(config);
   const m4=await merchant(config,input.m4SessionToken);
   const [profile,m1]=await Promise.all([readAuthenticatedProfile(config.usersPool,{sessionToken:input.m4SessionToken,secret:config.usersPasswordPepper}).catch(()=>null),
    resolveSession(config.ordersPool,input.m1SessionToken).catch(()=>null)]);
   if(!profile||profile.id!==m4||!m1||m1.role!=='merchant')return fail('M11_MERCHANT_DUAL_SESSION_REQUIRED');
   if(profile.email.toLowerCase().trim()!==m1.email.toLowerCase().trim())return fail('M11_IDENTITY_EMAIL_MISMATCH');
   const id=validUuid(m1.id);
   return tx(config,async c=>{
    await lock(c,m4);
    const prior=await linked(c,m4);
    if(prior?.revoked)return fail('M11_IDENTITY_LINK_REVOKED');
    if(prior&&prior.m1_merchant_id!==id)return fail('M11_IDENTITY_LINK_CONFLICT');
    const scope=await verifyScope(config,c,m4,id,input);
    if(prior)return {linked:true as const,replayed:true,...scope,...flags};
    const inserted=await c.query('INSERT INTO tala_integration_v2.merchant_identity_links (m4_user_id,m1_merchant_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[m4,id]);
    if(inserted.rowCount!==1)return fail('M11_IDENTITY_LINK_CONFLICT');
    return {linked:true as const,replayed:false,...scope,...flags};
   });
  },
  resolveReadScope:async(input:Scope&{sessionToken:string})=>{
   await verifyConfig(config);const m4=await merchant(config,input.sessionToken);
   return tx(config,async c=>{
    await lock(c,m4);
    const binding=await linked(c,m4);
    if(!binding)return fail('M11_IDENTITY_LINK_NOT_FOUND');
    if(binding.revoked)return fail('M11_IDENTITY_LINK_REVOKED');
    const scope=await verifyScope(config,c,m4,binding.m1_merchant_id,input);
    return {authorizedReadScope:true as const,...scope,...flags};
   });
  },
  /** Exact branch, deterministic descending time/id cursor, never arbitrary actor IDs. */
  listOrders:async(input:Scope&{sessionToken:string;limit?:number;cursor?:OrderCursor})=>{
   const limit=input.limit??25;
   if(!Number.isSafeInteger(limit)||limit<1||limit>50)return fail('M11_MERCHANT_PAGE_LIMIT_INVALID');
   const cursor=input.cursor;
   if(cursor!==undefined&&(!cursor||typeof cursor.createdAt!=='string'||!Number.isFinite(Date.parse(cursor.createdAt))||
       new Date(cursor.createdAt).toISOString()!==cursor.createdAt))return fail('M11_MERCHANT_CURSOR_INVALID');
   const cursorId=cursor?validUuid(cursor.orderId):null;
   return withReadScope(config,input,async(scope,m1)=>{
    const c=await config.ordersPool.connect();
    try{
     await c.query('BEGIN READ ONLY');await c.query("SET LOCAL statement_timeout='12000ms'");
     if((await c.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!=='tala_core_v2_test')return fail('M11_LAB_ONLY');
     if(cursor){
      const found=await c.query('SELECT 1 FROM tala_core_v2.orders o WHERE o.restaurant_id=$1 AND '+activeMembership+
       " AND o.id=$3 AND date_trunc('milliseconds',o.created_at)=$4::timestamptz",[scope.m1RestaurantId,m1,cursorId,cursor.createdAt]);
      if(!found.rowCount)return fail('M11_MERCHANT_CURSOR_INVALID');
     }
     const rows=await c.query<OrderRow>('SELECT '+orderFields+' FROM tala_core_v2.orders o WHERE o.restaurant_id=$1 AND '+activeMembership+
      " AND ($3::timestamptz IS NULL OR (date_trunc('milliseconds',o.created_at),o.id)<($3::timestamptz,$4::uuid)) ORDER BY date_trunc('milliseconds',o.created_at) DESC,o.id DESC LIMIT $5",
      [scope.m1RestaurantId,m1,cursor?.createdAt??null,cursorId,limit+1]);
     await c.query('COMMIT');
     const page=rows.rows.slice(0,limit),last=page.at(-1);
     return {storeId:scope.storeId,branchId:scope.branchId,orders:page.map(orderProjection),
      nextCursor:rows.rows.length>limit&&last?{createdAt:new Date(last.created_at).toISOString(),orderId:last.id}:null,
      snapshotComplete:false as const,...flags};
    }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
   });
  },
  readOrder:async(input:Scope&{sessionToken:string;orderId:string})=>{
   const id=validUuid(input.orderId);
   return withReadScope(config,input,async(scope,m1)=>{
    const c=await config.ordersPool.connect();
    try{
     await c.query('BEGIN READ ONLY');await c.query("SET LOCAL statement_timeout='12000ms'");
     if((await c.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!=='tala_core_v2_test')return fail('M11_LAB_ONLY');
     const r=(await c.query<OrderRow&{lines:{name:string;quantity:number;unitMinor:string}[];history:{from:string|null;to:string;occurredAt:string}[]}>(
      'SELECT '+orderFields+',COALESCE((SELECT jsonb_agg(jsonb_build_object('+
      "'name',l.product_name_snapshot,'quantity',l.quantity,'unitMinor',l.unit_minor::text) ORDER BY l.line_number) FROM tala_core_v2.order_lines l WHERE l.order_id=o.id),'[]'::jsonb) AS lines,"+
      "COALESCE((SELECT jsonb_agg(jsonb_build_object('from',e.previous_status,'to',e.new_status,'occurredAt',e.occurred_at) ORDER BY e.id) FROM tala_core_v2.order_events e WHERE e.order_id=o.id AND e.previous_status IS DISTINCT FROM e.new_status),'[]'::jsonb) AS history "+
      'FROM tala_core_v2.orders o WHERE o.restaurant_id=$1 AND '+activeMembership+' AND o.id=$3',[scope.m1RestaurantId,m1,id])).rows[0];
     if(!r)return fail('M11_MERCHANT_ORDER_NOT_FOUND');
     await c.query('COMMIT');
     return {storeId:scope.storeId,branchId:scope.branchId,order:orderProjection(r),lines:r.lines,history:r.history,...flags};
    }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
   });
  },
  /** Dine-in kitchen projection: exact frozen M1 branch/table context.
   * Only paid active orders, no buyer/payment credentials or financial details.
   * Reuses the merchant identity and membership lock, never creates a queue DB. */
  listDineInKitchenOrders:async(input:Scope&{sessionToken:string;limit?:number;afterOrderId?:string;orderId?:string})=>{
   if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_KITCHEN_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_KITCHEN_ONLY')return fail('DINE_IN_KITCHEN_DISABLED');
   const after=input.afterOrderId===undefined?null:validUuid(input.afterOrderId),only=input.orderId===undefined?null:validUuid(input.orderId);
   if(after&&only)return fail('M11_MERCHANT_CURSOR_INVALID');
   const limit=input.limit??25;
   if(!Number.isSafeInteger(limit)||limit<1||limit>50)return fail('M11_MERCHANT_PAGE_LIMIT_INVALID');
   return withReadScope(config,input,async(scope,m1)=>{
    const c=await config.ordersPool.connect();
    try{
     await c.query('BEGIN READ ONLY');await c.query("SET LOCAL statement_timeout='5000ms'");
     const target=(await c.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
     if(target?.name!=='tala_core_v2_test'||target.local!==true)return fail('M11_LAB_ONLY');
     if(after){
      const cursor=await c.query(`SELECT 1 FROM tala_core_v2.orders o WHERE o.restaurant_id=$1 AND `+activeMembership+` AND o.dine_in_store_id=$3 AND o.dine_in_branch_id=$4 AND o.fulfillment='dine_in' AND o.id=$5`,[scope.m1RestaurantId,m1,scope.storeId,scope.branchId,after]);
      if(cursor.rowCount!==1)return fail('M11_MERCHANT_CURSOR_INVALID');
     }
     const rows=await c.query<{id:string;status:string;version:string;table_id:string;session_id:string;created_at:Date;lines:{name:string;quantity:number;modifierLabels?:string[]}[]}>(`
      SELECT o.id,o.status,o.version::text,o.dine_in_table_id AS table_id,o.dine_in_session_id AS session_id,o.created_at,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('name',l.product_name_snapshot,'quantity',l.quantity) ||
        CASE WHEN jsonb_typeof(o.price_snapshot->'lines'->(l.line_number-1)->'modifierLabels')='array'
         THEN jsonb_build_object('modifierLabels',o.price_snapshot->'lines'->(l.line_number-1)->'modifierLabels') ELSE '{}'::jsonb END ORDER BY l.line_number)
        FROM tala_core_v2.order_lines l WHERE l.order_id=o.id),'[]'::jsonb) AS lines
      FROM tala_core_v2.orders o WHERE o.restaurant_id=$1 AND `+activeMembership+`
       AND o.dine_in_store_id=$3 AND o.dine_in_branch_id=$4 AND o.fulfillment='dine_in'
       AND o.payment_method='stripe' AND o.payment_status='paid' AND o.status IN ('received','confirmed','preparing','ready')
      AND ($6::uuid IS NULL OR (o.created_at,o.id)>(SELECT a.created_at,a.id FROM tala_core_v2.orders a WHERE a.id=$6))
       AND ($7::uuid IS NULL OR o.id=$7)
       ORDER BY o.created_at,o.id LIMIT $5`,[scope.m1RestaurantId,m1,scope.storeId,scope.branchId,limit+1,after,only]);
     await c.query('COMMIT');
     return {storeId:scope.storeId,branchId:scope.branchId,
      orders:rows.rows.slice(0,limit).map(r=>({orderId:r.id,status:r.status,version:r.version,tableId:r.table_id,sessionId:r.session_id,createdAt:new Date(r.created_at).toISOString(),lines:r.lines})),
      nextOrderCursor:rows.rows.length>limit?rows.rows[limit-1]!.id:null,truncated:rows.rows.length>limit,...flags,testOnly:true as const};
    }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
   });
  },
  /** Dine-in only: hold M11 merchant identity and active visit locks until
   * the existing transactional M1 command commits. No PIN or driver needed. */
  advanceDineInKitchenOrder:async(input:Scope&{sessionToken:string;orderId:string;tableId:string;sessionId:string;operationId:string;expectedVersion:string;target:MerchantOrderAction|'delivered'})=>{
   if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_KITCHEN_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_KITCHEN_ONLY')return fail('DINE_IN_KITCHEN_DISABLED');
   const id=validUuid(input.orderId),op=validUuid(input.operationId),tableId=validUuid(input.tableId),sessionId=validUuid(input.sessionId);
   if(typeof input.expectedVersion!=='string'||!/^[1-9]\d{0,18}$/.test(input.expectedVersion)||BigInt(input.expectedVersion)>9223372036854775806n||!['confirmed','preparing','ready','delivered'].includes(input.target))return fail('M11_MERCHANT_COMMAND_INVALID');
   return withReadScope(config,input,async(scope,m1,db)=>{
    const checks=await Promise.all([config.usersPool,config.restaurantsPool,config.ordersPool,db].map(async p=>(await p.query<{local:boolean}>("SELECT inet_server_addr()=inet '127.0.0.1' AS local")).rows[0]?.local===true));
    if(!checks.every(Boolean))return fail('M11_LAB_ONLY');
    const table=(await db.query('SELECT 1 FROM tala_integration_v2.dine_in_tables WHERE id=$1 AND store_id=$2 AND branch_id=$3 AND enabled FOR SHARE',[tableId,scope.storeId,scope.branchId]));
    if(table.rowCount!==1)return fail('DINE_IN_KITCHEN_VISIT_UNAVAILABLE');
    const visit=await db.query('SELECT 1 FROM tala_integration_v2.dine_in_sessions WHERE id=$1 AND table_id=$2 AND store_id=$3 AND branch_id=$4 AND closed_at IS NULL FOR SHARE',[sessionId,tableId,scope.storeId,scope.branchId]);
    if(visit.rowCount!==1)return fail('DINE_IN_KITCHEN_VISIT_UNAVAILABLE');
    const found=await config.ordersPool.query('SELECT 1 FROM tala_core_v2.orders o WHERE o.restaurant_id=$1 AND '+activeMembership+' AND o.id=$3 AND o.fulfillment=\'dine_in\' AND o.dine_in_store_id=$4 AND o.dine_in_branch_id=$5 AND o.dine_in_table_id=$6 AND o.dine_in_session_id=$7',[scope.m1RestaurantId,m1,id,scope.storeId,scope.branchId,tableId,sessionId]);
    if(!found.rowCount)return fail('M11_MERCHANT_ORDER_NOT_FOUND');
    try{
     const command={orderId:id,actorId:m1,commandKey:op,expectedVersion:BigInt(input.expectedVersion)};
     const result=input.target==='delivered'?await completeDineInServiceLab(config.ordersPool,{...command,dineInContext:{storeId:scope.storeId,branchId:scope.branchId,tableId,sessionId}}):await advanceMerchantOrder(config.ordersPool,{...command,target:input.target});
     return {orderId:result.orderId,status:result.status,version:String(result.version),replayed:result.replayed,tableId,sessionId,commercialReady:false as const,testOnly:true as const,financialWrites:false as const};
    }catch(e){if(e instanceof MerchantOrderError)throw new IntegrationError('M11_MERCHANT_'+e.code);throw e;}
   });
  },
  /** LAB-only kitchen action. M1 remains sole owner of state/event/outbox writes.
   * The M11 binding lock is held until M1 returns. Cross-database checks
   * do not replace a future M1 transaction-bound account and branch guard.
   */
  advanceKitchenOrder:async(input:Scope&{sessionToken:string;orderId:string;operationId:string;expectedVersion:string;target:MerchantOrderAction})=>{
   const id=validUuid(input.orderId),op=validUuid(input.operationId);
   if(typeof input.expectedVersion!=='string'||!/^[1-9]\d{0,18}$/.test(input.expectedVersion)||
      BigInt(input.expectedVersion)>9223372036854775806n||!['confirmed','preparing','ready'].includes(input.target))
    return fail('M11_MERCHANT_COMMAND_INVALID');
   return withReadScope(config,input,async(scope,m1)=>{
    // Exact branch and active M1 account + membership must be present
    // immediately before invoking the existing transactional M1 service.
    const found=await config.ordersPool.query<{fulfillment:string}>('SELECT o.fulfillment FROM tala_core_v2.orders o WHERE o.restaurant_id=$1 AND '+activeMembership+' AND o.id=$3',[scope.m1RestaurantId,m1,id]);
    if(!found.rowCount)return fail('M11_MERCHANT_ORDER_NOT_FOUND');
    if(found.rows[0]?.fulfillment==='dine_in')return fail('M11_MERCHANT_DINE_IN_SCOPE_REQUIRED');
    let result;
    try{
     result=await advanceMerchantOrder(config.ordersPool,{orderId:id,actorId:m1,commandKey:op,
      expectedVersion:BigInt(input.expectedVersion),target:input.target});
    }catch(e){
     if(e instanceof MerchantOrderError)throw new IntegrationError('M11_MERCHANT_'+e.code);
     throw e;
    }
    return {storeId:scope.storeId,branchId:scope.branchId,orderId:result.orderId,status:result.status,
     version:String(result.version),replayed:result.replayed,commercialReady:false as const,
     sessionIssued:false as const,financialWrites:false as const,dispatchConfirmed:false as const};
   });
  },
  attestMerchantCashReceipt:async(input:Scope&{sessionToken:string;orderId:string;operationId:string;amountMinor:string})=>{
   const orderId=validUuid(input.orderId),op=validUuid(input.operationId);
   return withReadScope(config,input,async(scope,m1)=>{
    try{return {...await attestCashMerchantRemittance(config.ordersPool,{orderId,actorId:m1,operationId:op,
     amountMinor:input.amountMinor,role:'merchant',restaurantId:scope.m1RestaurantId}),commercialReady:false as const};}
    catch(e){if(e instanceof OrderServiceError)throw new IntegrationError('M11_MERCHANT_'+e.code);throw e;}
   });
  },
  revoke:async(input:{sessionToken:string;operationId:string})=>{
   await verifyConfig(config);const m4=await merchant(config,input.sessionToken),op=validUuid(input.operationId);
   return tx(config,async c=>{
    await lock(c,m4);
    const binding=await linked(c,m4);
    if(!binding)return fail('M11_IDENTITY_LINK_NOT_FOUND');
    if(binding.revoked){
     const old=(await c.query<{operation_id:string}>('SELECT operation_id FROM tala_integration_v2.merchant_identity_revocations WHERE m4_user_id=$1',[m4])).rows[0];
     if(old?.operation_id!==op)return fail('M11_IDENTITY_LINK_REVOKED');
     return {revoked:true as const,replayed:true,...flags};
    }
    const ins=await c.query('INSERT INTO tala_integration_v2.merchant_identity_revocations (m4_user_id,operation_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[m4,op]);
    if(ins.rowCount!==1)return fail('M11_IDENTITY_LINK_CONFLICT');
    return {revoked:true as const,replayed:false,...flags};
   });
  }
 });
}
