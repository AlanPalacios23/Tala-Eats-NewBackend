/** Connect committed M1 CASH or verified Stripe TEST delivery proof to existing M11/M5/M10/M3.
 * Host only, isolated TEST databases. No money movement or new accounting engine.
 */
import {createHash} from 'node:crypto';
import {requireLabAccountRole} from '../../users/src/auth.js';
import type {Pool} from 'pg';
import {IntegrationError,validUuid,type IntegrationEvent} from '../src/events.js';
import {publishEvent,deliverOnce} from '../src/bridge.js';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
import {COUPON_ORDER_POLICY,requireCouponOrderSnapshot} from '../src/crece-coupon-order-policy.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {readCashMerchantRemittance,readDriverCashRetention} from '../../../src/modules/orders/cash-remittance.js';
import {OrderServiceError} from '../../../src/modules/orders/checkout.js';
import {inspectM8TestChargeBalance,type M8TestClient} from './m8-test-boundary.js';
import {verifyStripeDelivery} from './stripe-test-dispatch-lab.js';
import {m1OutboxEventUuid} from './pickup-lifecycle-lab.js';
import {createM5NotificationLabConsumer} from './notifications-lab.js';
import {createAnalyticsLabConsumer} from './analytics-lab.js';
import {signAnalyticsEvent,type IssuerKeys} from '../../analytics/src/contract.js';
import {ingestAnalyticsEvent} from '../../analytics/src/analytics.js';
// @ts-expect-error M3 owns its native ESM implementation without TS declarations.
import {recordLabHeldAllocation,assignLabDriverHeldClaim,readMerchantFinancialBalance,readDriverHeldBalance,recordLabMerchantCashRemittance,recordLabDriverCashRetention,readDriverCashPlatformDue,recordLabPlatformCashReceipt,recordLabStripeTestChargePosting,recordLabStripeTestPayoutEvidence} from '../../finance/src/store.mjs';
// @ts-expect-error M3 owns native ESM audit implementation.
import {auditInternalLedger} from '../../finance/src/reconciliation.mjs';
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
type ProofConfig=Pick<Config,'ordersPool'|'restaurantsPool'|'integrationPool'>;
async function proof(config:ProofConfig,orderId:string,method:DeliveryMethod='cash',paymentsPool?:Pool){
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
 const raw=row.price_snapshot as Record<string,unknown>;
 const coupon=raw?.policyVersion===COUPON_ORDER_POLICY?requireCouponOrderSnapshot(raw,row.total_minor,'delivery'):null;
 if(coupon&&method!=='stripe')throw new IntegrationError('M11_STRIPE_PROOF_REQUIRED');
 const snapshot=coupon?{...coupon.base,policyVersion:COUPON_ORDER_POLICY,totalMinor:coupon.application.customerTotalMinor,platformGrossMinor:coupon.application.platformNetMinor,originalTotalMinor:coupon.application.originalTotalMinor,discountMinor:coupon.application.discountMinor,couponPercentBps:String(coupon.application.percentBps)}:requireApprovedV4Snapshot(row.price_snapshot,'delivery',row.total_minor);
 await assertStoredM1OrderLines(config.ordersPool,row.id,row.price_snapshot);
 const event:IntegrationEvent={schemaVersion:1,eventId:m1OutboxEventUuid(row.event_key),source:'logistics',
  kind:'logistics.delivery_completed',merchantId:row.restaurant_id,orderId:row.id,occurredAt:row.occurred_at};
 return {row,snapshot,event,coupon};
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
 const {row,snapshot,event,coupon}=await proof(config,orderId,method,paymentsPool);
 const adapters=deliveryConsumers(config,method,paymentsPool);
 const receipt=await publishEvent(config.integrationPool,{trustedHost:true,source:'logistics'},event);
 // Coupon settlement already created this immutable allocation at verified payment.
 // Check exact journal before attributing courier earnings; never create a second allocation.
 const consumed=coupon?(await config.integrationPool.query<{journal_id:string}>('SELECT journal_id FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1 AND order_id=$2',[coupon.application.holdId,row.id])).rows[0]:null;
 if(coupon){
  if(!consumed||(await config.financePool.query("SELECT 1 FROM tala_finance_v2.journals j WHERE j.id=$1 AND j.order_id=$2 AND j.restaurant_id=$3 AND j.kind='allocation_held' AND j.snapshot=$4::jsonb AND NOT EXISTS(SELECT 1 FROM tala_finance_v2.held_reversals r WHERE r.original_journal_id=j.id)",[consumed.journal_id,row.id,row.restaurant_id,JSON.stringify(snapshot)])).rowCount!==1)throw new IntegrationError('M11_CRECE_COUPON_JOURNAL_MISMATCH');
 }
 const ledger=await recordLabHeldAllocation(config.financePool,{orderId:row.id,restaurantId:row.restaurant_id,
  snapshot,commandKey:(coupon?'m11-coupon-held-':'m11-delivery-held-')+row.id});
 if(coupon&&ledger.journalId!==consumed?.journal_id)throw new IntegrationError('M11_CRECE_COUPON_JOURNAL_MISMATCH');
 const claim=await assignLabDriverHeldClaim(config.financePool,{orderId:row.id,driverId:row.driver_id,commandKey:'m11-delivery-driver-'+row.id});
 const notification=await deliverOnce(config.integrationPool,'notifications',adapters.notifications,event.eventId);
 const analytics=await deliverOnce(config.integrationPool,'analytics',adapters.analytics,event.eventId);
 const merchant=await readMerchantFinancialBalance(config.financePool,row.restaurant_id);
 const driver=await readDriverHeldBalance(config.financePool,row.driver_id);
 return {orderId:row.id,eventId:event.eventId,duplicateEvent:receipt.duplicate,journalId:ledger.journalId,journalReplayed:ledger.replayed,
  driverClaimId:claim.claimId,driverClaimReplayed:claim.replayed,merchantPendingMinor:merchant.pendingMinor,driverPendingMinor:driver.pendingHeldMinor,
  notification,analytics,paymentMethod:method,custodySettled:false as const,withdrawable:false as const,externalTransfersEnabled:false as const,commercialReady:false as const};
}

