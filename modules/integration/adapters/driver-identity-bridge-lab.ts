/** M4 courier <-> M1 approved driver; LAB only. Existing logistics owns writes.
 * No driver ID accepted from clients, no token issuance or commercial settlement.
 */
import type {Pool,PoolClient} from 'pg';
import {readAuthenticatedProfile,requireLabAccountRole} from '../../users/src/auth.js';
import {resolveSession} from '../../../src/modules/orders/lab-auth.js';
import {getDriverLogistics,changeDriverPresence,heartbeatDriver,recordDriverLocation,LogisticsError} from '../../../src/modules/logistics/driver-operations.js';
import {IntegrationError,validUuid} from '../src/events.js';
import {attestCashMerchantRemittance,attestDriverCashRetention} from '../../../src/modules/orders/cash-remittance.js';
import {advanceDelivery,attestCash,finishCashOrder} from '../../../src/modules/orders/handoff.js';
import {OrderServiceError} from '../../../src/modules/orders/checkout.js';
import {listDriverDispatchOffers,acceptDispatchOffer,declineDispatchOffer,DispatchError} from '../../../src/modules/logistics/tala-dispatch-engine.js';
type Config={usersPool:Pool;ordersPool:Pool;integrationPool:Pool;usersPasswordPepper:Buffer};
const fail=(code:string):never=>{throw new IntegrationError(code);};
const flags={commercialReady:false as const,sessionIssued:false as const,financialWrites:false as const,deliveryConfirmed:false as const};
function guard(){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')fail('M11_COMMERCIAL_DISABLED');
}
async function check(config:Config){
 guard();
 if(!Buffer.isBuffer(config.usersPasswordPepper)||config.usersPasswordPepper.length<32)fail('M11_AUTH_CONFIGURATION_INVALID');
 const dbs:[Pool,string][]=[[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test'],[config.integrationPool,'tala_integration_v2_test']];
 if(!(await Promise.all(dbs.map(async([p,n])=>(await p.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db===n))).every(Boolean))fail('M11_LAB_ONLY');
}
async function identity(config:Config,token:string){
 const a=await requireLabAccountRole(config.usersPool,{sessionToken:token,secret:config.usersPasswordPepper,allowedRoles:['courier']}).catch(()=>null);
 return a?validUuid(a.userId):fail('M11_DRIVER_SESSION_REQUIRED');
}
async function tx<T>(config:Config,actor:string,fn:(c:PoolClient)=>Promise<T>){
 guard();const c=await config.integrationPool.connect();
 try{
  await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='12000ms'");await c.query("SET LOCAL lock_timeout='3000ms'");
  if((await c.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!=='tala_integration_v2_test')fail('M11_LAB_ONLY');
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['commercial.driver.identity|'+actor]);
  const v=await fn(c);await c.query('COMMIT');return v;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
async function binding(c:PoolClient,actor:string){
 return (await c.query<{m1_driver_id:string;revoked:boolean}>('SELECT l.m1_driver_id,EXISTS(SELECT 1 FROM tala_integration_v2.driver_identity_revocations r WHERE r.m4_user_id=l.m4_user_id) AS revoked FROM tala_integration_v2.driver_identity_links l WHERE l.m4_user_id=$1',[actor])).rows[0];
}
const active="EXISTS(SELECT 1 FROM tala_core_v2.accounts a JOIN tala_core_v2.driver_profiles p ON p.account_id=a.id WHERE a.id=$1 AND a.role='driver' AND a.is_active AND p.approved)";
async function requireApproved(config:Config,id:string){
 if((await config.ordersPool.query<{ok:boolean}>('SELECT '+active+' AS ok',[id])).rows[0]?.ok!==true)fail('M11_DRIVER_NOT_APPROVED');
}
async function withDriver<T>(config:Config,token:string,fn:(id:string)=>Promise<T>){
 await check(config);const actor=await identity(config,token);
 return tx(config,actor,async c=>{
  const b=await binding(c,actor);
  if(!b)return fail('M11_DRIVER_LINK_NOT_FOUND');
  if(b.revoked)return fail('M11_DRIVER_LINK_REVOKED');
  await requireApproved(config,b.m1_driver_id);
  try{return await fn(b.m1_driver_id);}catch(e){if(e instanceof LogisticsError)throw new IntegrationError('M11_DRIVER_'+e.code);if(e instanceof DispatchError)throw new IntegrationError('M11_DISPATCH_'+e.code);if(e instanceof OrderServiceError)throw new IntegrationError('M11_DRIVER_'+e.code);throw e;}
 });
}
export function createDriverIdentityBridgeLab(config:Config){
 guard();
 return Object.freeze({
  link:async(input:{m4SessionToken:string;m1SessionToken:string})=>{
   await check(config);const actor=await identity(config,input.m4SessionToken);
   const [profile,m1]=await Promise.all([readAuthenticatedProfile(config.usersPool,{sessionToken:input.m4SessionToken,secret:config.usersPasswordPepper}).catch(()=>null),resolveSession(config.ordersPool,input.m1SessionToken).catch(()=>null)]);
   if(!profile||profile.id!==actor||!m1||m1.role!=='driver')return fail('M11_DRIVER_DUAL_SESSION_REQUIRED');
   if(profile.email.toLowerCase().trim()!==m1.email.toLowerCase().trim())return fail('M11_IDENTITY_EMAIL_MISMATCH');
   const id=validUuid(m1.id);
   return tx(config,actor,async c=>{
    const b=await binding(c,actor);
    if(b?.revoked)return fail('M11_DRIVER_LINK_REVOKED');
    if(b&&b.m1_driver_id!==id)return fail('M11_DRIVER_LINK_CONFLICT');
    await requireApproved(config,id);
    if(b)return {linked:true as const,replayed:true,...flags};
    const ins=await c.query('INSERT INTO tala_integration_v2.driver_identity_links (m4_user_id,m1_driver_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[actor,id]);
    if(ins.rowCount!==1)return fail('M11_DRIVER_LINK_CONFLICT');
    return {linked:true as const,replayed:false,...flags};
   });
  },
  readLogistics:async(input:{sessionToken:string})=>withDriver(config,input.sessionToken,async id=>({...await getDriverLogistics(config.ordersPool,id),...flags})),
  listAssigned:async(input:{sessionToken:string})=>withDriver(config,input.sessionToken,async id=>{
   const r=await config.ordersPool.query<{id:string;status:string;version:string;assigned_at:Date}>(
    "SELECT o.id,o.status,o.version::text,d.assigned_at FROM tala_core_v2.order_driver_assignments d JOIN tala_core_v2.orders o ON o.id=d.order_id WHERE d.driver_id=$1 AND "+active+
    " AND o.fulfillment='delivery' AND o.status IN ('assigned','picked_up','on_the_way') ORDER BY d.assigned_at DESC,o.id LIMIT 2",[id]);
   if(r.rows.length>1)return fail('M11_DRIVER_CAPACITY_INCONSISTENT');
   return {orders:r.rows.map(o=>({orderId:o.id,status:o.status,version:o.version,assignedAt:new Date(o.assigned_at).toISOString()})),...flags};
  }),
  changePresence:async(input:{sessionToken:string;online:boolean;operationId:string;expectedVersion:string})=>{
   const op=validUuid(input.operationId);
   if(typeof input.online!=='boolean'||typeof input.expectedVersion!=='string'||!/^[1-9]\d{0,18}$/.test(input.expectedVersion)||BigInt(input.expectedVersion)>9223372036854775806n)return fail('M11_DRIVER_PRESENCE_INVALID');
   return withDriver(config,input.sessionToken,async id=>({...await changeDriverPresence(config.ordersPool,id,{online:input.online,expectedVersion:BigInt(input.expectedVersion),commandKey:op}),...flags}));
  },
  heartbeat:async(input:{sessionToken:string})=>withDriver(config,input.sessionToken,async id=>({...await heartbeatDriver(config.ordersPool,id),...flags})),
  /** Offers belong to the resolved M1 driver; no caller-selected driver ID.
   * Existing M2 engine owns expiry, assignment, locking and idempotency.
   */
  listOffers:async(input:{sessionToken:string})=>withDriver(config,input.sessionToken,async id=>{
   const rows=await listDriverDispatchOffers(config.ordersPool,id);
   const offers=rows.map(row=>({offerId:validUuid(row.offerId),orderId:validUuid(row.orderId),
    restaurantName:String(row.restaurantName),expectedVersion:String(row.expectedVersion),
    expiresAt:new Date(row.expiresAt).toISOString(),paymentMethod:row.paymentMethod==='stripe'?'stripe' as const:'cash' as const}));
   return {offers,assignmentMode:'delivery_lab' as const,...flags};
  }),
  acceptOffer:async(input:{sessionToken:string;offerId:string})=>{
   const offerId=validUuid(input.offerId);
   return withDriver(config,input.sessionToken,async id=>({...await acceptDispatchOffer(config.ordersPool,id,offerId),...flags}));
  },
  declineOffer:async(input:{sessionToken:string;offerId:string})=>{
   const offerId=validUuid(input.offerId);
   return withDriver(config,input.sessionToken,async id=>({...await declineDispatchOffer(config.ordersPool,id,offerId),...flags}));
  },
  /** Destination is disclosed only for the driver's current assigned delivery.
   * Never include buyer identity, payment secrets or handoff PIN.
   */
  readActiveDelivery:async(input:{sessionToken:string;orderId:string})=>{
   const orderId=validUuid(input.orderId);
   return withDriver(config,input.sessionToken,async id=>{
    const row=(await config.ordersPool.query<{id:string;status:string;version:string;restaurant_name:string;delivery_address:string;payment_method:string;total_minor:string}>(
     "SELECT o.id,o.status,o.version::text,r.name AS restaurant_name,o.delivery_address,o.payment_method,o.total_minor::text FROM tala_core_v2.orders o JOIN tala_core_v2.order_driver_assignments d ON d.order_id=o.id JOIN tala_core_v2.restaurants r ON r.id=o.restaurant_id WHERE d.driver_id=$1 AND "+active+
     " AND o.id=$2 AND o.fulfillment='delivery' AND o.status IN ('assigned','picked_up','on_the_way')",[id,orderId])).rows[0];
    if(!row)return fail('M11_DRIVER_ORDER_NOT_FOUND');
    return {orderId:row.id,status:row.status,version:row.version,restaurantName:row.restaurant_name,
     deliveryAddress:row.delivery_address,paymentMethod:row.payment_method,collectMinor:row.payment_method==='cash'?row.total_minor:null,
     currency:'MXN',etaSeconds:null,routeAvailable:false as const,...flags};
   });
  },
  advanceAssignedDelivery:async(input:{sessionToken:string;orderId:string;operationId:string;expectedVersion:string;target:'picked_up'|'on_the_way'})=>{
   const orderId=validUuid(input.orderId),op=validUuid(input.operationId);
   if(typeof input.expectedVersion!=='string'||!/^[1-9]\d{0,18}$/.test(input.expectedVersion)||BigInt(input.expectedVersion)>9223372036854775806n||
      !['picked_up','on_the_way'].includes(input.target))return fail('M11_DRIVER_COMMAND_INVALID');
   return withDriver(config,input.sessionToken,async id=>{
    const result=await advanceDelivery(config.ordersPool,{orderId,actorId:id,commandKey:op,expectedVersion:BigInt(input.expectedVersion)},input.target);
    return {orderId:result.orderId,status:result.status,version:String(result.version),replayed:result.replayed,...flags};
   });
  },
  recordLocation:async(input:{sessionToken:string;latitude:number;longitude:number;accuracyMeters:number;sequence:string;observedAt:string})=>{
   if(typeof input.latitude!=='number'||typeof input.longitude!=='number'||typeof input.accuracyMeters!=='number'||
      typeof input.sequence!=='string'||!/^[1-9]\d{0,18}$/.test(input.sequence)||BigInt(input.sequence)>9223372036854775807n||
      typeof input.observedAt!=='string'||!Number.isFinite(Date.parse(input.observedAt))||
      new Date(input.observedAt).toISOString()!==input.observedAt)return fail('M11_DRIVER_LOCATION_INVALID');
   // The canonical M2 location writer itself locks approved profile and
   // checks active delivery; no caller-chosen driver or delivery ID.
   return withDriver(config,input.sessionToken,async id=>({...await recordDriverLocation(config.ordersPool,id,{
    latitude:input.latitude,longitude:input.longitude,accuracyMeters:input.accuracyMeters,
    sequence:BigInt(input.sequence),observedAt:input.observedAt}),...flags}));
  },
  /** Delegate cash evidence and completion to the pinned M1 transaction.
   * M1 locks the order, checks the actual driver assignment, dual attestations,
   * PIN proof and version, and erases GPS on successful completion.
   */
  attestDeliveryCash:async(input:{sessionToken:string;orderId:string})=>{
   const orderId=validUuid(input.orderId);
   return withDriver(config,input.sessionToken,async id=>({
    ...await attestCash(config.ordersPool,orderId,id,'driver'),...flags,custodySettled:false as const
   }));
  },
  finishAssignedDelivery:async(input:{sessionToken:string;orderId:string;operationId:string;expectedVersion:string;pin:string})=>{
   const orderId=validUuid(input.orderId),op=validUuid(input.operationId);
   if(typeof input.expectedVersion!=='string'||!/^[1-9]\d{0,18}$/.test(input.expectedVersion)||
      BigInt(input.expectedVersion)>9223372036854775806n||typeof input.pin!=='string'||!/^\d{8}$/.test(input.pin))
    return fail('M11_DRIVER_COMMAND_INVALID');
   return withDriver(config,input.sessionToken,async id=>{
    const result=await finishCashOrder(config.ordersPool,{orderId,actorId:id,commandKey:op,
     expectedVersion:BigInt(input.expectedVersion)},'driver',input.pin);
    return {orderId:result.orderId,status:result.status,version:String(result.version),replayed:result.replayed,
     commercialReady:false as const,sessionIssued:false as const,deliveryConfirmedInLab:true as const,
     cashCollectedInLab:true as const,custodySettled:false as const,ledgerWritten:false as const};
   });
  },
  attestOwnCashRetention:async(input:{sessionToken:string;orderId:string;operationId:string;amountMinor:string})=>{
   const orderId=validUuid(input.orderId),op=validUuid(input.operationId);
   return withDriver(config,input.sessionToken,async id=>({...await attestDriverCashRetention(config.ordersPool,{orderId,actorId:id,operationId:op,amountMinor:input.amountMinor}),commercialReady:false as const}));
  },
  attestMerchantCashRemittance:async(input:{sessionToken:string;orderId:string;operationId:string;amountMinor:string})=>{
   const orderId=validUuid(input.orderId),op=validUuid(input.operationId);
   return withDriver(config,input.sessionToken,async id=>({...await attestCashMerchantRemittance(config.ordersPool,{orderId,actorId:id,operationId:op,
    amountMinor:input.amountMinor,role:'driver'}),commercialReady:false as const}));
  },
  revoke:async(input:{sessionToken:string;operationId:string})=>{
   await check(config);const actor=await identity(config,input.sessionToken),op=validUuid(input.operationId);
   return tx(config,actor,async c=>{
    const b=await binding(c,actor);
    if(!b)return fail('M11_DRIVER_LINK_NOT_FOUND');
    if(b.revoked){
     const old=(await c.query<{operation_id:string}>('SELECT operation_id FROM tala_integration_v2.driver_identity_revocations WHERE m4_user_id=$1',[actor])).rows[0];
     if(old?.operation_id!==op)return fail('M11_DRIVER_LINK_REVOKED');
     return {revoked:true as const,replayed:true,...flags};
    }
    const ins=await c.query('INSERT INTO tala_integration_v2.driver_identity_revocations(m4_user_id,operation_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[actor,op]);
    if(ins.rowCount!==1)return fail('M11_DRIVER_LINK_CONFLICT');
    return {revoked:true as const,replayed:false,...flags};
   });
  }
 });
}
