/** Cancel before fulfillment. CASH or isolated verified Stripe TEST full refund. Stock restoration is atomic. */
import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {OrderServiceError} from './checkout.ts';
import {OrderTransitionError,transitionOrder} from './order-machine.ts';
import type {OrderStatus} from './order-machine.ts';
export type CancelCommand={orderId:string;actorId:string;actor:'customer'|'merchant';commandKey:string;expectedVersion:bigint};
export type CancelResult={orderId:string;status:'cancelled';version:bigint;replayed:boolean};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function cancelCashOrder(pool:Pool,cmd:CancelCommand):Promise<CancelResult>{
 return cancelOrder(pool,cmd);
}
/** Internal M11 port only. The host must verify the exact M8 refund fact.
 * Local M1 verifies original payment evidence under its order lock.
 */
type RefundProof={paymentId:string;refundId:string;amountCents:number};
export async function cancelFullyRefundedStripeTestOrder(pool:Pool,cmd:Omit<CancelCommand,'actor'>,proof:RefundProof){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true'||!uuid.test(proof.paymentId)||!uuid.test(proof.refundId)||
    !Number.isSafeInteger(proof.amountCents)||proof.amountCents<1)
  throw new OrderServiceError('STRIPE_REFUND_PROOF_REQUIRED');
 return cancelOrder(pool,{...cmd,actor:'customer'},proof);
}
async function cancelOrder(pool:Pool,cmd:CancelCommand,refund?:RefundProof):Promise<CancelResult>{
  if(!uuid.test(cmd.orderId)||!uuid.test(cmd.actorId)||!['customer','merchant'].includes(cmd.actor)
    ||!/^[a-zA-Z0-9_.:-]{16,128}$/.test(cmd.commandKey)
    ||typeof cmd.expectedVersion!=='bigint'||cmd.expectedVersion<1n)
    throw new OrderServiceError('COMMAND_INVALID');
  const key=createHash('sha256').update(
    [refund?'order.cancel.stripe-test.v1':'order.cancel.v1',cmd.orderId.toLowerCase(),cmd.actor,cmd.actorId.toLowerCase(),cmd.commandKey].join('|')).digest('hex');
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    // Bound lock waits and queries; never leave a checkout/cancellation hanging.
    // SET LOCAL is automatically rolled back or reset at COMMIT.
    await client.query("SET LOCAL lock_timeout = '3000ms'");
    await client.query("SET LOCAL statement_timeout = '10000ms'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '15000ms'");
    const r=await client.query<{id:string;status:string;buyer_id:string;restaurant_id:string;
      fulfillment:'pickup'|'delivery';payment_method:'cash'|'stripe';
      payment_status:string;version:string;total_minor:string}>(`
      SELECT * FROM tala_core_v2.orders WHERE id=$1::uuid FOR UPDATE`,[cmd.orderId]);
    const order=r.rows[0];
    if(!order)throw new OrderServiceError('ORDER_NOT_FOUND');
    if(cmd.actor==='customer'){
      if(order.buyer_id!==cmd.actorId)throw new OrderServiceError('ORDER_NOT_FOUND');
    }else{
      const rights=await client.query(`
        SELECT 1 FROM tala_core_v2.restaurant_memberships
        WHERE restaurant_id=$1::uuid AND member_id=$2::uuid AND is_active=true
        FOR SHARE`,
        [order.restaurant_id,cmd.actorId]);
      if(!rights.rowCount)throw new OrderServiceError('ORDER_NOT_FOUND');
    }
    if(refund){
      if((await client.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!=='tala_core_v2_test'||
         order.payment_method!=='stripe'||order.total_minor!==String(refund.amountCents))
        throw new OrderServiceError('STRIPE_REFUND_PROOF_REQUIRED');
      const paid=await client.query(
        "SELECT 1 FROM tala_core_v2.order_events e JOIN tala_core_v2.outbox b ON b.event_key=e.event_key AND b.aggregate_id=e.order_id "+
        "WHERE e.order_id=$1 AND e.actor_role='system' AND e.previous_status='awaiting_payment' AND e.new_status='received' "+
        "AND e.data->>'paymentId'=$2 AND e.data->>'amountCents'=$3 AND e.data->>'verifiedIn'='m8_lab' "+
        "AND b.event_type='order.payment.verified.test' AND b.payload @> '{\"provider\":\"stripe_test\",\"testOnly\":true}'::jsonb",
        [order.id,refund.paymentId,String(refund.amountCents)]);
      if(paid.rowCount!==1)throw new OrderServiceError('STRIPE_REFUND_PROOF_REQUIRED');
    }
    const events=await client.query<{actor_id:string;data:{expectedVersion?:string;refundId?:string;paymentId?:string}}>(`
      SELECT actor_id,data FROM tala_core_v2.order_events
      WHERE order_id=$1::uuid AND event_key=$2`,[cmd.orderId,key]);
    const previous=events.rows[0];
    if(previous){
      if(previous.actor_id!==cmd.actorId||previous.data?.expectedVersion!==String(cmd.expectedVersion)||
         (refund&&(previous.data.refundId!==refund.refundId||previous.data.paymentId!==refund.paymentId)))
        throw new OrderServiceError('IDEMPOTENCY_CONFLICT');
      await client.query('COMMIT');
      return {orderId:order.id,status:'cancelled',version:BigInt(order.version),replayed:true};
    }
    if(BigInt(order.version)!==cmd.expectedVersion)
      throw new OrderServiceError('ORDER_VERSION_CONFLICT');
    if(refund?(order.payment_method!=='stripe'||order.payment_status!=='paid'):(order.payment_method!=='cash'||order.payment_status!=='pending'))
      throw new OrderServiceError('FINANCIAL_COMPENSATION_REQUIRED');
    // Both the order state machine and the service enforce the same policy.
    // The inventory restitution follows in THIS transaction. Any SQL failure
    // rolls back both compensation and cancellation atomically.
    if(!(cmd.actor==='customer'?order.status==='received':
      ['received','confirmed'].includes(order.status)))
      throw new OrderServiceError('CANCELLATION_NOT_ALLOWED');
    try{
      transitionOrder({
        current:order.status as OrderStatus,target:'cancelled',
        fulfillment:order.fulfillment,paymentMethod:order.payment_method,
        actor:cmd.actor,cancellationCleared:true
      });
    }catch(error){
      if(error instanceof OrderTransitionError)
        throw new OrderServiceError(error.code);
      throw error;
    }
    const lines=await client.query<{product_id:string;quantity:number}>(`
      SELECT product_id,quantity FROM tala_core_v2.order_lines
      WHERE order_id=$1::uuid ORDER BY product_id`,[cmd.orderId]);
    if(!lines.rows.length)throw new OrderServiceError('ORDER_LINES_MISSING');
    for(const line of lines.rows){
      const result=await client.query(`
        UPDATE tala_core_v2.catalog_products SET stock=stock+$2,updated_at=now()
        WHERE id=$1::uuid RETURNING id`,[line.product_id,line.quantity]);
      if(result.rowCount!==1)throw new OrderServiceError('PRODUCT_NOT_FOUND');
    }
    const next=await client.query<{version:string}>(`
      UPDATE tala_core_v2.orders SET status='cancelled',payment_status=CASE WHEN $3::boolean THEN 'refunded' ELSE payment_status END,version=version+1,updated_at=now()
      WHERE id=$1::uuid AND version=$2::bigint RETURNING version`,
      [cmd.orderId,String(cmd.expectedVersion),!!refund]);
    if(!next.rows[0])throw new OrderServiceError('ORDER_VERSION_CONFLICT');
    await client.query(`
      INSERT INTO tala_core_v2.order_events
        (order_id,event_key,previous_status,new_status,actor_role,actor_id,data)
      VALUES($1::uuid,$2,$3,'cancelled',$4,$5::uuid,$6::jsonb)`,
      [order.id,key,order.status,cmd.actor,cmd.actorId,
        JSON.stringify({expectedVersion:String(cmd.expectedVersion),restocked:true,actor:cmd.actor,...(refund?{refundId:refund.refundId,paymentId:refund.paymentId,amountCents:refund.amountCents,provider:'stripe_test',refundVerified:true}:{})})]);
    await client.query(`
      INSERT INTO tala_core_v2.outbox(aggregate_id,event_key,event_type,payload)
      VALUES($1::uuid,$2,'order.cancelled',$3::jsonb)`,[order.id,key,JSON.stringify({
        orderId:order.id,from:order.status,to:'cancelled',version:next.rows[0].version})]);
    await client.query('COMMIT');
    return {orderId:order.id,status:'cancelled',version:BigInt(next.rows[0].version),replayed:false};
  }catch(err){await client.query('ROLLBACK');throw err;}
  finally{client.release();}
}

