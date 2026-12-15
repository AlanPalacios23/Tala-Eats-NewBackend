/** Host-only signed Checkout evidence + independent provider read.
 * M8 remains authoritative: paid requires a separate authentic PI webhook.
 * Unknown/expired-with-PI states stay fenced for manual review.
 */
import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {validUuid} from '../src/events.js';
import {requireConfiguredHostedGate,verifyBoundConfiguredOrderLab} from './configured-order-evidence-lab.js';
import {normalizeDeliveryPricing,type DeliveryPricingEvidence} from './delivery-tariff-lab.js';
import {hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.ts';
import {requireApprovedV4Snapshot,requireApprovedDineInSnapshot} from '../src/policy-v3.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {assertHostedExecutor,type createHostedTestClient} from './hosted-test-client-lab.js';
import {verifyM8TestSignature,ingestM8StripeTestWebhook,verifyReceivedM8TestSignature,ingestReceivedM8TestWebhook} from './m8-test-boundary.js';
import {reconcileStripeTestLabPickup,reconcileStripeTestLabDelivery,reconcileStripeTestLabDineIn,reconcileCouponStripeTestLabPickup,reconcileCouponStripeTestLabDelivery,type StripeTestLabConfig} from './stripe-test-checkout-lab.js';
import {cancelExpiredHostedLabOrder} from '../m1-extension/stripe-test-orders.js';
import {inspectM6StockHold,releaseM6BranchStock} from '../m6-extension/reservations.js';
import {verifyBoundNativeCustomDeliveryLab} from './native-custom-delivery-evidence-lab.js';
import {verifyBoundCustomPickupLab} from './telegram-custom-checkout-evidence-lab.js';
import {checkCouponApplicationLab,couponSettlementGuard,deliveryCouponSettlementGuard} from './crece-coupon-consumption-lab.js';
import {createCustomHostedSignedInboxLab,createNativeDeliverySignedInboxLab} from './telegram-native-food-signed-inbox-lab.js';
import {COUPON_ORDER_POLICY,requireCouponOrderSnapshot} from '../src/crece-coupon-order-policy.js';
type Config=StripeTestLabConfig&{financePool?:Pool};
const customKey=/^custom-review-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
type CustomIntent={m1_order_id:string;m8_payment_id:string;m4_customer_id:string;m1_buyer_id:string;idempotency_key:string;store_id:string;branch_id:string;expires:number};
async function verifyCustomTerminal(c:Config,db:PoolClient,id:string,row:CustomIntent,order:{restaurant_id:string;buyer_id:string;total_minor:string;price_snapshot:Record<string,unknown>},hold:NonNullable<Awaited<ReturnType<typeof inspectM6StockHold>>>,terminal:'paid'|'expired'){
 if(!customKey.test(row.idempotency_key)||Math.floor(Date.parse(hold.expiresAt)/1000)-300!==row.expires)throw Error('M11_CUSTOM_HOSTED_TERMINAL_MISMATCH');
 const scoped=await c.ordersPool.query('SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND buyer_id=$2 AND idempotency_key=$3',[row.m1_order_id,row.m1_buyer_id,row.idempotency_key]);
 const conflicts=await db.query('SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance WHERE intent_id=$1 UNION ALL SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings WHERE intent_id=$1',[id]);
 if(scoped.rowCount!==1||conflicts.rowCount)throw Error('M11_CUSTOM_HOSTED_TERMINAL_MISMATCH');
 const i={...row,intent_id:id},o={...order,id:row.m1_order_id};
 const evidence=await verifyBoundCustomPickupLab(db,c.restaurantsPool,i,o,hold);
 await assertStoredM1OrderLines(c.ordersPool,o.id,o.price_snapshot);
 if(!evidence.coupon)return null;
 couponSettlementGuard();
 if(!c.financePool)throw Error('M11_CRECE_COUPON_FINANCE_DB_ONLY');
 await local(c.financePool,'tala_finance_v2_test');
 const q=await checkCouponApplicationLab(db,i,o);
 const release=(await db.query<{operation_id:string}>('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[q.application.holdId])).rows[0];
 const consumption=await db.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[q.application.holdId]);
 if(terminal==='paid'&&release||terminal==='expired'&&(consumption.rowCount||release&&release.operation_id!==id))throw Error('M11_CUSTOM_HOSTED_COUPON_TERMINAL_CONFLICT');
 return q.application;
}
const deliveryKey=/^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
async function verifyDeliveryTerminal(c:Config,db:Pool|PoolClient,id:string,row:CustomIntent&{request_hash:string},order:{restaurant_id:string;buyer_id:string;total_minor:string;price_snapshot:Record<string,unknown>;delivery_address:string|null;status:string},hold:NonNullable<Awaited<ReturnType<typeof inspectM6StockHold>>>,terminal:'paid'|'expired'){
 if(!deliveryKey.test(row.idempotency_key)||Math.floor(Date.parse(hold.expiresAt)/1000)-300!==row.expires||(hold.state==='confirmed'?hold.orderId!==row.m1_order_id:hold.orderId!==null)||typeof order.delivery_address!=='string'||!order.delivery_address.startsWith('Destino ficticio ')||await hasStripeTestRefundFence(c.ordersPool,row.m1_order_id))throw Error('M13_NATIVE_DELIVERY_TERMINAL_BINDING_REQUIRED');
 const pricing=normalizeDeliveryPricing(order.price_snapshot.deliveryPricing as DeliveryPricingEvidence|undefined,'delivery');
 if(!pricing||order.price_snapshot.tipMinor!==(pricing.tipMinor??'0'))throw Error('M13_NATIVE_DELIVERY_TERMINAL_BINDING_REQUIRED');
 const coupon=order.price_snapshot.policyVersion===COUPON_ORDER_POLICY?requireCouponOrderSnapshot(order.price_snapshot,order.total_minor,'delivery'):null;
 if(coupon){
  deliveryCouponSettlementGuard();
  if(process.env.TALA_NATIVE_DELIVERY_COUPON_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_TERMINAL_ONLY'||!c.financePool||order.price_snapshot.customizationEvidenceId===undefined)throw Error('M13_NATIVE_DELIVERY_COUPON_TERMINAL_DISABLED');
  await local(c.financePool,'tala_finance_v2_test');
 }else requireApprovedV4Snapshot(order.price_snapshot,'delivery',order.total_minor);
 await assertStoredM1OrderLines(c.ordersPool,row.m1_order_id,order.price_snapshot);
 const scoped=await c.ordersPool.query('SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND buyer_id=$2 AND idempotency_key=$3',[row.m1_order_id,row.m1_buyer_id,row.idempotency_key]);
 const binding=await db.query("SELECT 1 FROM tala_integration_v2.covered_delivery_place_refs r WHERE r.intent_id=$1 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings b WHERE b.intent_id=r.intent_id) AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=r.intent_id)",[id]);
 const stock=await c.restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3',[id,row.store_id,row.branch_id]);
 if(scoped.rowCount!==1||binding.rowCount!==1||stock.rowCount!==1)throw Error('M13_NATIVE_DELIVERY_TERMINAL_BINDING_REQUIRED');
 if(order.price_snapshot.customizationEvidenceId!==undefined){
  const evidence=await verifyBoundNativeCustomDeliveryLab(db,c.restaurantsPool,{...row,intent_id:id},{...order,id:row.m1_order_id},hold,coupon?terminal:false);
  if(coupon&&!evidence.custom.coupon)throw Error('M13_NATIVE_DELIVERY_TERMINAL_BINDING_REQUIRED');
  return coupon?.application??null;
 }
 const links=(await db.query<{m6_variant_id:string;m1_product_id:string;m1_restaurant_id:string}>('SELECT m6_variant_id,m1_product_id,m1_restaurant_id FROM tala_integration_v2.variant_catalog_links WHERE m6_store_id=$1 AND m6_branch_id=$2 AND m6_variant_id=ANY($3::uuid[])',[row.store_id,row.branch_id,hold.lines.map(l=>l.variantId)])).rows;
 const frozen=order.price_snapshot.lines as {productId:string;quantity:number;unitMinor:string;name?:string}[];
 if(!Array.isArray(frozen)||frozen.length!==hold.lines.length||links.length!==hold.lines.length||links.some(l=>{const h=hold.lines.find(x=>x.variantId===l.m6_variant_id),f=frozen.find(x=>x.productId===l.m1_product_id);return l.m1_restaurant_id!==order.restaurant_id||!h||!f||h.quantity!==f.quantity||h.priceMinor!==f.unitMinor||h.name!==f.name;}))throw Error('M13_NATIVE_DELIVERY_TERMINAL_BINDING_REQUIRED');
 const lines=hold.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.variantVersion})).sort((a,b)=>a.variantId.localeCompare(b.variantId));
 const hash=createHash('sha256').update(JSON.stringify({storeId:row.store_id,branchId:row.branch_id,lines,paymentMethod:'stripe_test',fulfillment:'delivery',deliveryAddress:order.delivery_address,deliveryPricing:pricing})).digest('hex');
 if(hash!==row.request_hash)throw Error('M13_NATIVE_DELIVERY_TERMINAL_BINDING_REQUIRED');
 return null;
}
const object=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('M13_HOSTED_EVENT_INVALID');return v as Record<string,unknown>;};
type Signed={raw:Buffer;signature:string;receivedAt?:number};
const sameReceipt=(a:Signed,b:Signed)=>Buffer.isBuffer(b.raw)&&a.raw.equals(b.raw)&&a.signature===b.signature&&a.receivedAt===b.receivedAt;
async function signedEvent(secret:string,input:Signed,mode:'pickup'|'dine_in'|'delivery',nativePickup=false,customPickup=false){
 if(input.receivedAt!==undefined){
  if(mode!=='dine_in'&&!(nativePickup&&process.env.TALA_TELEGRAM_NATIVE_FOOD_DURABLE_EVIDENCE_APPROVAL==='I_APPROVE_ISOLATED_NATIVE_FOOD_DURABLE_EVIDENCE_ONLY')&&!customPickup&&mode!=='delivery')throw Error('M13_DURABLE_EVIDENCE_DENIED');
  await verifyReceivedM8TestSignature(secret,input.raw,input.signature,input.receivedAt);
 }else await verifyM8TestSignature(secret,input.raw,input.signature);
 const e=object(JSON.parse(input.raw.toString('utf8'))),data=object(e.data),o=object(data.object);
 if(e.livemode!==false||o.livemode!==false||typeof e.id!=='string'||!/^evt_[A-Za-z0-9]{4,128}$/.test(e.id))throw Error('M13_HOSTED_EVENT_INVALID');
 return {id:e.id,type:e.type,o,hash:createHash('sha256').update(input.raw).digest('hex')};
}
async function local(pool:Pool,name:string){
 const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(d?.db!==name||d.local!==true)throw Error('M13_HOSTED_DB_ONLY');
}
/** Attach a lost provider response only after signed terminal evidence and an
 * independent provider read match the original durable claim. No POST or
 * new expiry is permitted. Caller must hold the buyer/key lock 7651. */