/** RC26A bounded, read-only cross-module reconciliation. M3 remains the sole
 * journal owner; M11 matches genuine M1/M6/M8 proof and driver attribution.
 * Never equate a TEST provider confirmation or cash acknowledgement with
 * bank settlement, verified physical cash remittance, or withdrawable funds.
 */
type AuditConfig=ProofConfig&{financePool:Pool;paymentsPool?:Pool};
type AuditEntry={
 orderId:string;paymentMethod:DeliveryMethod|null;
 state:'held_source_matched'|'needs_review';
 reason:string|null;totalMinor:string|null;journalId:string|null;
 merchantHeldMinor:string|null;driverHeldMinor:string|null;platformHeldMinor:string|null;
 custodyState:'driver_cash_unsettled'|'merchant_cash_dual_attested'|'stripe_test_bank_unsettled'|'platform_cash_receipt_posted_lab'|'unverified';
 merchantRemittedMinor:string|null;cashRemainingMinor:string|null;merchantRemittancePostedMinor:string|null;driverRetentionPostedMinor:string|null;platformCashDueMinor:string|null;platformCashReceiptPostedMinor:string|null;stripeProcessorFeePostedMinor:string|null;stripeNetReceivablePostedMinor:string|null;
 stripeChargeState:'not_applicable'|'unposted'|'posted'|'unverified';
 stripeGrossUnpostedMinor:string|null;stripeGrossPostedMinor:string|null;
 stripePlatformAfterFeePostedMinor:string|null;stripeFundingShortfallPostedMinor:string|null;
};
export async function auditCompletedDeliveryFinance(config:AuditConfig,host:{
 authenticated?:boolean;canAuditHeldFinance?:boolean
},orderIds:string[]){
 guard();
 if(host?.authenticated!==true||host.canAuditHeldFinance!==true)
  throw new IntegrationError('M11_FINANCE_AUDIT_FORBIDDEN');
 if(!Array.isArray(orderIds)||orderIds.length<1||orderIds.length>50)
  throw new IntegrationError('M11_FINANCE_AUDIT_SCOPE_INVALID');
 const ids=orderIds.map(validUuid);
 if(new Set(ids).size!==ids.length)throw new IntegrationError('M11_FINANCE_AUDIT_SCOPE_INVALID');
 await Promise.all([db(config.ordersPool,'tala_core_v2_test'),db(config.integrationPool,'tala_integration_v2_test'),
  db(config.restaurantsPool,'tala_restaurants_v2_test'),db(config.financePool,'tala_finance_v2_test')]);
 if(config.paymentsPool)await db(config.paymentsPool,'tala_payments_v2_test');
 const audited=await auditInternalLedger(config.financePool,{orderIds:ids,limit:ids.length}) as {
  entries:ReadonlyArray<{orderId:string;journalId:string;state:string;totalMinor:string;anomalies:readonly string[]}>
 };
 const entries:AuditEntry[]=[];
 for(const orderId of ids){
  const local=(await config.ordersPool.query<{payment_method:DeliveryMethod}>(
   "SELECT payment_method FROM tala_core_v2.orders WHERE id=$1 AND fulfillment='delivery'",[orderId])).rows[0];
  const method=local?.payment_method??null;
  const base={orderId,paymentMethod:method,state:'needs_review' as const,reason:null,totalMinor:null,journalId:null,
   merchantHeldMinor:null,driverHeldMinor:null,platformHeldMinor:null,merchantRemittedMinor:null,cashRemainingMinor:null,merchantRemittancePostedMinor:null,driverRetentionPostedMinor:null,platformCashDueMinor:null,platformCashReceiptPostedMinor:null,stripeProcessorFeePostedMinor:null,stripeNetReceivablePostedMinor:null,stripeChargeState:'unverified' as const,stripeGrossUnpostedMinor:null,stripeGrossPostedMinor:null,stripePlatformAfterFeePostedMinor:null,stripeFundingShortfallPostedMinor:null,custodyState:'unverified' as const};
  const issue=(reason:string)=>entries.push({...base,reason});
  if(method!=='cash'&&method!=='stripe'){issue('DELIVERY_NOT_FOUND');continue;}
  if(method==='stripe'&&!config.paymentsPool){issue('M8_PROOF_UNAVAILABLE');continue;}
  let verified:Awaited<ReturnType<typeof proof>>;
  try{verified=await proof(config,orderId,method,config.paymentsPool);}
  catch(e){
   // Infrastructure failures abort the batch; domain proof mismatches stay visible.
   if(!(e instanceof IntegrationError))throw e;
   issue(e.code);continue;
  }
  const {row,snapshot}=verified;
  const internal=audited.entries.find(x=>x.orderId===orderId);
  if(!internal){issue('M3_ALLOCATION_MISSING');continue;}
  if(internal.state!=='held_internally_consistent'){issue('M3_'+internal.state.toUpperCase());continue;}
  const match=(await config.financePool.query<{journal_id:string;snapshot_matches:boolean;driver_matches:boolean;reversed:boolean}>(
   "SELECT j.id AS journal_id,(j.restaurant_id=$2 AND j.snapshot=$3::jsonb) AS snapshot_matches,"+
   "EXISTS(SELECT 1 FROM tala_finance_v2.driver_held_claims c WHERE c.original_journal_id=j.id AND c.order_id=j.order_id AND c.restaurant_id=j.restaurant_id AND c.driver_id=$4 AND c.amount_minor=$5::bigint) AS driver_matches,"+
   "EXISTS(SELECT 1 FROM tala_finance_v2.held_reversals r WHERE r.original_journal_id=j.id) AS reversed "+
   "FROM tala_finance_v2.journals j WHERE j.order_id=$1 AND j.kind='allocation_held'",
   [orderId,row.restaurant_id,JSON.stringify(snapshot),row.driver_id,snapshot.driverPayableMinor])).rows[0];
  if(!match||match.journal_id!==internal.journalId||internal.totalMinor!==row.total_minor||!match.snapshot_matches){
   issue('M3_SOURCE_SNAPSHOT_MISMATCH');continue;
  }
  if(match.reversed){issue('M3_ALLOCATION_REVERSED');continue;}
  if(!match.driver_matches){issue('M3_DRIVER_CLAIM_MISMATCH');continue;}
  let remittance:Awaited<ReturnType<typeof readCashMerchantRemittance>>|null=null;
  if(method==='cash'){
   try{remittance=await readCashMerchantRemittance(config.ordersPool,orderId);}
   catch(e){if(!(e instanceof OrderServiceError))throw e;issue(e.code);continue;}
  }
  const posted=(await config.financePool.query<{amount_minor:string;source_event_key:string;driver_id:string;restaurant_id:string}>(
   'SELECT amount_minor::text,source_event_key,driver_id,restaurant_id FROM tala_finance_v2.merchant_cash_remittances WHERE order_id=$1',[orderId])).rows[0];
  if(posted&&(method!=='cash'||!remittance?.merchantAttested||posted.amount_minor!==snapshot.merchantPayableMinor||
     posted.source_event_key!==merchantRemittanceKey(orderId)||posted.driver_id!==row.driver_id||posted.restaurant_id!==row.restaurant_id)){
   issue('M3_CASH_REMITTANCE_SOURCE_MISMATCH');continue;
  }
  const retained=(await config.financePool.query<{amount_minor:string;platform_due_minor:string;source_event_key:string;driver_id:string;restaurant_id:string}>(
    'SELECT amount_minor::text,platform_due_minor::text,source_event_key,driver_id,restaurant_id FROM tala_finance_v2.driver_cash_retentions WHERE order_id=$1',[orderId])).rows[0];
  if(retained){
   if(method!=='cash'||!posted){issue('M3_DRIVER_RETENTION_SOURCE_MISMATCH');continue;}
   let evidence:Awaited<ReturnType<typeof readDriverCashRetention>>;
   try{evidence=await readDriverCashRetention(config.ordersPool,orderId);}
   catch(e){if(!(e instanceof OrderServiceError))throw e;issue(e.code);continue;}
   if(!evidence.attested||retained.amount_minor!==snapshot.driverPayableMinor||retained.platform_due_minor!==snapshot.platformGrossMinor||
     retained.source_event_key!==evidence.eventKey||retained.driver_id!==row.driver_id||retained.restaurant_id!==row.restaurant_id){
    issue('M3_DRIVER_RETENTION_SOURCE_MISMATCH');continue;
   }
  }
  const receipt=(await config.financePool.query<{amount_minor:string;driver_id:string;restaurant_id:string}>(
    'SELECT amount_minor::text,driver_id,restaurant_id FROM tala_finance_v2.platform_cash_receipts WHERE order_id=$1',[orderId])).rows[0];
  if(receipt&&(method!=='cash'||!retained||receipt.amount_minor!==retained.platform_due_minor||receipt.driver_id!==row.driver_id||receipt.restaurant_id!==row.restaurant_id)){
   issue('M3_PLATFORM_RECEIPT_SOURCE_MISMATCH');continue;
  }
  const stripePosting=(await config.financePool.query<{payment_id:string;gross_minor:string;fee_minor:string;net_minor:string}>(
   'SELECT payment_id,gross_minor::text,fee_minor::text,net_minor::text FROM tala_finance_v2.stripe_test_charge_postings WHERE order_id=$1',[orderId])).rows[0];
  if(stripePosting){
   const link=(await config.integrationPool.query<{m8_payment_id:string}>("SELECT m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_order_id=$1 AND state='verified'",[orderId])).rows[0];
   if(method!=='stripe'||posted||stripePosting.payment_id!==link?.m8_payment_id||stripePosting.gross_minor!==row.total_minor||
     BigInt(stripePosting.gross_minor)!==BigInt(stripePosting.fee_minor)+BigInt(stripePosting.net_minor)){
    issue('M3_STRIPE_CHARGE_SOURCE_MISMATCH');continue;
   }
  }
  // Posted economics only: an unposted charge has unknown fees, not a zero-fee margin.
  const postedMargin=stripePosting?BigInt(stripePosting.net_minor)-BigInt(snapshot.merchantPayableMinor)-BigInt(snapshot.driverPayableMinor):null;
  entries.push({orderId,paymentMethod:method,state:'held_source_matched',reason:null,totalMinor:row.total_minor,
   stripeChargeState:method==='cash'?'not_applicable':stripePosting?'posted':'unposted',
   stripeGrossUnpostedMinor:method==='stripe'&&!stripePosting?row.total_minor:'0',stripeGrossPostedMinor:stripePosting?.gross_minor??'0',
   stripePlatformAfterFeePostedMinor:postedMargin===null?null:String(postedMargin),
   stripeFundingShortfallPostedMinor:postedMargin===null?null:String(postedMargin<0n?-postedMargin:0n),
   stripeProcessorFeePostedMinor:stripePosting?.fee_minor??'0',stripeNetReceivablePostedMinor:stripePosting?.net_minor??'0',
   journalId:match.journal_id,merchantHeldMinor:posted?'0':snapshot.merchantPayableMinor,merchantRemittancePostedMinor:posted?.amount_minor??'0',driverHeldMinor:retained?'0':snapshot.driverPayableMinor,driverRetentionPostedMinor:retained?.amount_minor??'0',platformCashDueMinor:receipt?'0':retained?.platform_due_minor??'0',platformCashReceiptPostedMinor:receipt?.amount_minor??'0',
   platformHeldMinor:snapshot.platformGrossMinor,merchantRemittedMinor:remittance?.merchantRemittedMinor??'0',cashRemainingMinor:receipt?'0':retained?retained.platform_due_minor:remittance?.cashRemainingMinor??'0',
   custodyState:method==='cash'?(receipt?'platform_cash_receipt_posted_lab':remittance?.merchantAttested?'merchant_cash_dual_attested':'driver_cash_unsettled'):'stripe_test_bank_unsettled'});
 }
 const matched=entries.filter(x=>x.state==='held_source_matched');
 const sum=(field:'totalMinor'|'merchantHeldMinor'|'driverHeldMinor'|'platformHeldMinor'|'merchantRemittedMinor'|'cashRemainingMinor'|'merchantRemittancePostedMinor'|'driverRetentionPostedMinor'|'platformCashDueMinor'|'platformCashReceiptPostedMinor'|'stripeProcessorFeePostedMinor'|'stripeNetReceivablePostedMinor'|'stripeGrossUnpostedMinor'|'stripeGrossPostedMinor',method?:DeliveryMethod)=>
  matched.filter(x=>!method||x.paymentMethod===method).reduce((n,x)=>n+BigInt(x[field]!),0n).toString();
 return Object.freeze({currency:'MXN' as const,scope:'explicit_delivery_orders' as const,examined:ids.length,matched:matched.length,
  needsReview:ids.length-matched.length,entries:Object.freeze(entries.map(x=>Object.freeze(x))),
  cashCustodyUnsettledMinor:sum('totalMinor','cash'),stripeTestBankUnsettledMinor:sum('totalMinor','stripe'),
  cashMerchantRemittedMinor:sum('merchantRemittedMinor','cash'),cashMerchantRemittancePostedMinor:sum('merchantRemittancePostedMinor','cash'),cashCustodyRemainingMinor:sum('cashRemainingMinor','cash'),cashDriverRetentionPostedMinor:sum('driverRetentionPostedMinor','cash'),cashPlatformDueMinor:sum('platformCashDueMinor','cash'),cashPlatformReceiptPostedMinor:sum('platformCashReceiptPostedMinor','cash'),
  // Legacy stripeTestBankUnsettledMinor remains gross; do not use it as net cash.
  stripeProcessorFeePostedMinor:sum('stripeProcessorFeePostedMinor','stripe'),stripeNetReceivablePostedMinor:sum('stripeNetReceivablePostedMinor','stripe'),
  stripeGrossUnpostedMinor:sum('stripeGrossUnpostedMinor','stripe'),stripeGrossPostedMinor:sum('stripeGrossPostedMinor','stripe'),
  stripeChargesUnposted:matched.filter(x=>x.stripeChargeState==='unposted').length,
  stripeChargesPosted:matched.filter(x=>x.stripeChargeState==='posted').length,
  stripePlatformAfterFeePostedMinor:matched.filter(x=>x.stripeChargeState==='posted').reduce((n,x)=>n+BigInt(x.stripePlatformAfterFeePostedMinor!),0n).toString(),
  stripeFundingShortfallPostedMinor:matched.filter(x=>x.stripeChargeState==='posted').reduce((n,x)=>n+BigInt(x.stripeFundingShortfallPostedMinor!),0n).toString(),
  merchantHeldMinor:sum('merchantHeldMinor'),driverHeldMinor:sum('driverHeldMinor'),platformHeldMinor:sum('platformHeldMinor'),
  availableMinor:'0' as const,withdrawalsAuthorized:false as const,externallyReconciled:false as const,
  crossDatabaseAtomic:false as const,commercialReady:false as const});
}

