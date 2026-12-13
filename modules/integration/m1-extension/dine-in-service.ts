/** Isolated M1 extension: only the new table-service completion.
 * Reuse the pinned M1 merchant event key, refund fence and state machine.
 * The host must hold the active M11 table and merchant identity locks.
 * Not a public route or a production promotion of M1.
 */
import type {Pool} from 'pg';
import {merchantEventKey,MerchantOrderError} from '../../../src/modules/orders/merchant-orders.js';
import {hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.ts';
import {transitionOrder,OrderTransitionError,type OrderStatus} from '../../../src/modules/orders/order-machine.ts';
import {validUuid} from '../src/events.js';
import type {DineInOrderContext} from './stripe-test-orders.js';

export async function completeDineInServiceLab(pool:Pool,command:{orderId:string;actorId:string;commandKey:string;expectedVersion:bigint;dineInContext:DineInOrderContext}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_KITCHEN_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_KITCHEN_ONLY')throw new MerchantOrderError('DINE_IN_SCOPE_REQUIRED');
 const orderId=validUuid(command.orderId),actorId=validUuid(command.actorId),key=validUuid(command.commandKey);
 const d=command.dineInContext;
 const scope=[validUuid(d.storeId),validUuid(d.branchId),validUuid(d.tableId),validUuid(d.sessionId)];
 if(typeof command.expectedVersion!=='bigint'||command.expectedVersion<1n)throw new MerchantOrderError('COMMAND_INVALID');
 const eventKey=merchantEventKey({orderId,actorId,commandKey:key,expectedVersion:command.expectedVersion,target:'ready'});
 const db=await pool.connect();
 try{
  await db.query('BEGIN');
  await db.query("SET LOCAL lock_timeout='3000ms'");
  await db.query("SET LOCAL statement_timeout='10000ms'");
  await db.query("SET LOCAL idle_in_transaction_session_timeout='15000ms'");
  const target=(await db.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(target?.name!=='tala_core_v2_test'||target.local!==true)throw new MerchantOrderError('DINE_IN_SCOPE_REQUIRED');
  const order=(await db.query<{id:string;restaurant_id:string;status:OrderStatus;version:string;payment_status:string}>(`SELECT id,restaurant_id,status,version::text,payment_status FROM tala_core_v2.orders
   WHERE id=$1 AND fulfillment='dine_in' AND payment_method='stripe' AND dine_in_store_id=$2 AND dine_in_branch_id=$3 AND dine_in_table_id=$4 AND dine_in_session_id=$5 FOR UPDATE`,[orderId,...scope])).rows[0];
  if(!order)throw new MerchantOrderError('ORDER_NOT_FOUND_OR_FORBIDDEN');
  const membership=await db.query("SELECT 1 FROM tala_core_v2.restaurant_memberships m JOIN tala_core_v2.accounts a ON a.id=m.member_id WHERE m.restaurant_id=$1 AND m.member_id=$2 AND m.is_active AND a.is_active AND a.role='merchant' FOR SHARE OF m,a",[order.restaurant_id,actorId]);
  if(membership.rowCount!==1)throw new MerchantOrderError('ORDER_NOT_FOUND_OR_FORBIDDEN');
  const prior=(await db.query<{new_status:string;actor_id:string;data:{target?:string;expectedVersion?:string;resultVersion?:string;serviceProof?:string}}>('SELECT new_status,actor_id,data FROM tala_core_v2.order_events WHERE order_id=$1 AND event_key=$2',[orderId,eventKey])).rows[0];
  if(prior){
   if(prior.new_status!=='delivered'||prior.actor_id!==actorId||prior.data?.target!=='delivered'||prior.data.expectedVersion!==String(command.expectedVersion)||prior.data.serviceProof!=='staff_confirmed_at_table'||!prior.data.resultVersion||!/^[1-9]\d*$/.test(prior.data.resultVersion))throw new MerchantOrderError('IDEMPOTENCY_CONFLICT');
   await db.query('COMMIT');return {orderId,status:'delivered' as const,version:BigInt(prior.data.resultVersion),replayed:true};
  }
  if(await hasStripeTestRefundFence(db,orderId))throw new MerchantOrderError('REFUND_IN_PROGRESS');
  if(BigInt(order.version)!==command.expectedVersion)throw new MerchantOrderError('ORDER_VERSION_CONFLICT');
  if(order.payment_status!=='paid')throw new MerchantOrderError('PAYMENT_NOT_VERIFIED');
  try{transitionOrder({current:order.status,target:'delivered',fulfillment:'dine_in',paymentMethod:'stripe',actor:'merchant',paymentVerified:true,tableServiceVerified:true});}
  catch(e){if(e instanceof OrderTransitionError)throw new MerchantOrderError(e.code);throw e;}
  const next=(await db.query<{version:string}>("UPDATE tala_core_v2.orders SET status='delivered',version=version+1,updated_at=now() WHERE id=$1 AND version=$2::bigint RETURNING version::text",[orderId,order.version])).rows[0];
  if(!next)throw new MerchantOrderError('ORDER_VERSION_CONFLICT');
  const data={target:'delivered',expectedVersion:order.version,resultVersion:next.version,dineInContext:d,serviceProof:'staff_confirmed_at_table'};
  await db.query("INSERT INTO tala_core_v2.order_events(order_id,event_key,previous_status,new_status,actor_role,actor_id,data) VALUES($1,$2,$3,'delivered','merchant',$4,$5::jsonb)",[orderId,eventKey,order.status,actorId,JSON.stringify(data)]);
  await db.query("INSERT INTO tala_core_v2.outbox(aggregate_id,event_key,event_type,payload) VALUES($1,$2,'order.status.changed',$3::jsonb)",[orderId,eventKey,JSON.stringify({orderId,from:order.status,to:'delivered',version:next.version})]);
  await db.query('COMMIT');
  return {orderId,status:'delivered' as const,version:BigInt(next.version),replayed:false};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}