async function bindRecoveredSession(db:PoolClient,id:string,sessionId:string,expected:{orderId:string;paymentId:string;expires:number},nativePickup=false,customPickup=false,delivery=false){
 const result=await db.query(`INSERT INTO tala_integration_v2.hosted_checkout_sessions(intent_id,session_id)
 SELECT i.intent_id,$2 FROM tala_integration_v2.stripe_test_checkout_intents i
 JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id
 JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id
 WHERE i.intent_id=$1 AND i.m1_order_id=$3 AND i.m8_payment_id=$4 AND w.payment_id=$4
 AND extract(epoch from w.expires_at)::int=$5 AND i.state='payment_created'
 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_hosted_nonissuance n WHERE n.intent_id=i.intent_id)
 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=i.intent_id)
 AND ((($6::boolean AND i.idempotency_key LIKE 'native-food-pickup-%') OR ($7::boolean AND i.idempotency_key LIKE 'custom-review-%') OR ($8::boolean AND i.idempotency_key LIKE 'native-food-delivery-%')) AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings b WHERE b.intent_id=i.intent_id)
 OR (NOT $6::boolean AND NOT $7::boolean AND NOT $8::boolean AND EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings b WHERE b.intent_id=i.intent_id)))
 ON CONFLICT(intent_id) DO NOTHING`,[id,sessionId,expected.orderId,expected.paymentId,expected.expires,nativePickup,customPickup,delivery]);
 if(result.rowCount!==1){
  const saved=(await db.query<{session_id:string}>('SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[id])).rows[0];
  if(saved?.session_id!==sessionId)throw Error('M13_HOSTED_SESSION_CONFLICT');
 }
}
export async function reconcileHostedPaidLab(c:Config,client:ReturnType<typeof createHostedTestClient>,host:{authenticated?:boolean;canReconcileHostedTest?:boolean},input:{intentId:string;secret:string;sessionEvent:Signed;intentEvent:Signed;fulfillment?:'dine_in'|'delivery';nativePickupRecovery?:true;customPickupRecovery?:true}){
 assertHostedExecutor();
 if(process.env.TALA_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY'||host?.authenticated!==true||host.canReconcileHostedTest!==true)throw Error('M13_HOSTED_RECONCILE_DISABLED');
 const mode=input.fulfillment??'pickup';
 const nativePickup=input.nativePickupRecovery===true;
 const customPickup=input.customPickupRecovery===true;
 const delivery=mode==='delivery';
 if(delivery&&(nativePickup||customPickup||process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_TERMINAL_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_RESERVATION_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_PLAN_ONLY'))throw Error('M13_NATIVE_DELIVERY_TERMINAL_DISABLED');
 if(customPickup&&(nativePickup||mode!=='pickup'||process.env.TALA_HOSTED_CUSTOM_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_TERMINAL_ONLY'||process.env.TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY'))throw Error('M11_CUSTOM_HOSTED_TERMINAL_DISABLED');
 if(nativePickup&&(mode!=='pickup'||process.env.TALA_TELEGRAM_NATIVE_FOOD_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_HOSTED_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_RECONCILIATION_ONLY'))throw Error('TELEGRAM_NATIVE_PICKUP_RECONCILE_DISABLED');
 if(mode==='dine_in'&&process.env.TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY')throw Error('DINE_IN_HOSTED_RECONCILIATION_DISABLED');
 const id=validUuid(input.intentId);
 if(customPickup&&(input.sessionEvent.receivedAt!==undefined||input.intentEvent.receivedAt!==undefined)){
  const receipt=await createCustomHostedSignedInboxLab(c.integrationPool,host,input.secret).read(id);
  if(receipt?.kind!=='paid'||!sameReceipt(receipt.sessionEvent,input.sessionEvent)||!sameReceipt(receipt.intentEvent,input.intentEvent))throw Error('M11_CUSTOM_HOSTED_RECEIPT_REQUIRED');
 }
 if(delivery&&(input.sessionEvent.receivedAt!==undefined||input.intentEvent.receivedAt!==undefined)){
  const receipt=await createNativeDeliverySignedInboxLab(c.integrationPool,host,input.secret).read(id);
  if(receipt?.kind!=='paid'||!sameReceipt(receipt.sessionEvent,input.sessionEvent)||!sameReceipt(receipt.intentEvent,input.intentEvent))throw Error('M13_NATIVE_DELIVERY_RECEIPT_REQUIRED');
 }
 const e=await signedEvent(input.secret,input.sessionEvent,mode,nativePickup,customPickup),pi=await signedEvent(input.secret,input.intentEvent,mode,nativePickup,customPickup);
 if(e.type!=='checkout.session.completed'||e.o.object!=='checkout.session'||e.o.status!=='complete'||e.o.payment_status!=='paid'||pi.type!=='payment_intent.succeeded'||pi.o.object!=='payment_intent'||pi.o.status!=='succeeded')throw Error('M13_HOSTED_EVENT_INVALID');
 await Promise.all([local(c.integrationPool,'tala_integration_v2_test'),local(c.ordersPool,'tala_core_v2_test'),local(c.paymentsPool,'tala_payments_v2_test'),local(c.restaurantsPool,'tala_restaurants_v2_test')]);
 const row=(await c.integrationPool.query<{session_id:string;expires:number;m1_order_id:string;m8_payment_id:string;m4_customer_id:string;m1_buyer_id:string;state:string;store_id:string;branch_id:string;idempotency_key:string;request_hash:string}>(`SELECT COALESCE(s.session_id,$2::text) AS session_id,extract(epoch from w.expires_at)::int AS expires,i.m1_order_id,i.m8_payment_id,i.m4_customer_id,i.m1_buyer_id,i.state,i.store_id,i.branch_id,i.idempotency_key,i.request_hash FROM tala_integration_v2.hosted_checkout_claims q JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=q.intent_id JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=q.intent_id LEFT JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=q.intent_id WHERE i.intent_id=$1 AND i.state IN ('payment_created','verified') AND (s.session_id IS NOT NULL OR ($2::text IS NOT NULL AND i.state='payment_created'))`,[id,(mode==='dine_in'||nativePickup||customPickup||delivery)&&typeof e.o.id==='string'?e.o.id:null])).rows[0];
 if(!row)throw Error('M13_HOSTED_SESSION_NOT_BOUND');
 if(delivery!==deliveryKey.test(row.idempotency_key))throw Error('M13_NATIVE_DELIVERY_TERMINAL_BINDING_REQUIRED');
 if(customPickup!==customKey.test(row.idempotency_key))throw Error('M11_CUSTOM_HOSTED_TERMINAL_BINDING_REQUIRED');
 if(nativePickup&&!/^native-food-pickup-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(row.idempotency_key))throw Error('TELEGRAM_NATIVE_PICKUP_TERMINAL_BINDING_REQUIRED');
 const order=(await c.ordersPool.query<{restaurant_id:string;total_minor:string;status:string;buyer_id:string;payment_method:string;fulfillment:string;price_snapshot:Record<string,unknown>;delivery_address:string|null}>("SELECT restaurant_id,total_minor::text,status,buyer_id,payment_method,fulfillment,price_snapshot,delivery_address FROM tala_core_v2.orders WHERE id=$1",[row.m1_order_id])).rows[0];
 const hold=await inspectM6StockHold(c.restaurantsPool,id);
 if(!order||order.buyer_id!==row.m1_buyer_id||order.payment_method!=='stripe'||order.fulfillment!==mode||!hold||hold.state==='released')throw Error('M13_HOSTED_ORDER_INVALID');
 if(mode==='dine_in'){
  const binding=(await c.integrationPool.query<{session_id:string;table_id:string;expected_total_minor:string}>(`SELECT b.session_id,t.table_id,b.expected_total_minor::text FROM tala_integration_v2.dine_in_checkout_bindings b JOIN tala_integration_v2.dine_in_sessions t ON t.id=b.session_id WHERE b.intent_id=$1 AND b.customer_id=$2 AND b.store_id=$3 AND b.branch_id=$4 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_hosted_nonissuance n WHERE n.intent_id=b.intent_id)`,[id,row.m4_customer_id,row.store_id,row.branch_id])).rows[0];
  if(!binding||binding.expected_total_minor!==order.total_minor)throw Error('DINE_IN_INTENT_BINDING_REQUIRED');
  const context=await c.ordersPool.query('SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND dine_in_store_id=$2 AND dine_in_branch_id=$3 AND dine_in_table_id=$4 AND dine_in_session_id=$5 AND idempotency_key=$6',[row.m1_order_id,row.store_id,row.branch_id,binding.table_id,binding.session_id,row.idempotency_key]);
  const stock=await c.restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3',[id,row.store_id,row.branch_id]);
  if(context.rowCount!==1||stock.rowCount!==1||(hold.state==='confirmed'&&hold.orderId!==row.m1_order_id))throw Error('DINE_IN_INTENT_BINDING_REQUIRED');
  if(row.idempotency_key.startsWith('configured-review-')){
   requireConfiguredHostedGate();
   const evidenceDb=await c.integrationPool.connect();
   try{await verifyBoundConfiguredOrderLab(evidenceDb,{...row,intent_id:id},order,hold);}finally{evidenceDb.release();}
  }else requireApprovedDineInSnapshot(order.price_snapshot,order.total_minor);
  await assertStoredM1OrderLines(c.ordersPool,row.m1_order_id,order.price_snapshot);
 }
 const deliveryCoupon=delivery?await verifyDeliveryTerminal(c,c.integrationPool,id,row,order,hold,'paid'):null;
 const customCoupon=customPickup?await (async()=>{
  const db=await c.integrationPool.connect();
  try{return await verifyCustomTerminal(c,db,id,row,order,hold,'paid');}finally{db.release();}
 })():null;
 const expected={orderId:row.m1_order_id,paymentId:row.m8_payment_id,totalMinor:order.total_minor,expires:row.expires};
 const meta=object(e.o.metadata),pim=object(pi.o.metadata),intentId=pi.o.id;
 if(typeof intentId!=='string'||!/^pi_[A-Za-z0-9]{4,128}$/.test(intentId)||e.o.id!==row.session_id||e.o.client_reference_id!==expected.orderId||meta.order_id!==expected.orderId||meta.m8_payment_id!==expected.paymentId||e.o.mode!=='payment'||e.o.currency!=='mxn'||e.o.amount_total!==Number(expected.totalMinor)||e.o.expires_at!==expected.expires||e.o.payment_intent!==intentId||pi.o.currency!=='mxn'||pi.o.amount!==Number(expected.totalMinor)||pi.o.amount_received!==Number(expected.totalMinor)||pim.order_id!==expected.orderId||pim.m8_payment_id!==expected.paymentId)throw Error('M13_HOSTED_EVENT_MISMATCH');
 const remote=await client.retrieve(row.session_id,expected);
 if(remote.status!=='complete'||remote.paymentStatus!=='paid'||remote.intentId!==intentId)throw Error('M13_HOSTED_REMOTE_PROOF_REQUIRED');
 if(mode==='dine_in'||nativePickup||customPickup||delivery){
  const bindingDb=await c.integrationPool.connect();let locked=false,destroy=false;
  const lock=row.m1_buyer_id+'|'+row.idempotency_key;
  try{
   await bindingDb.query('SELECT pg_advisory_lock(hashtextextended($1,7651))',[lock]);locked=true;
   await bindRecoveredSession(bindingDb,id,row.session_id,expected,nativePickup,customPickup,delivery);
  }finally{if(locked)try{await bindingDb.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}bindingDb.release(destroy);}
 }
 const db=await c.paymentsPool.connect();
 try{
  await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='10000ms'");
  const payment=(await db.query<{provider:string;state:string;provider_ref:string|null;amount_cents:string;currency:string;order_ref:string;customer_ref:string}>(`SELECT provider,state,provider_ref,amount_cents::text,currency,order_ref,customer_ref FROM tala_payments_v2.payments WHERE id=$1 FOR UPDATE`,[expected.paymentId])).rows[0];
  if(!payment||payment.amount_cents!==expected.totalMinor||payment.order_ref!==expected.orderId||payment.customer_ref!==row.m4_customer_id||payment.currency!=='MXN')throw Error('M13_HOSTED_PAYMENT_MISMATCH');
  if(mode==='dine_in'||customPickup||delivery){
   const method=await db.query("SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1 AND method='hosted_checkout'",[expected.paymentId]);
   const conflict=await db.query('SELECT 1 FROM tala_payments_v2.hosted_test_nonissuance WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.refunds WHERE payment_id=$1',[expected.paymentId]);
   if(method.rowCount!==1||conflict.rowCount)throw Error('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
  }
  const prior=(await db.query<{session_id:string;event_id:string;event_hash:string;terminal_state:string;stripe_intent_id:string}>(`SELECT session_id,event_id,event_hash,terminal_state,stripe_intent_id FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=$1`,[expected.paymentId])).rows[0];
  if(prior){
   if(prior.session_id!==row.session_id||prior.event_id!==e.id||prior.event_hash!==e.hash||prior.terminal_state!=='paid'||prior.stripe_intent_id!==intentId||payment.provider!=='stripe_test'||payment.provider_ref!==intentId)throw Error('M13_HOSTED_EVIDENCE_CONFLICT');
  }else{
   if(payment.provider!=='simulated_lab'||payment.state!=='pending'||payment.provider_ref!==null)throw Error('M13_HOSTED_PAYMENT_MISMATCH');
   await db.query("INSERT INTO tala_payments_v2.hosted_test_terminal_evidence(payment_id,session_id,event_id,event_hash,terminal_state,stripe_intent_id) VALUES($1,$2,$3,$4,'paid',$5)",[expected.paymentId,row.session_id,e.id,e.hash,intentId]);
   await db.query("UPDATE tala_payments_v2.payments SET provider='stripe_test',version=version+1,updated_at=clock_timestamp() WHERE id=$1",[expected.paymentId]);
   await db.query("INSERT INTO tala_payments_v2.stripe_test_intents(payment_id,idempotency_key,stripe_intent_id,attached_at) VALUES($1,$2,$3,clock_timestamp())",[expected.paymentId,'m8-pi-'+expected.paymentId,intentId]);
   await db.query("UPDATE tala_payments_v2.payments SET provider_ref=$2,version=version+1,updated_at=clock_timestamp() WHERE id=$1",[expected.paymentId,intentId]);
  }
  await db.query('COMMIT');
 }catch(err){await db.query('ROLLBACK').catch(()=>{});throw err;}finally{db.release();}
 // Replay after interruption uses the exact signed PI event; the existing M8
 // handler owns the durable FundsConfirmed fact and M11 owns M1/M6 reconciliation.
 if(input.intentEvent.receivedAt!==undefined)await ingestReceivedM8TestWebhook(c.paymentsPool,input.secret,input.intentEvent.raw,input.intentEvent.signature,input.intentEvent.receivedAt);
 else await ingestM8StripeTestWebhook(c.paymentsPool,input.secret,input.intentEvent.raw,input.intentEvent.signature);
 if(deliveryCoupon)return reconcileCouponStripeTestLabDelivery({...c,financePool:c.financePool!},{authenticated:true,canReconcileStripeTest:true},id);
 if(customCoupon)return reconcileCouponStripeTestLabPickup({...c,financePool:c.financePool!},{authenticated:true,canReconcileStripeTest:true},id);
 return delivery?reconcileStripeTestLabDelivery(c,{authenticated:true,canReconcileStripeTest:true},id):mode==='dine_in'?reconcileStripeTestLabDineIn(c,{authenticated:true,canReconcileStripeTest:true},id):reconcileStripeTestLabPickup(c,{authenticated:true,canReconcileStripeTest:true},id);
}

/** Expired and independently verified unpaid with NO PI. Other outcomes
 * (including an expired Session carrying a PI) retain stock for review. */
export async function reconcileHostedExpiredLab(c:Config,client:ReturnType<typeof createHostedTestClient>,host:{authenticated?:boolean;canReconcileHostedTest?:boolean},input:{intentId:string;secret:string;sessionEvent:Signed;fulfillment?:'dine_in'|'delivery';nativePickupRecovery?:true;customPickupRecovery?:true}){
 assertHostedExecutor();
 if(process.env.TALA_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY'||host?.authenticated!==true||host.canReconcileHostedTest!==true)throw Error('M13_HOSTED_RECONCILE_DISABLED');
 const mode=input.fulfillment??'pickup';
 const nativePickup=input.nativePickupRecovery===true;
 const customPickup=input.customPickupRecovery===true;
 const delivery=mode==='delivery';
 if(delivery&&(nativePickup||customPickup||process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_TERMINAL_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_RESERVATION_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_PLAN_ONLY'))throw Error('M13_NATIVE_DELIVERY_TERMINAL_DISABLED');
 if(customPickup&&(nativePickup||mode!=='pickup'||process.env.TALA_HOSTED_CUSTOM_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_TERMINAL_ONLY'||process.env.TALA_HOSTED_CUSTOM_RESERVATION_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RESERVATION_ONLY'))throw Error('M11_CUSTOM_HOSTED_TERMINAL_DISABLED');
 if(nativePickup&&(mode!=='pickup'||process.env.TALA_TELEGRAM_NATIVE_FOOD_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_HOSTED_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_RECONCILIATION_ONLY'))throw Error('TELEGRAM_NATIVE_PICKUP_RECONCILE_DISABLED');
 if(mode==='dine_in'&&process.env.TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY')throw Error('DINE_IN_HOSTED_RECONCILIATION_DISABLED');
 const id=validUuid(input.intentId);
 if(customPickup&&input.sessionEvent.receivedAt!==undefined){
  const receipt=await createCustomHostedSignedInboxLab(c.integrationPool,host,input.secret).read(id);
  if(receipt?.kind!=='expired'||!sameReceipt(receipt.sessionEvent,input.sessionEvent))throw Error('M11_CUSTOM_HOSTED_RECEIPT_REQUIRED');
 }
 if(delivery&&input.sessionEvent.receivedAt!==undefined){
  const receipt=await createNativeDeliverySignedInboxLab(c.integrationPool,host,input.secret).read(id);
  if(receipt?.kind!=='expired'||!sameReceipt(receipt.sessionEvent,input.sessionEvent))throw Error('M13_NATIVE_DELIVERY_RECEIPT_REQUIRED');
 }
 const e=await signedEvent(input.secret,input.sessionEvent,mode,nativePickup,customPickup);
 if(e.type!=='checkout.session.expired'||e.o.object!=='checkout.session'||e.o.status!=='expired'||e.o.payment_status!=='unpaid'||e.o.payment_intent!==null)throw Error('M13_HOSTED_EXPIRY_UNPROVEN');
 await Promise.all([local(c.integrationPool,'tala_integration_v2_test'),local(c.ordersPool,'tala_core_v2_test'),local(c.paymentsPool,'tala_payments_v2_test'),local(c.restaurantsPool,'tala_restaurants_v2_test')]);
 const db=await c.integrationPool.connect();let lock:string|undefined,destroy=false;
 try{
  const row=(await db.query<{session_id:string;expires:number;m1_order_id:string;m8_payment_id:string;m4_customer_id:string;m1_buyer_id:string;idempotency_key:string;request_hash:string;state:string;store_id:string;branch_id:string}>(`SELECT COALESCE(s.session_id,$2::text) AS session_id,extract(epoch from w.expires_at)::int AS expires,i.m1_order_id,i.m8_payment_id,i.m4_customer_id,i.m1_buyer_id,i.idempotency_key,i.request_hash,i.state,i.store_id,i.branch_id FROM tala_integration_v2.hosted_checkout_claims q JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=q.intent_id JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=q.intent_id LEFT JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=q.intent_id WHERE i.intent_id=$1 AND i.state IN ('payment_created','expired') AND (s.session_id IS NOT NULL OR ($2::text IS NOT NULL AND i.state='payment_created'))`,[id,(mode==='dine_in'||nativePickup||customPickup||delivery)&&typeof e.o.id==='string'?e.o.id:null])).rows[0];
  if(!row)throw Error('M13_HOSTED_SESSION_NOT_BOUND');
 if(delivery!==deliveryKey.test(row.idempotency_key))throw Error('M13_NATIVE_DELIVERY_TERMINAL_BINDING_REQUIRED');
 if(customPickup!==customKey.test(row.idempotency_key))throw Error('M11_CUSTOM_HOSTED_TERMINAL_BINDING_REQUIRED');
 if(nativePickup&&!/^native-food-pickup-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(row.idempotency_key))throw Error('TELEGRAM_NATIVE_PICKUP_TERMINAL_BINDING_REQUIRED');
  lock=row.m1_buyer_id+'|'+row.idempotency_key;
  await db.query("SELECT pg_advisory_lock(hashtextextended($1,7651))",[lock]);
  const state=(await db.query<{state:string}>('SELECT state FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[id])).rows[0]?.state;
  if(!['payment_created','expired'].includes(state??''))throw Error('M13_HOSTED_EXPIRY_CONFLICT');
  const order=(await c.ordersPool.query<{restaurant_id:string;total_minor:string;buyer_id:string;status:string;payment_status:string;fulfillment:string;payment_method:string;price_snapshot:Record<string,unknown>;delivery_address:string|null}>("SELECT restaurant_id,total_minor::text,buyer_id,status,payment_status,fulfillment,payment_method,price_snapshot,delivery_address FROM tala_core_v2.orders WHERE id=$1",[row.m1_order_id])).rows[0];
  const hold=await inspectM6StockHold(c.restaurantsPool,id);
  if(!order||order.buyer_id!==row.m1_buyer_id||order.fulfillment!==mode||order.payment_method!=='stripe'||!hold||hold.state==='confirmed'||!((order.status==='awaiting_payment'&&order.payment_status==='pending'&&hold.state==='reserved')||(order.status==='cancelled'&&order.payment_status==='failed')))throw Error('M13_HOSTED_ORDER_INVALID');
  let dineInSessionId:string|undefined;
  if(mode==='dine_in'){
   const b=(await db.query<{session_id:string;table_id:string;expected_total_minor:string}>('SELECT b.session_id,s.table_id,b.expected_total_minor::text FROM tala_integration_v2.dine_in_checkout_bindings b JOIN tala_integration_v2.dine_in_sessions s ON s.id=b.session_id WHERE b.intent_id=$1 AND b.customer_id=$2 AND b.store_id=$3 AND b.branch_id=$4',[id,row.m4_customer_id,row.store_id,row.branch_id])).rows[0];
   if(!b||b.expected_total_minor!==order.total_minor)throw Error('DINE_IN_INTENT_BINDING_REQUIRED');
   const context=await c.ordersPool.query('SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND dine_in_store_id=$2 AND dine_in_branch_id=$3 AND dine_in_table_id=$4 AND dine_in_session_id=$5 AND idempotency_key=$6',[row.m1_order_id,row.store_id,row.branch_id,b.table_id,b.session_id,row.idempotency_key]);
   const stock=await c.restaurantsPool.query('SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3',[id,row.store_id,row.branch_id]);
   if(context.rowCount!==1||stock.rowCount!==1||hold.orderId!==null)throw Error('DINE_IN_INTENT_BINDING_REQUIRED');
   if(row.idempotency_key.startsWith('configured-review-')){
    requireConfiguredHostedGate();
    await verifyBoundConfiguredOrderLab(db,{...row,intent_id:id},order,hold);
   }else requireApprovedDineInSnapshot(order.price_snapshot,order.total_minor);
   await assertStoredM1OrderLines(c.ordersPool,row.m1_order_id,order.price_snapshot);
   dineInSessionId=b.session_id;
  }
  const deliveryCoupon=delivery?await verifyDeliveryTerminal(c,db,id,row,order,hold,'expired'):null;
  const customCoupon=customPickup?await verifyCustomTerminal(c,db,id,row,order,hold,'expired'):deliveryCoupon;
  const expected={orderId:row.m1_order_id,paymentId:row.m8_payment_id,totalMinor:order.total_minor,expires:row.expires};
  const meta=object(e.o.metadata);
  if(e.o.id!==row.session_id||e.o.client_reference_id!==expected.orderId||meta.order_id!==expected.orderId||meta.m8_payment_id!==expected.paymentId||e.o.mode!=='payment'||e.o.currency!=='mxn'||e.o.amount_total!==Number(expected.totalMinor)||e.o.expires_at!==expected.expires)throw Error('M13_HOSTED_EVENT_MISMATCH');
  const remote=await client.retrieve(row.session_id,expected);
  if(remote.status!=='expired'||remote.paymentStatus!=='unpaid'||remote.intentId!==null)throw Error('M13_HOSTED_EXPIRY_UNPROVEN');
  if(mode==='dine_in'||nativePickup||customPickup||delivery)await bindRecoveredSession(db,id,row.session_id,expected,nativePickup,customPickup,delivery);
  const paymentDb=await c.paymentsPool.connect();
  try{
   await paymentDb.query('BEGIN');await paymentDb.query("SET LOCAL lock_timeout='3000ms'");await paymentDb.query("SET LOCAL statement_timeout='10000ms'");
   const p=(await paymentDb.query<{provider:string;state:string;provider_ref:string|null;amount_cents:string;currency:string;order_ref:string;customer_ref:string}>("SELECT provider,state,provider_ref,amount_cents::text,currency,order_ref,customer_ref FROM tala_payments_v2.payments WHERE id=$1 FOR UPDATE",[expected.paymentId])).rows[0];
   if(!p||p.provider!=='simulated_lab'||p.provider_ref!==null||p.amount_cents!==expected.totalMinor||p.currency!=='MXN'||p.order_ref!==expected.orderId||p.customer_ref!==row.m4_customer_id)throw Error('M13_HOSTED_PAYMENT_MISMATCH');
   if(mode==='dine_in'||customPickup||delivery){
    const method=await paymentDb.query("SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1 AND method='hosted_checkout'",[expected.paymentId]);
    const conflicting=await paymentDb.query('SELECT 1 FROM tala_payments_v2.stripe_test_intents WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.refunds WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.verified_facts WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1 UNION ALL SELECT 1 FROM tala_payments_v2.hosted_test_nonissuance WHERE payment_id=$1',[expected.paymentId]);
    if(method.rowCount!==1||conflicting.rowCount)throw Error('DINE_IN_PENDING_RECONCILIATION_REQUIRED');
   }
   const old=(await paymentDb.query<{event_id:string;event_hash:string;session_id:string;terminal_state:string}>("SELECT event_id,event_hash,session_id,terminal_state FROM tala_payments_v2.hosted_test_terminal_evidence WHERE payment_id=$1",[expected.paymentId])).rows[0];
   if(old){if(old.event_id!==e.id||old.event_hash!==e.hash||old.session_id!==row.session_id||old.terminal_state!=='expired'||p.state!=='canceled')throw Error('M13_HOSTED_EVIDENCE_CONFLICT');}
   else{
    if(p.state!=='pending')throw Error('M13_HOSTED_PAYMENT_MISMATCH');
    await paymentDb.query("INSERT INTO tala_payments_v2.hosted_test_terminal_evidence(payment_id,session_id,event_id,event_hash,terminal_state) VALUES($1,$2,$3,$4,'expired')",[expected.paymentId,row.session_id,e.id,e.hash]);
    await paymentDb.query("UPDATE tala_payments_v2.payments SET state='canceled',version=version+1,updated_at=clock_timestamp() WHERE id=$1",[expected.paymentId]);
   }
   await paymentDb.query('COMMIT');
  }catch(err){await paymentDb.query('ROLLBACK').catch(()=>{});throw err;}finally{paymentDb.release();}
  const cancelled=await cancelExpiredHostedLabOrder(c.ordersPool,{orderId:expected.orderId,paymentId:expected.paymentId,buyerId:row.m1_buyer_id,totalMinor:expected.totalMinor,sessionId:row.session_id,...(delivery?{nativeDelivery:true as const}:{}),...(dineInSessionId?{dineInSessionId}:{})});
  await releaseM6BranchStock(c.restaurantsPool,id);
  await db.query('BEGIN');
  try{
   if(customCoupon){
    await db.query('SELECT id FROM tala_integration_v2.crece_coupon_lab_rules WHERE id=$1 FOR UPDATE',[customCoupon.ruleId]);
    await db.query('INSERT INTO tala_integration_v2.crece_coupon_lab_releases(hold_id,operation_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[customCoupon.holdId,id]);
    if((await db.query<{operation_id:string}>('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[customCoupon.holdId])).rows[0]?.operation_id!==id)throw Error('M11_CUSTOM_HOSTED_COUPON_TERMINAL_CONFLICT');
   }
   await db.query("UPDATE tala_integration_v2.stripe_test_checkout_intents SET state='expired',updated_at=clock_timestamp() WHERE intent_id=$1",[id]);
   await db.query("INSERT INTO tala_integration_v2.stripe_test_intent_events(intent_id,event_type) VALUES($1,'stripe.expired') ON CONFLICT DO NOTHING",[id]);
   await db.query('COMMIT');
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}
  return {status:'cancelled' as const,orderId:expected.orderId,replayed:cancelled.replayed,inventoryRestored:true as const,paymentConfirmed:false as const,commercialReady:false as const,testOnly:true as const};
 }finally{if(lock)try{await db.query("SELECT pg_advisory_unlock(hashtextextended($1,7651))",[lock]);}catch{destroy=true;}db.release(destroy);}
}

/** Only the encrypted inbox may supply delayed receipt times. Never infer
 * terminal state from a timeout or from an unsigned provider lookup. */
export async function reconcileCustomHostedInboxLab(c:Config,client:ReturnType<typeof createHostedTestClient>,host:{authenticated?:boolean;canReconcileHostedTest?:boolean},input:{intentId:string;secret:string}){
 const evidence=await createCustomHostedSignedInboxLab(c.integrationPool,host,input.secret).read(input.intentId);
 if(!evidence)return null;
 const common={...input,customPickupRecovery:true as const,sessionEvent:evidence.sessionEvent};
 return evidence.kind==='paid'?reconcileHostedPaidLab(c,client,host,{...common,intentEvent:evidence.intentEvent}):reconcileHostedExpiredLab(c,client,host,common);
}

export async function reconcileNativeDeliveryInboxLab(c:Config,client:ReturnType<typeof createHostedTestClient>,host:{authenticated?:boolean;canReconcileHostedTest?:boolean},input:{intentId:string;secret:string}){
 const evidence=await createNativeDeliverySignedInboxLab(c.integrationPool,host,input.secret).read(input.intentId);
 if(!evidence)return null;
 const common={...input,fulfillment:'delivery' as const,sessionEvent:evidence.sessionEvent};
 return evidence.kind==='paid'?reconcileHostedPaidLab(c,client,host,{...common,intentEvent:evidence.intentEvent}):reconcileHostedExpiredLab(c,client,host,common);
}