const merchantRemittanceKey=(orderId:string)=>createHash('sha256').update('cash.merchant.remittance.v1|'+orderId+'|merchant').digest('hex');
/** Host-only exact bilateral proof to M3; repeated calls recover a committed
 * posting. This does not settle the driver's remainder or authorize cash-out.
 */
export async function postVerifiedMerchantCashRemittance(config:AuditConfig,host:{
 authenticated?:boolean;canPostCashRemittance?:boolean
},orderId:string){
 guard();
 if(host?.authenticated!==true||host.canPostCashRemittance!==true)throw new IntegrationError('M11_CASH_REMITTANCE_POST_FORBIDDEN');
 const id=validUuid(orderId);
 await db(config.financePool,'tala_finance_v2_test');
 const {row,snapshot}=await proof(config,id,'cash');
 const remittance=await readCashMerchantRemittance(config.ordersPool,id);
 if(!remittance.driverAttested||!remittance.merchantAttested||remittance.merchantRemittedMinor!==snapshot.merchantPayableMinor)
  throw new IntegrationError('M11_CASH_REMITTANCE_NOT_PROVEN');
 const checked=await auditCompletedDeliveryFinance(config,{authenticated:true,canAuditHeldFinance:true},[id]);
 if(checked.matched!==1)throw new IntegrationError('M11_CASH_REMITTANCE_LEDGER_MISMATCH');
 const posted=await recordLabMerchantCashRemittance(config.financePool,{orderId:id,restaurantId:row.restaurant_id,driverId:row.driver_id,
  amountMinor:snapshot.merchantPayableMinor,sourceEventKey:merchantRemittanceKey(id)});
 const merchant=await readMerchantFinancialBalance(config.financePool,row.restaurant_id);
 return {orderId:id,remittanceId:String(posted.remittanceId),replayed:Boolean(posted.replayed),
  merchantRemittancePostedMinor:snapshot.merchantPayableMinor,merchantPendingMinor:String(merchant.pendingMinor),
  cashRemainingMinor:remittance.cashRemainingMinor,custodySettled:false as const,
  withdrawalsAuthorized:false as const,commercialReady:false as const};
}