/** A durable fence, not a cancellation or payment status. Called before any
 * remote refund request. Same row lock as merchant lifecycle; no new table.
 * A failed/uncertain provider result remains fenced for manual review.
 */
export async function hasStripeTestRefundFence(c:Pool|PoolClient,orderId:string){
 const r=await c.query("SELECT 1 FROM tala_core_v2.outbox f WHERE f.aggregate_id=$1 AND f.event_type='order.refund.requested.test' AND NOT EXISTS (SELECT 1 FROM tala_core_v2.outbox r WHERE r.aggregate_id=f.aggregate_id AND r.event_type='order.dine_in.refund.failed.reviewed.test' AND r.payload->>'operationId'=f.payload->>'operationId')",[orderId]);
 return !!r.rowCount;
}
export async function reserveStripeTestRefundFence(pool:Pool,input:{orderId:string;buyerId:string;paymentId:string;operationId:string;amountCents:number}){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true'||![input.orderId,input.buyerId,input.paymentId,input.operationId].every(x=>uuid.test(x))||
    !Number.isSafeInteger(input.amountCents)||input.amountCents<1)
  throw new OrderServiceError('STRIPE_REFUND_PROOF_REQUIRED');
 const eventKey=createHash('sha256').update('order.refund.fence.test|'+input.orderId).digest('hex');
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  await c.query("SET LOCAL lock_timeout='3000ms'");
  await c.query("SET LOCAL statement_timeout='10000ms'");
  if((await c.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!=='tala_core_v2_test')
   throw new OrderServiceError('STRIPE_REFUND_PROOF_REQUIRED');
  const o=(await c.query<{id:string;buyer_id:string;status:string;payment_status:string;payment_method:string;version:string;total_minor:string}>(
   'SELECT id,buyer_id,status,payment_status,payment_method,version::text,total_minor::text FROM tala_core_v2.orders WHERE id=$1 FOR UPDATE',[input.orderId])).rows[0];
  if(!o||o.buyer_id!==input.buyerId||o.payment_method!=='stripe'||o.total_minor!==String(input.amountCents))
   throw new OrderServiceError('STRIPE_REFUND_PROOF_REQUIRED');
  const proof=await c.query("SELECT 1 FROM tala_core_v2.order_events e JOIN tala_core_v2.outbox b ON b.event_key=e.event_key AND b.aggregate_id=e.order_id "+
   "WHERE e.order_id=$1 AND e.actor_role='system' AND e.previous_status='awaiting_payment' AND e.new_status='received' "+
   "AND e.data->>'paymentId'=$2 AND e.data->>'amountCents'=$3 AND e.data->>'verifiedIn'='m8_lab' "+
   "AND b.event_type='order.payment.verified.test' AND b.payload @> '{\"provider\":\"stripe_test\",\"testOnly\":true}'::jsonb",
   [o.id,input.paymentId,String(input.amountCents)]);
  if(proof.rowCount!==1)throw new OrderServiceError('STRIPE_REFUND_PROOF_REQUIRED');
  const previous=(await c.query<{data:{paymentId:string;operationId:string;amountCents:number;resultVersion:string}}>(
   'SELECT data FROM tala_core_v2.order_events WHERE order_id=$1 AND event_key=$2',[o.id,eventKey])).rows[0];
  if(o.status!=='received'||o.payment_status!=='paid')throw new OrderServiceError('CANCELLATION_NOT_ALLOWED');
  if(previous){
   if(previous.data.paymentId!==input.paymentId||previous.data.operationId!==input.operationId||previous.data.amountCents!==input.amountCents)
    throw new OrderServiceError('IDEMPOTENCY_CONFLICT');
   await c.query('COMMIT');return {version:previous.data.resultVersion,replayed:true};
  }
  const next=(await c.query<{version:string}>('UPDATE tala_core_v2.orders SET version=version+1,updated_at=now() WHERE id=$1 RETURNING version::text',[o.id])).rows[0]!;
  const data={paymentId:input.paymentId,operationId:input.operationId,amountCents:input.amountCents,resultVersion:next.version,provider:'stripe_test'};
  await c.query("INSERT INTO tala_core_v2.order_events(order_id,event_key,previous_status,new_status,actor_role,data) VALUES($1,$2,'received','received','system',$3::jsonb)",[o.id,eventKey,JSON.stringify(data)]);
  await c.query("INSERT INTO tala_core_v2.outbox(aggregate_id,event_key,event_type,payload) VALUES($1,$2,'order.refund.requested.test',$3::jsonb)",[o.id,eventKey,JSON.stringify({orderId:o.id,...data,testOnly:true})]);
  await c.query('COMMIT');return {version:next.version,replayed:false};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
