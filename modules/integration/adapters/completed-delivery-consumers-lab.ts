/** Connect committed M1 CASH or verified Stripe TEST delivery proof to existing M11/M5/M10/M3.
 * Host only, isolated TEST databases. No money movement or new accounting engine.
 */
import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {IntegrationError,validUuid,type IntegrationEvent} from '../src/events.js';
import {publishEvent,deliverOnce} from '../src/bridge.js';
import {requireApprovedV3Snapshot} from '../src/policy-v3.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {verifyStripeDelivery} from './stripe-test-dispatch-lab.js';
import {m1OutboxEventUuid} from './pickup-lifecycle-lab.js';
import {createM5NotificationLabConsumer} from './notifications-lab.js';
import {createAnalyticsLabConsumer} from './analytics-lab.js';
import {signAnalyticsEvent,type IssuerKeys} from '../../analytics/src/contract.js';
import {ingestAnalyticsEvent} from '../../analytics/src/analytics.js';
// @ts-expect-error M3 owns its native ESM implementation without TS declarations.
import {recordLabHeldAllocation,assignLabDriverHeldClaim,readMerchantFinancialBalance,readDriverHeldBalance} from '../../finance/src/store.mjs';
type Config={ordersPool:Pool;restaurantsPool:Pool;integrationPool:Pool;notificationPool:Pool;analyticsPool:Pool;financePool:Pool;keys:IssuerKeys;kid:string};
type DeliveryMethod='cash'|'stripe';
type StripeConfig=Config&{paymentsPool:Pool};
type Proof={id:string;restaurant_id:string;buyer_id:string;driver_id:string;total_minor:string;price_snapshot:unknown;event_key:string;occurred_at:string};
function guard(){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')
  throw new IntegrationError('M11_COMMERCIAL_DISABLED');
}
async function db(pool:Pool,name:string){
 guard();
 if((await pool.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!==name)throw new IntegrationError('M11_LAB_ONLY');
}
async function proof(config:Config,orderId:string,method:DeliveryMethod='cash',paymentsPool?:Pool){
 await db(config.ordersPool,'tala_core_v2_test');
 const rows=await config.ordersPool.query<Proof>(
  'SELECT o.id,o.restaurant_id,o.buyer_id,d.driver_id,o.total_minor::text,o.price_snapshot,b.event_key,'+
  "to_char(b.created_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS occurred_at "+
  'FROM tala_core_v2.orders o JOIN tala_core_v2.order_driver_assignments d ON d.order_id=o.id '+
  'JOIN tala_core_v2.order_handoffs h ON h.order_id=o.id JOIN tala_core_v2.outbox b ON b.aggregate_id=o.id '+
  'JOIN tala_core_v2.order_events e ON e.order_id=o.id AND e.event_key=b.event_key '+
  "WHERE o.id=$1 AND o.fulfillment='delivery' AND o.payment_method=$2 AND o.payment_status='paid' AND o.status='delivered' "+
  "AND h.pin_consumed_at IS NOT NULL AND h.custody_settled_at IS NULL AND h.cash_amount_minor=o.total_minor "+
  "AND b.event_type='order.delivered' AND e.actor_role='driver' AND e.actor_id=d.driver_id AND e.previous_status='on_the_way' AND e.new_status='delivered' "+
  "AND b.payload->>'orderId'=o.id::text AND b.payload->>'to'='delivered' AND ("+
  "($2='cash' AND h.buyer_cash_ack_at IS NOT NULL AND h.custodian_cash_ack_at IS NOT NULL AND h.custodian_role='driver' AND h.custodian_id=d.driver_id "+
  "AND e.data->>'cashAmountMinor'=o.total_minor::text AND e.data @> '{\"pinVerified\":true,\"buyerAttested\":true,\"custodianAttested\":true,\"custodySettled\":false}'::jsonb) OR "+
  "($2='stripe' AND h.buyer_cash_ack_at IS NULL AND h.custodian_cash_ack_at IS NULL AND h.custodian_id IS NULL AND h.custodian_role IS NULL "+
  "AND e.data @> '{\"pinVerified\":true,\"paymentProvider\":\"stripe_test\",\"paymentVerified\":true,\"cashCollected\":false}'::jsonb))",[validUuid(orderId),method]);
 if(rows.rows.length!==1)throw new IntegrationError(method==='cash'?'M11_CASH_HANDOFF_NOT_PROVEN':'M11_STRIPE_HANDOFF_NOT_PROVEN');
 const row=rows.rows[0]!;
 await db(config.integrationPool,'tala_integration_v2_test');
 await db(config.restaurantsPool,'tala_restaurants_v2_test');
 if(method==='stripe'){
  if(!paymentsPool)throw new IntegrationError('M11_STRIPE_PROOF_REQUIRED');
  await verifyStripeDelivery({...config,paymentsPool},row.id,['delivered']);
 }else{
 const intent=await config.integrationPool.query<{intent_id:string}>(
  "SELECT i.intent_id FROM tala_integration_v2.inventory_checkout_intents i JOIN tala_integration_v2.branch_catalog_links l ON l.m6_store_id=i.store_id AND l.m6_branch_id=i.branch_id WHERE i.state='confirmed' AND i.m1_order_id=$1 AND i.buyer_m1_id=$2 AND l.m1_restaurant_id=$3",
  [row.id,row.buyer_id,row.restaurant_id]);
 if(intent.rows.length!==1)throw new IntegrationError('M11_CONFIRMED_HOLD_REQUIRED');
 const hold=await inspectM6StockHold(config.restaurantsPool,intent.rows[0]!.intent_id);
 if(hold?.state!=='confirmed'||hold.orderId!==row.id)throw new IntegrationError('M11_CONFIRMED_HOLD_REQUIRED');
 }
 const snapshot=requireApprovedV3Snapshot(row.price_snapshot,'delivery',row.total_minor);
 await assertStoredM1OrderLines(config.ordersPool,row.id,row.price_snapshot);
 const event:IntegrationEvent={schemaVersion:1,eventId:m1OutboxEventUuid(row.event_key),source:'logistics',
  kind:'logistics.delivery_completed',merchantId:row.restaurant_id,orderId:row.id,occurredAt:row.occurred_at};
 return {row,snapshot,event};
}
async function verifyEvent(config:Config,event:IntegrationEvent,method:DeliveryMethod,paymentsPool?:Pool){
 const p=await proof(config,event.orderId,method,paymentsPool);
 if(JSON.stringify(p.event)!==JSON.stringify(event))throw new IntegrationError('M11_OUTBOX_PROOF_MISSING');
 return p;
}
export function createVerifiedDeliveryConsumers(config:Config){return deliveryConsumers(config,'cash');}
function deliveryConsumers(config:Config,method:DeliveryMethod,paymentsPool?:Pool){
 guard();
 const logistics=createAnalyticsLabConsumer({analyticsPool:config.analyticsPool,keys:config.keys,kid:config.kid});
 const notifications=createM5NotificationLabConsumer({bridgePool:config.integrationPool,notificationPool:config.notificationPool,
  resolveTrustedRecipient:async event=>{
   const p=await verifyEvent(config,event,method,paymentsPool);
   await db(config.integrationPool,'tala_integration_v2_test');
   const linked=await config.integrationPool.query<{m4_user_id:string}>(
    'SELECT l.m4_user_id FROM tala_integration_v2.customer_identity_links l WHERE l.m1_customer_id=$1 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.customer_link_revocations r WHERE r.m4_user_id=l.m4_user_id)',[p.row.buyer_id]);
   if(linked.rows.length!==1)throw new IntegrationError('M11_RECIPIENT_UNVERIFIED');
   return {approved:true,sourceEventId:event.eventId,merchantId:event.merchantId,orderId:event.orderId,recipientId:linked.rows[0]!.m4_user_id};
  }});
 const analytics={handle:async(event:IntegrationEvent,deliveryId:string)=>{
  const p=await verifyEvent(config,event,method,paymentsPool);
  if(deliveryId!==event.eventId+'|analytics')throw new IntegrationError('M11_DELIVERY_KEY_INVALID');
  await db(config.analyticsPool,'tala_analytics_v2_test');
  // Two distinct facts derived from the same committed delivery, not a PSP payment.
  const amount=Number(p.row.total_minor);
  if(!Number.isSafeInteger(amount)||amount<1||amount>100_000_000)throw new IntegrationError('M11_ORDER_AMOUNT_INVALID');
  const eventId=m1OutboxEventUuid(createHash('sha256').update('order.completed|'+p.row.event_key).digest('hex'));
  const raw=Buffer.from(JSON.stringify({eventId,kind:'order.completed',merchantId:event.merchantId,orderId:event.orderId,
   refundId:null,amountCents:amount,occurredAt:event.occurredAt}));
  await ingestAnalyticsEvent({pool:config.analyticsPool,keys:config.keys},{issuer:'orders',kid:config.kid,raw,
   signature:signAnalyticsEvent(raw,'orders',config.kid,config.keys)});
  await logistics.handle(event,deliveryId);
 }};
 return Object.freeze({notifications,analytics});
}
/** Retry-safe host coordinator; partial cross-DB success is possible, so retry
 * the same order, never construct a fresh journal or event ID.
 * M6 reservations are verified; this is NOT commercial settlement.
 */
type Authority={authenticated?:boolean;canRelayM1Outbox?:boolean;canRecordHeldFinance?:boolean};
export async function connectCompletedCashDelivery(config:Config,host:Authority,orderId:string){
 return connectCompletedDelivery(config,host,orderId,'cash');
}
export async function connectCompletedStripeTestDelivery(config:StripeConfig,host:Authority,orderId:string){
 return connectCompletedDelivery(config,host,orderId,'stripe',config.paymentsPool);
}
async function connectCompletedDelivery(config:Config,host:Authority,orderId:string,method:DeliveryMethod,paymentsPool?:Pool){
 guard();
 if(host?.authenticated!==true||host.canRelayM1Outbox!==true||host.canRecordHeldFinance!==true)throw new IntegrationError('M11_DELIVERY_HOST_FORBIDDEN');
 await Promise.all([db(config.integrationPool,'tala_integration_v2_test'),db(config.financePool,'tala_finance_v2_test'),
  db(config.notificationPool,'tala_notifications_v2_test'),db(config.analyticsPool,'tala_analytics_v2_test')]);
 const {row,snapshot,event}=await proof(config,orderId,method,paymentsPool);
 const adapters=deliveryConsumers(config,method,paymentsPool);
 const receipt=await publishEvent(config.integrationPool,{trustedHost:true,source:'logistics'},event);
 const ledger=await recordLabHeldAllocation(config.financePool,{orderId:row.id,restaurantId:row.restaurant_id,
  snapshot,commandKey:'m11-delivery-held-'+row.id});
 const claim=await assignLabDriverHeldClaim(config.financePool,{orderId:row.id,driverId:row.driver_id,commandKey:'m11-delivery-driver-'+row.id});
 const notification=await deliverOnce(config.integrationPool,'notifications',adapters.notifications,event.eventId);
 const analytics=await deliverOnce(config.integrationPool,'analytics',adapters.analytics,event.eventId);
 const merchant=await readMerchantFinancialBalance(config.financePool,row.restaurant_id);
 const driver=await readDriverHeldBalance(config.financePool,row.driver_id);
 return {orderId:row.id,eventId:event.eventId,duplicateEvent:receipt.duplicate,journalId:ledger.journalId,journalReplayed:ledger.replayed,
  driverClaimId:claim.claimId,driverClaimReplayed:claim.replayed,merchantPendingMinor:merchant.pendingMinor,driverPendingMinor:driver.pendingHeldMinor,
  notification,analytics,paymentMethod:method,custodySettled:false as const,withdrawable:false as const,externalTransfersEnabled:false as const,commercialReady:false as const};
}