export async function postVerifiedDriverCashRetention(config:AuditConfig,host:{authenticated?:boolean;canPostDriverCashRetention?:boolean},orderId:string){
 guard();
 if(host?.authenticated!==true||host.canPostDriverCashRetention!==true)throw new IntegrationError('M11_DRIVER_RETENTION_POST_FORBIDDEN');
 const id=validUuid(orderId);await db(config.financePool,'tala_finance_v2_test');
 const {row,snapshot}=await proof(config,id,'cash');
 const evidence=await readDriverCashRetention(config.ordersPool,id);
 if(!evidence.attested||evidence.amountMinor!==snapshot.driverPayableMinor||evidence.platformDueMinor!==snapshot.platformGrossMinor)
  throw new IntegrationError('M11_DRIVER_RETENTION_NOT_PROVEN');
 const checked=await auditCompletedDeliveryFinance(config,{authenticated:true,canAuditHeldFinance:true},[id]);
 if(checked.matched!==1||checked.entries[0]?.merchantRemittancePostedMinor!==snapshot.merchantPayableMinor)
  throw new IntegrationError('M11_DRIVER_RETENTION_LEDGER_MISMATCH');
 const p=await recordLabDriverCashRetention(config.financePool,{orderId:id,restaurantId:row.restaurant_id,driverId:row.driver_id,amountMinor:evidence.amountMinor,platformDueMinor:evidence.platformDueMinor,sourceEventKey:evidence.eventKey});
 const balance=await readDriverHeldBalance(config.financePool,row.driver_id),due=await readDriverCashPlatformDue(config.financePool,row.driver_id);
 return {orderId:id,retentionId:String(p.retentionId),replayed:Boolean(p.replayed),driverPendingMinor:String(balance.pendingHeldMinor),
  driverRetainedMinor:evidence.amountMinor,platformDueMinor:evidence.platformDueMinor,driverTotalPlatformDueMinor:String(due.platformDueMinor),
  custodySettled:false as const,withdrawalsAuthorized:false as const,commercialReady:false as const};
}

