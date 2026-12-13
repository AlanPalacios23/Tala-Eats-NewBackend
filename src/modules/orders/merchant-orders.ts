/**
 * CORE v2 / PEDIDOS: transactional merchant lifecycle command.
 * Internal service only: NO HTTP routes, auth sessions, or LIVE connections.
 *
 * Caller MUST obtain actorId from verified backend auth, not from the
 * request body, and must provision memberships through a trusted workflow.
 */
import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {hasStripeTestRefundFence} from './cancel.ts';
import {OrderTransitionError, transitionOrder} from './order-machine.ts';
import type {OrderMode, OrderStatus, PaymentMethod} from './order-machine.js';

export type MerchantOrderAction = 'confirmed' | 'preparing' | 'ready';
export type DineInServiceContext = {storeId:string;branchId:string;tableId:string;sessionId:string};
export type MerchantOrderCommand = {
  orderId: string;
  actorId: string;
  /** Stable key for ONE user action, reused only for an identical retry. */
  commandKey: string;
  /** Obtained from a fresh read, not chosen by the server. */
  expectedVersion: bigint;
  target: MerchantOrderAction | 'delivered';
  /** Trusted internal context, never accepted from a generic merchant route. */
  dineInContext?: DineInServiceContext;
};
export type MerchantOrderResult = {
  orderId: string;
  status: OrderStatus;
  version: bigint;
  /** Whether this exact action was committed earlier. */
  replayed: boolean;
};
export class MerchantOrderError extends Error {
  readonly code:string;
  constructor(code:string) {
    super(code);
    this.code=code;
    this.name='MerchantOrderError';
  }
}
type LockedOrder = {
  id: string;
  status: OrderStatus;
  fulfillment: OrderMode;
  payment_method: PaymentMethod;
  payment_status: string;
  version: string;
};
type StoredEvent = {
  new_status: OrderStatus;
  actor_id: string|null;
  data: {target?:string;expectedVersion?:string;resultVersion?:string}|null;
};
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMMAND_RE=/^[a-zA-Z0-9_.:-]{16,128}$/;

