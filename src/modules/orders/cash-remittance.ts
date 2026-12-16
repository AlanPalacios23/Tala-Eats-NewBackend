/** M1 owns evidence of physical cash handoff. This LAB port records two
 * independent declarations of the exact merchant net amount; no money
 * movement, no balance update and no settlement of the full custody.
 */
import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {OrderServiceError} from './checkout.ts';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
type Role='driver'|'merchant';
const key=(orderId:string,role:Role)=>createHash('sha256').update('cash.merchant.remittance.v1|'+orderId+'|'+role).digest('hex');
type Order={id:string;restaurant_id:string;driver_id:string;total_minor:string;merchant_minor:string;driver_minor:string;platform_minor:string};
type Evidence={actor_id:string;actor_role:Role;event_key:string;data:{operationId:string;amountMinor:string;driverId:string;restaurantId:string};event_type:string;payload:Record<string,unknown>};
function guard(){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')
  throw new OrderServiceError('CASH_REMITTANCE_LAB_ONLY');
}
async function db(c:Pool|PoolClient){
 guard();if((await c.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!=='tala_core_v2_test')throw new OrderServiceError('CASH_REMITTANCE_LAB_ONLY');
}
async function delivered(c:Pool|PoolClient,orderId:string,lock=false){
 const r=await c.query<Order>(
  "SELECT o.id,o.restaurant_id,d.driver_id,o.total_minor::text,o.price_snapshot->>'merchantPayableMinor' AS merchant_minor,o.price_snapshot->>'driverPayableMinor' AS driver_minor,o.price_snapshot->>'platformGrossMinor' AS platform_minor "+
  "FROM tala_core_v2.orders o JOIN tala_core_v2.order_driver_assignments d ON d.order_id=o.id "+
  "JOIN tala_core_v2.order_handoffs h ON h.order_id=o.id "+
  "WHERE o.id=$1 AND o.fulfillment='delivery' AND o.payment_method='cash' AND o.payment_status='paid' AND o.status='delivered' "+
  "AND h.pin_consumed_at IS NOT NULL AND h.buyer_cash_ack_at IS NOT NULL AND h.custodian_cash_ack_at IS NOT NULL "+
  "AND h.custodian_role='driver' AND h.custodian_id=d.driver_id AND h.cash_amount_minor=o.total_minor AND h.custody_settled_at IS NULL "+
  "AND EXISTS(SELECT 1 FROM tala_core_v2.order_events e JOIN tala_core_v2.outbox b ON b.aggregate_id=o.id AND b.event_key=e.event_key "+
  "WHERE e.order_id=o.id AND e.actor_id=d.driver_id AND e.actor_role='driver' AND e.previous_status='on_the_way' AND e.new_status='delivered' "+
  "AND e.data @> '{\"pinVerified\":true,\"buyerAttested\":true,\"custodianAttested\":true,\"custodySettled\":false}'::jsonb AND e.data->>'cashAmountMinor'=o.total_minor::text AND b.event_type='order.delivered')"+(lock?' FOR UPDATE OF o':''),
  [orderId]);
 const o=r.rows[0];
 if(!o||!/^[1-9]\d{0,15}$/.test(o.merchant_minor)||BigInt(o.merchant_minor)>BigInt(o.total_minor))
  throw new OrderServiceError('CASH_REMITTANCE_NOT_READY');
 return o;
}
async function readEvidence(c:Pool|PoolClient,o:Order){
 const r=await c.query<Evidence>(
  "SELECT e.actor_id,e.actor_role,e.event_key,e.data,b.event_type,b.payload FROM tala_core_v2.order_events e "+
  "JOIN tala_core_v2.outbox b ON b.aggregate_id=e.order_id AND b.event_key=e.event_key "+
  "WHERE e.order_id=$1 AND e.event_key=ANY($2::text[]) AND e.previous_status='delivered' AND e.new_status='delivered'",
  [o.id,[key(o.id,'driver'),key(o.id,'merchant')]]);
 for(const e of r.rows){
  const role=e.actor_role,d=e.data;
  if(!['driver','merchant'].includes(role)||e.event_key!==key(o.id,role)||e.event_type!=='order.cash.merchant_remittance.'+role+'.test'||
     !uuid.test(e.actor_id)||!uuid.test(d.operationId)||d.amountMinor!==o.merchant_minor||d.driverId!==o.driver_id||d.restaurantId!==o.restaurant_id||
     (role==='driver'&&e.actor_id!==o.driver_id)||e.payload.orderId!==o.id||e.payload.amountMinor!==o.merchant_minor||
     e.payload.operationId!==d.operationId||e.payload.actorId!==e.actor_id||e.payload.testOnly!==true)
   throw new OrderServiceError('CASH_REMITTANCE_EVIDENCE_CONFLICT');
 }
 const driver=r.rows.find(x=>x.actor_role==='driver'),merchant=r.rows.find(x=>x.actor_role==='merchant');
 if(merchant&&!driver)throw new OrderServiceError('CASH_REMITTANCE_EVIDENCE_CONFLICT');
 return {driver,merchant};
}
function result(o:Order,e:{driver:Evidence|undefined;merchant:Evidence|undefined}){
 const confirmed=!!e.driver&&!!e.merchant;
 const remitted=confirmed?o.merchant_minor:'0';
 return {orderId:o.id,merchantNetMinor:o.merchant_minor,driverAttested:!!e.driver,merchantAttested:!!e.merchant,
  merchantRemittedMinor:remitted,cashRemainingMinor:String(BigInt(o.total_minor)-BigInt(remitted)),
  state:confirmed?'dual_attested':e.driver?'awaiting_merchant':'awaiting_driver',
  custodySettled:false as const,ledgerAdjusted:false as const,withdrawalsAuthorized:false as const,testOnly:true as const};
}
export async function readCashMerchantRemittance(pool:Pool,orderId:string){
 await db(pool);if(!uuid.test(orderId))throw new OrderServiceError('COMMAND_INVALID');
 const o=await delivered(pool,orderId);return result(o,await readEvidence(pool,o));
}
export async function attestCashMerchantRemittance(pool:Pool,input:{orderId:string;actorId:string;operationId:string;amountMinor:string;role:Role;restaurantId?:string}){
 guard();
 if(![input.orderId,input.actorId,input.operationId].every(x=>uuid.test(x))||!['driver','merchant'].includes(input.role)||
    typeof input.amountMinor!=='string'||!/^[1-9]\d{0,15}$/.test(input.amountMinor)||
    (input.role==='merchant'&&(!input.restaurantId||!uuid.test(input.restaurantId))))
  throw new OrderServiceError('COMMAND_INVALID');
 const c=await pool.connect();
 try{
  await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='3000ms'");await c.query("SET LOCAL statement_timeout='10000ms'");await db(c);
  const o=await delivered(c,input.orderId,true);
  const a=await c.query(input.role==='driver'?
   "SELECT 1 FROM tala_core_v2.accounts a JOIN tala_core_v2.driver_profiles p ON p.account_id=a.id WHERE a.id=$1 AND a.role='driver' AND a.is_active AND p.approved FOR SHARE OF a,p":
   "SELECT 1 FROM tala_core_v2.accounts a JOIN tala_core_v2.restaurant_memberships m ON m.member_id=a.id WHERE a.id=$1 AND a.role='merchant' AND a.is_active AND m.is_active AND m.restaurant_id=$2 FOR SHARE OF a,m",
   input.role==='driver'?[input.actorId]:[input.actorId,o.restaurant_id]);
  if(!a.rowCount||(input.role==='driver'?o.driver_id!==input.actorId:o.restaurant_id!==input.restaurantId))
   throw new OrderServiceError('ORDER_NOT_FOUND');
  if(input.amountMinor!==o.merchant_minor)throw new OrderServiceError('CASH_REMITTANCE_AMOUNT_MISMATCH');
  const evidence=await readEvidence(c,o),old=evidence[input.role];
  if(old){
   if(old.actor_id!==input.actorId||old.data.operationId!==input.operationId)
    throw new OrderServiceError('CASH_REMITTANCE_ALREADY_ATTESTED');
   await c.query('COMMIT');return {...result(o,evidence),replayed:true};
  }
  if(input.role==='merchant'&&!evidence.driver)throw new OrderServiceError('CASH_REMITTANCE_DRIVER_REQUIRED');
  const eventKey=key(o.id,input.role),eventType='order.cash.merchant_remittance.'+input.role+'.test';
  const data={operationId:input.operationId,amountMinor:o.merchant_minor,driverId:o.driver_id,restaurantId:o.restaurant_id};
  await c.query("INSERT INTO tala_core_v2.order_events(order_id,event_key,previous_status,new_status,actor_role,actor_id,data) VALUES($1,$2,'delivered','delivered',$3,$4,$5::jsonb)",[o.id,eventKey,input.role,input.actorId,JSON.stringify(data)]);
  await c.query("INSERT INTO tala_core_v2.outbox(aggregate_id,event_key,event_type,payload) VALUES($1,$2,$3,$4::jsonb)",[o.id,eventKey,eventType,JSON.stringify({orderId:o.id,actorId:input.actorId,...data,testOnly:true})]);
  const updated=await readEvidence(c,o);
  await c.query('COMMIT');return {...result(o,updated),replayed:false};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}

const retentionKey=(id:string)=>createHash('sha256').update('cash.driver.retention.v1|'+id).digest('hex');
async function retentionProof(c:Pool|PoolClient,o:Order){
 if(!/^[1-9]\d{0,15}$/.test(o.driver_minor)||!/^(0|[1-9]\d{0,15})$/.test(o.platform_minor)||
    BigInt(o.merchant_minor)+BigInt(o.driver_minor)+BigInt(o.platform_minor)!==BigInt(o.total_minor))
  throw new OrderServiceError('CASH_RETENTION_SNAPSHOT_INVALID');
 const r=(await c.query<{actor_id:string;actor_role:string;data:{operationId:string;amountMinor:string;platformDueMinor:string};payload:Record<string,unknown>}>(
  "SELECT e.actor_id,e.actor_role,e.data,b.payload FROM tala_core_v2.order_events e JOIN tala_core_v2.outbox b ON b.aggregate_id=e.order_id AND b.event_key=e.event_key WHERE e.order_id=$1 AND e.event_key=$2 AND e.previous_status='delivered' AND e.new_status='delivered' AND b.event_type='order.cash.driver_retained.test'",[o.id,retentionKey(o.id)])).rows[0];
 if(r&&(r.actor_id!==o.driver_id||r.actor_role!=='driver'||!uuid.test(r.data.operationId)||
    r.data.amountMinor!==o.driver_minor||r.data.platformDueMinor!==o.platform_minor||r.payload.orderId!==o.id||
    r.payload.actorId!==o.driver_id||r.payload.operationId!==r.data.operationId||r.payload.amountMinor!==o.driver_minor||
    r.payload.platformDueMinor!==o.platform_minor||r.payload.testOnly!==true))
  throw new OrderServiceError('CASH_RETENTION_EVIDENCE_CONFLICT');
 return r;
}
export async function readDriverCashRetention(pool:Pool,orderId:string){
 await db(pool);if(!uuid.test(orderId))throw new OrderServiceError('COMMAND_INVALID');
 const o=await delivered(pool,orderId),e=await readEvidence(pool,o),r=await retentionProof(pool,o);
 if(r&&(!e.driver||!e.merchant))throw new OrderServiceError('CASH_RETENTION_EVIDENCE_CONFLICT');
 return {orderId,attested:!!r,amountMinor:o.driver_minor,platformDueMinor:o.platform_minor,
  eventKey:retentionKey(orderId),custodySettled:false as const,testOnly:true as const};
}
export async function attestDriverCashRetention(pool:Pool,input:{orderId:string;actorId:string;operationId:string;amountMinor:string}){
 guard();
 if(![input.orderId,input.actorId,input.operationId].every(x=>uuid.test(x))||typeof input.amountMinor!=='string'||!/^[1-9]\d{0,15}$/.test(input.amountMinor))
  throw new OrderServiceError('COMMAND_INVALID');
 const c=await pool.connect();
 try{
  await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='3000ms'");await c.query("SET LOCAL statement_timeout='10000ms'");await db(c);
  const o=await delivered(c,input.orderId,true);
  const active=await c.query("SELECT 1 FROM tala_core_v2.accounts a JOIN tala_core_v2.driver_profiles p ON p.account_id=a.id WHERE a.id=$1 AND a.role='driver' AND a.is_active AND p.approved FOR SHARE OF a,p",[input.actorId]);
  if(!active.rowCount||o.driver_id!==input.actorId)throw new OrderServiceError('ORDER_NOT_FOUND');
  const e=await readEvidence(c,o);
  if(!e.driver||!e.merchant)throw new OrderServiceError('CASH_RETENTION_REMITTANCE_REQUIRED');
  const old=await retentionProof(c,o);
  if(input.amountMinor!==o.driver_minor)throw new OrderServiceError('CASH_RETENTION_AMOUNT_MISMATCH');
  if(old&&old.data.operationId!==input.operationId)throw new OrderServiceError('CASH_RETENTION_ALREADY_ATTESTED');
  if(!old){
   const data={operationId:input.operationId,amountMinor:o.driver_minor,platformDueMinor:o.platform_minor};
   await c.query("INSERT INTO tala_core_v2.order_events(order_id,event_key,previous_status,new_status,actor_role,actor_id,data) VALUES($1,$2,'delivered','delivered','driver',$3,$4::jsonb)",[o.id,retentionKey(o.id),input.actorId,JSON.stringify(data)]);
   await c.query("INSERT INTO tala_core_v2.outbox(aggregate_id,event_key,event_type,payload) VALUES($1,$2,'order.cash.driver_retained.test',$3::jsonb)",[o.id,retentionKey(o.id),JSON.stringify({orderId:o.id,actorId:input.actorId,...data,testOnly:true})]);
  }
  await c.query('COMMIT');
  return {orderId:o.id,attested:true as const,amountMinor:o.driver_minor,platformDueMinor:o.platform_minor,replayed:!!old,
   custodySettled:false as const,ledgerAdjusted:false as const,testOnly:true as const};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