/** Internal authorized staff attestation. Digest is a unique reference to a
 * receipt reviewed by staff, not proof of bank deposit or cash verification.
 * No HTTP route; commercial approval and M9 dedicated grant remain required.
 */
export async function postStaffPlatformCashReceipt(config:AuditConfig&{usersPool:Pool;usersPasswordPepper:Buffer},host:{
 authenticated?:boolean;canPostPlatformCashReceipt?:boolean
},input:{sessionToken:string;orderId:string;operationId:string;amountMinor:string;evidenceSha256:string}){
 guard();
 if(host?.authenticated!==true||host.canPostPlatformCashReceipt!==true)throw new IntegrationError('M11_PLATFORM_RECEIPT_FORBIDDEN');
 await Promise.all([db(config.financePool,'tala_finance_v2_test'),db(config.usersPool,'tala_users_v2_test')]);
 const id=validUuid(input.orderId),op=validUuid(input.operationId);
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['staff','owner']});
 if(typeof input.evidenceSha256!=='string'||!/^[a-f0-9]{64}$/.test(input.evidenceSha256))throw new IntegrationError('M11_PLATFORM_RECEIPT_EVIDENCE_INVALID');
 const {row,snapshot}=await proof(config,id,'cash');
 if(input.amountMinor!==snapshot.platformGrossMinor||input.amountMinor==='0')throw new IntegrationError('M11_PLATFORM_RECEIPT_AMOUNT_MISMATCH');
 const checked=await auditCompletedDeliveryFinance(config,{authenticated:true,canAuditHeldFinance:true},[id]);
 if(checked.matched!==1||checked.entries[0]?.driverRetentionPostedMinor!==snapshot.driverPayableMinor||
   checked.entries[0]?.merchantRemittancePostedMinor!==snapshot.merchantPayableMinor)
  throw new IntegrationError('M11_PLATFORM_RECEIPT_LEDGER_MISMATCH');
 const p=await recordLabPlatformCashReceipt(config.financePool,{orderId:id,restaurantId:row.restaurant_id,driverId:row.driver_id,
  staffId:actor.userId,operationId:op,amountMinor:input.amountMinor,evidenceSha256:input.evidenceSha256});
 const due=await readDriverCashPlatformDue(config.financePool,row.driver_id);
 return {orderId:id,receiptId:String(p.receiptId),replayed:Boolean(p.replayed),amountMinor:input.amountMinor,
  driverTotalPlatformDueMinor:String(due.platformDueMinor),internalCashDueCleared:true as const,
  bankReconciled:false as const,custodySettled:false as const,withdrawalsAuthorized:false as const,commercialReady:false as const};
}