export function merchantEventKey(command:MerchantOrderCommand):string {
  return createHash('sha256').update(
    'merchant-order-v1|'+command.orderId.toLowerCase()+'|'+command.actorId.toLowerCase()+'|'+command.commandKey
  ).digest('hex');
}
export async function advanceMerchantOrder(pool:Pool,command:MerchantOrderCommand):Promise<MerchantOrderResult> {
  if (!UUID_RE.test(command.orderId)||!UUID_RE.test(command.actorId)
    ||!COMMAND_RE.test(command.commandKey)
    ||typeof command.expectedVersion!=='bigint'||command.expectedVersion<1n
    ||!['confirmed','preparing','ready','delivered'].includes(command.target)
    ||(command.target==='delivered'&&!command.dineInContext)
    ||(command.dineInContext&&![command.dineInContext.storeId,command.dineInContext.branchId,command.dineInContext.tableId,command.dineInContext.sessionId].every(v=>typeof v==='string'&&UUID_RE.test(v)))) {
    throw new MerchantOrderError('COMMAND_INVALID');
  }
  const eventKey=merchantEventKey(command);
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    // Bound lock waits and queries; never leave a checkout/cancellation hanging.
    // SET LOCAL is automatically rolled back or reset at COMMIT.
    await client.query("SET LOCAL lock_timeout = '3000ms'");
    await client.query("SET LOCAL statement_timeout = '10000ms'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '15000ms'");
    // Acquire locks in consistent order (order first, membership second).
    // Cancellation uses the same order, avoiding lock inversions/deadlocks.
    const result=await client.query<LockedOrder & {restaurant_id:string}>(`
      SELECT id,restaurant_id,status,fulfillment,payment_method,payment_status,version
      FROM tala_core_v2.orders WHERE id=$1::uuid FOR UPDATE`,[command.orderId]);
    const order=result.rows[0];
    if(!order)throw new MerchantOrderError('ORDER_NOT_FOUND_OR_FORBIDDEN');
    if(order.fulfillment==='dine_in'){
      if(!command.dineInContext||process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_KITCHEN_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_KITCHEN_ONLY')throw new MerchantOrderError('DINE_IN_SCOPE_REQUIRED');
      const target=(await client.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
      if(target?.db!=='tala_core_v2_test'||target.local!==true)throw new MerchantOrderError('DINE_IN_SCOPE_REQUIRED');
      const d=command.dineInContext;
      const context=await client.query('SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND dine_in_store_id=$2 AND dine_in_branch_id=$3 AND dine_in_table_id=$4 AND dine_in_session_id=$5',[order.id,d.storeId,d.branchId,d.tableId,d.sessionId]);
      if(context.rowCount!==1)throw new MerchantOrderError('ORDER_NOT_FOUND_OR_FORBIDDEN');
      const account=await client.query("SELECT 1 FROM tala_core_v2.accounts WHERE id=$1 AND role='merchant' AND is_active FOR SHARE",[command.actorId]);
      if(account.rowCount!==1)throw new MerchantOrderError('ORDER_NOT_FOUND_OR_FORBIDDEN');
    }else if(command.dineInContext||command.target==='delivered')throw new MerchantOrderError('COMMAND_INVALID');
    const membership=await client.query(`
      SELECT 1 FROM tala_core_v2.restaurant_memberships
      WHERE restaurant_id=$1::uuid AND member_id=$2::uuid AND is_active=true
      FOR SHARE`,[order.restaurant_id,command.actorId]);
    if(!membership.rowCount)throw new MerchantOrderError('ORDER_NOT_FOUND_OR_FORBIDDEN');

    const previous=await client.query<StoredEvent>(`
      SELECT new_status,actor_id,data
      FROM tala_core_v2.order_events
      WHERE order_id=$1::uuid AND event_key=$2`,[command.orderId,eventKey]);
    const prior=previous.rows[0];
    if(prior){
      if(prior.actor_id!==command.actorId
        ||prior.new_status!==command.target
        ||prior.data?.target!==command.target
        ||prior.data.expectedVersion!==String(command.expectedVersion)
        ||!prior.data.resultVersion||!/^[1-9]\d*$/.test(prior.data.resultVersion)) {
        throw new MerchantOrderError('IDEMPOTENCY_CONFLICT');
      }
      await client.query('COMMIT');
      // A retry reports the original committed transition, not the order's
      // newer status after another legitimate actor advanced it.
      return {orderId:order.id,status:prior.new_status,
        version:BigInt(prior.data.resultVersion),replayed:true};
    }
    if(order.payment_method==='stripe'&&await hasStripeTestRefundFence(client,order.id)){
      throw new MerchantOrderError('REFUND_IN_PROGRESS');
    }
    if(BigInt(order.version)!==command.expectedVersion){
      throw new MerchantOrderError('ORDER_VERSION_CONFLICT');
    }
    if(order.payment_method==='stripe'&&order.payment_status!=='paid'){
      throw new MerchantOrderError('PAYMENT_NOT_VERIFIED');
    }
    if(order.payment_method==='cash'&&!['pending','paid'].includes(order.payment_status)){
      throw new MerchantOrderError('PAYMENT_NOT_ALLOWED');
    }
    try {
      transitionOrder({
        current:order.status,target:command.target,fulfillment:order.fulfillment,
        paymentMethod:order.payment_method,actor:'merchant',
        paymentVerified:order.payment_status==='paid',
        tableServiceVerified:order.fulfillment==='dine_in'&&command.target==='delivered'&&command.dineInContext!==undefined
      });
    }catch(error){
      if(error instanceof OrderTransitionError)throw new MerchantOrderError(error.code);
      throw error;
    }
    const updated=await client.query<{status:OrderStatus;version:string}>(`
      UPDATE tala_core_v2.orders
      SET status=$2,version=version+1,updated_at=now()
      WHERE id=$1::uuid AND version=$3::bigint
      RETURNING status,version`,
      [command.orderId,command.target,String(command.expectedVersion)]);
    const next=updated.rows[0];
    if(!next)throw new MerchantOrderError('ORDER_VERSION_CONFLICT');

    const eventData={
      target:command.target,expectedVersion:String(command.expectedVersion),
      resultVersion:next.version,
      ...(command.dineInContext?{dineInContext:command.dineInContext,serviceProof:command.target==='delivered'?'staff_confirmed_at_table':null}:{})
    };
    await client.query(`
      INSERT INTO tala_core_v2.order_events
        (order_id,event_key,previous_status,new_status,actor_role,actor_id,data)
      VALUES ($1::uuid,$2,$3,$4,'merchant',$5::uuid,$6::jsonb)`,
      [command.orderId,eventKey,order.status,command.target,command.actorId,JSON.stringify(eventData)]);
    // Same transaction; never emit notifications before commit.
    await client.query(`
      INSERT INTO tala_core_v2.outbox
        (aggregate_id,event_key,event_type,payload)
      VALUES ($1::uuid,$2,'order.status.changed',$3::jsonb)`,
      [command.orderId,eventKey,JSON.stringify({
        orderId:command.orderId,from:order.status,to:command.target,version:next.version
      })]);
    await client.query('COMMIT');
    return {orderId:order.id,status:next.status,version:BigInt(next.version),replayed:false};
  }catch(error){
    await client.query('ROLLBACK');
    throw error;
  }finally{
    client.release();
  }
}