/** Read-only M3/M8 comparison for one completed TEST delivery.
 * Stripe transaction availability is not a bank deposit or payout authority.
 * Fees reduce platform margin in this preview; original shares stay frozen.
 */
export async function inspectCompletedStripeTestBalance(config:AuditConfig&{paymentsPool:Pool},client:M8TestClient,host:{
 authenticated?:boolean;canInspectStripeTestBalance?:boolean
},orderId:string){
 guard();
 if(host?.authenticated!==true||host.canInspectStripeTestBalance!==true)throw new IntegrationError('M11_STRIPE_BALANCE_FORBIDDEN');
 const id=validUuid(orderId);
 const {row,snapshot}=await proof(config,id,'stripe',config.paymentsPool);
 const checked=await auditCompletedDeliveryFinance(config,{authenticated:true,canAuditHeldFinance:true},[id]);
 if(checked.matched!==1)throw new IntegrationError('M11_STRIPE_BALANCE_LEDGER_MISMATCH');
 const {intent}=await verifyStripeDelivery(config,id,['delivered']);
 const b=await inspectM8TestChargeBalance(config.paymentsPool,client,{actorId:intent.m4_customer_id,canMonitorPayments:true},intent.m8_payment_id);
 if(b.paymentId!==intent.m8_payment_id||b.currency!=='MXN'||b.livemode!==false||String(b.grossCents)!==row.total_minor)
  throw new IntegrationError('M11_STRIPE_BALANCE_AMOUNT_MISMATCH');
 const again=await auditCompletedDeliveryFinance(config,{authenticated:true,canAuditHeldFinance:true},[id]);
 if(again.matched!==1||again.entries[0]?.journalId!==checked.entries[0]?.journalId)
  throw new IntegrationError('M11_STRIPE_BALANCE_LEDGER_CHANGED');
 const shares=BigInt(snapshot.merchantPayableMinor)+BigInt(snapshot.driverPayableMinor);
 const net=BigInt(b.netCents),margin=net-shares;
 return Object.freeze({orderId:id,currency:'MXN' as const,paymentId:b.paymentId,chargeId:b.chargeId,balanceTransactionId:b.balanceTransactionId,
  grossMinor:String(b.grossCents),processorFeeMinor:String(b.feeCents),netMinor:String(b.netCents),
  stripeBalanceStatus:b.status,availableOn:b.availableOn,merchantHeldMinor:snapshot.merchantPayableMinor,driverHeldMinor:snapshot.driverPayableMinor,
  platformGrossMinor:snapshot.platformGrossMinor,platformAfterProcessorFeeMinor:String(margin),
  fundingShortfallMinor:String(margin<0n?-margin:0n),providerBalanceObserved:true as const,bankReconciled:false as const,
  availableForWithdrawalMinor:'0' as const,withdrawalsAuthorized:false as const,financialWrites:false as const,commercialReady:false as const});
}

/** Re-read M8 evidence; caller cannot supply fees or transaction IDs. */
export async function postVerifiedStripeTestCharge(config:AuditConfig&{paymentsPool:Pool},client:M8TestClient,host:{
 authenticated?:boolean;canPostStripeTestCharge?:boolean
},orderId:string){
 guard();
 if(host?.authenticated!==true||host.canPostStripeTestCharge!==true)throw new IntegrationError('M11_STRIPE_CHARGE_POST_FORBIDDEN');
 const id=validUuid(orderId);
 const observed=await inspectCompletedStripeTestBalance(config,client,{authenticated:true,canInspectStripeTestBalance:true},id);
 const {row}=await proof(config,id,'stripe',config.paymentsPool);
 const p=await recordLabStripeTestChargePosting(config.financePool,{orderId:id,restaurantId:row.restaurant_id,paymentId:observed.paymentId,
  balanceTransactionId:observed.balanceTransactionId,grossMinor:observed.grossMinor,feeMinor:observed.processorFeeMinor,netMinor:observed.netMinor});
 return {orderId:id,postingId:String(p.postingId),replayed:Boolean(p.replayed),grossMinor:observed.grossMinor,
  feeMinor:observed.processorFeeMinor,netMinor:observed.netMinor,platformAfterProcessorFeeMinor:observed.platformAfterProcessorFeeMinor,
  fundingShortfallMinor:observed.fundingShortfallMinor,bankReconciled:false as const,
  availableForWithdrawalMinor:'0' as const,withdrawalsAuthorized:false as const,commercialReady:false as const};
}


/** Exact, bounded automatic TEST payout cohort matching existing M3 postings.
 * No bank attestation, persisted settlement, release of funds or payout creation.
 */
export async function inspectCompletedStripeTestPayout(config:AuditConfig&{paymentsPool:Pool},client:M8TestClient,host:{
 authenticated?:boolean;canInspectStripeTestPayout?:boolean
},input:{payoutId:string;orderIds:string[]}){
 guard();
 if(host?.authenticated!==true||host.canInspectStripeTestPayout!==true)
  throw new IntegrationError('M11_STRIPE_PAYOUT_FORBIDDEN');
 if(!input||typeof input.payoutId!=='string'||!/^po_[A-Za-z0-9]{4,128}$/.test(input.payoutId)||
    !Array.isArray(input.orderIds)||input.orderIds.length<1||input.orderIds.length>10)
  throw new IntegrationError('M11_STRIPE_PAYOUT_SCOPE_INVALID');
 const ids=input.orderIds.map(x=>validUuid(x).toLowerCase());
 if(new Set(ids).size!==ids.length)throw new IntegrationError('M11_STRIPE_PAYOUT_SCOPE_INVALID');
 if(typeof client.retrieveAutomaticPayout!=='function')throw new IntegrationError('M11_STRIPE_PAYOUT_CLIENT_REQUIRED');
 const read=()=>auditCompletedDeliveryFinance(config,{authenticated:true,canAuditHeldFinance:true},ids);
 const before=await read();
 if(before.matched!==ids.length||before.entries.some(x=>x.paymentMethod!=='stripe'||x.stripeChargeState!=='posted'))
  throw new IntegrationError('M11_STRIPE_PAYOUT_POSTINGS_REQUIRED');
 const matched=[];
 for(const id of ids){
  const observed=await inspectCompletedStripeTestBalance(config,client,{authenticated:true,canInspectStripeTestBalance:true},id);
  const p=(await config.financePool.query<{id:string;payment_id:string;balance_transaction_id:string;gross_minor:string;fee_minor:string;net_minor:string}>(
   'SELECT id,payment_id,balance_transaction_id,gross_minor::text,fee_minor::text,net_minor::text FROM tala_finance_v2.stripe_test_charge_postings WHERE order_id=$1',[id])).rows[0];
  if(!p||observed.stripeBalanceStatus!=='available'||p.payment_id!==observed.paymentId||
     p.balance_transaction_id!==observed.balanceTransactionId||p.gross_minor!==observed.grossMinor||
     p.fee_minor!==observed.processorFeeMinor||p.net_minor!==observed.netMinor)
   throw new IntegrationError('M11_STRIPE_PAYOUT_POSTING_MISMATCH');
  matched.push({orderId:id,postingId:p.id,chargeId:observed.chargeId,balanceTransactionId:p.balance_transaction_id,
   grossMinor:p.gross_minor,feeMinor:p.fee_minor,netMinor:p.net_minor});
 }
 const payout=await client.retrieveAutomaticPayout(input.payoutId);
 if(payout.payoutId!==input.payoutId||payout.currency!=='MXN'||payout.livemode!==false||payout.providerPaid!==true||
    payout.transactions.length!==matched.length||new Set(matched.map(x=>x.balanceTransactionId)).size!==matched.length||
    new Set(payout.transactions.map(x=>x.balanceTransactionId)).size!==payout.transactions.length||
    !Number.isSafeInteger(payout.amountCents)||payout.amountCents<1)
  throw new IntegrationError('M11_STRIPE_PAYOUT_COHORT_MISMATCH');
 for(const entry of matched){
  const fact=payout.transactions.find(x=>x.balanceTransactionId===entry.balanceTransactionId);
  if(!fact||fact.chargeId!==entry.chargeId||String(fact.grossCents)!==entry.grossMinor||
     String(fact.feeCents)!==entry.feeMinor||String(fact.netCents)!==entry.netMinor)
   throw new IntegrationError('M11_STRIPE_PAYOUT_COHORT_MISMATCH');
 }
 const total=matched.reduce((n,x)=>n+BigInt(x.netMinor),0n);
 if(total!==BigInt(payout.amountCents))throw new IntegrationError('M11_STRIPE_PAYOUT_TOTAL_MISMATCH');
 const after=await read();
 if(after.matched!==ids.length||after.entries.some(x=>x.stripeChargeState!=='posted')||
    JSON.stringify(before.entries)!==JSON.stringify(after.entries))
  throw new IntegrationError('M11_STRIPE_PAYOUT_LEDGER_CHANGED');
 return Object.freeze({payoutId:payout.payoutId,currency:'MXN' as const,payoutAmountMinor:String(total),
  payoutBalanceTransactionId:payout.payoutBalanceTransactionId,arrivalDate:payout.arrivalDate,
  orders:Object.freeze(matched.map(x=>Object.freeze(x))),cohortMatched:true as const,providerPaid:true as const,
  bankReconciled:false as const,financialWrites:false as const,availableForWithdrawalMinor:'0' as const,
  withdrawalsAuthorized:false as const,commercialReady:false as const});
}

/** Durable evidence only: verify again through M8, then persist in M3.
 * The caller cannot supply amounts, charge IDs or bank confirmation.
 */
export async function recordVerifiedStripeTestPayout(config:AuditConfig&{paymentsPool:Pool},client:M8TestClient,host:{
 authenticated?:boolean;canRecordStripeTestPayout?:boolean
},input:{payoutId:string;orderIds:string[]}){
 guard();
 if(host?.authenticated!==true||host.canRecordStripeTestPayout!==true)
  throw new IntegrationError('M11_STRIPE_PAYOUT_RECORD_FORBIDDEN');
 const observed=await inspectCompletedStripeTestPayout(config,client,{authenticated:true,canInspectStripeTestPayout:true},input);
 const stored=await recordLabStripeTestPayoutEvidence(config.financePool,observed);
 return Object.freeze({payoutId:observed.payoutId,payoutAmountMinor:observed.payoutAmountMinor,
  replayed:Boolean(stored.replayed),providerPaidObserved:true as const,evidenceRecorded:true as const,
  bankReconciled:false as const,availableForWithdrawalMinor:'0' as const,withdrawalsAuthorized:false as const,commercialReady:false as const});
}
