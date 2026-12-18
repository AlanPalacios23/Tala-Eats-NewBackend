/** Host-only, bounded cross-module diagnostic for the existing Crece Wallet.
 * This checks a recent M3 sample against local M1/M6/M8/M11 hosted evidence.
 * No network, financial writes, payment operations, HTTP route or commercial claim.
 */
import {validUuid,IntegrationError} from '../src/events.js';
import {isDeepStrictEqual} from 'node:util';
import {auditCompletedNativeHostedFoodOrderLab,requireNativeHostedAuditLab,type NativeHostedAuditConfig} from './native-food-hosted-audit-lab.js';
import {auditCompletedDineInWalletLab} from './dine-in-wallet-audit-lab.js';
import {auditCompletedCouponRefundWalletLab,auditCompletedUnpostedRefundWalletLab} from './crece-wallet-refund-audit-lab.js';
import {inspectPendingCreceRefundWalletLab} from './crece-wallet-pending-refund-audit-lab.js';
// @ts-expect-error M3 native ESM contract.
import {readMerchantWalletSnapshot} from '../../finance/src/store.mjs';
// @ts-expect-error M3 native ESM contract.
import {auditInternalLedger} from '../../finance/src/reconciliation.mjs';
type Config=NativeHostedAuditConfig;
type Host={authenticated?:boolean;canAuditHeldFinance?:boolean};
type Snapshot={
 singleSnapshotVerified:boolean;
 balance:{restaurantId:string;currency:string;source:string;pendingMinor:string;availableMinor:string;withdrawable:boolean};
 statement:{restaurantId:string;currency:string;source:string;balanceAvailableMinor:string;withdrawalsAuthorized:boolean;hasMore:boolean;entries:ReadonlyArray<{orderId:string;kind:string;pendingDeltaMinor:string}>}
};
type Audit={examined:number;withdrawalsAuthorized:boolean;entries:ReadonlyArray<{orderId:string;state:string;availableMinor:string}>};
type OrderRow={id:string;payment_method:string;fulfillment:string;status:string;payment_status:string;version:string};
const deny=()=>{throw new IntegrationError('M11_CRECE_WALLET_RECONCILIATION_DENIED');};
function admitted(host:Host){
 if(host?.authenticated!==true||host.canAuditHeldFinance!==true||
    process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||
    process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||
    process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||
    process.env.CORE_V2_WRITES_ENABLED==='true'||process.env.CORE_V2_INTEGRATION_WRITES_ENABLED==='true')return deny();
}
export async function auditCreceBranchWalletLab(c:Config,host:Host,input:{storeId:string;branchId:string}){
 admitted(host);
 await requireNativeHostedAuditLab(c);
 if(!input||Object.keys(input).length!==2||!Object.hasOwn(input,'storeId')||!Object.hasOwn(input,'branchId'))return deny();
 const store=validUuid(input.storeId),branch=validUuid(input.branchId);
 const link=async()=>{
  const rows=(await c.integrationPool.query<{m1_restaurant_id:string}>(
   'SELECT m1_restaurant_id FROM tala_integration_v2.branch_catalog_links WHERE m6_store_id=$1 AND m6_branch_id=$2',[store,branch])).rows;
  if(rows.length!==1)return deny();
  return validUuid(rows[0]!.m1_restaurant_id);
 };
 const merchant=await link();
 const snapshot=async()=>{
  const x=await readMerchantWalletSnapshot(c.financePool,merchant) as Snapshot;
  if(x.singleSnapshotVerified!==true||x.balance.restaurantId!==merchant||x.statement.restaurantId!==merchant||
     x.balance.currency!=='MXN'||x.statement.currency!=='MXN'||x.balance.source!=='internal_accounting_only'||
     x.statement.source!=='internal_accounting_only'||x.balance.availableMinor!=='0'||x.statement.balanceAvailableMinor!=='0'||
     x.balance.withdrawable!==false||x.statement.withdrawalsAuthorized!==false||typeof x.statement.hasMore!=='boolean'||
     !Array.isArray(x.statement.entries)||x.statement.entries.length>25)return deny();
  return x;
 };
 const first=await snapshot();
 const ids=[...new Set(first.statement.entries.map(x=>validUuid(x.orderId)))];
 const scopedOrders=async()=>ids.length?(await c.ordersPool.query<OrderRow>(
  'SELECT id,payment_method,fulfillment,status,payment_status,version::text FROM tala_core_v2.orders WHERE id=ANY($1::uuid[]) AND restaurant_id=$2 ORDER BY id',[ids,merchant])).rows:[];
 const orders=await scopedOrders();
 // Refunds before held allocation never enter the M3 wallet. Inspect an
 // independent, bounded branch sample, not a complete refund history.
 const recentRefunds=async()=>(await c.ordersPool.query<OrderRow>("SELECT id,payment_method,fulfillment,status,payment_status,version::text FROM tala_core_v2.orders WHERE restaurant_id=$1 AND payment_method='stripe' AND status='cancelled' AND payment_status='refunded' ORDER BY updated_at DESC,id LIMIT 26",[merchant])).rows;
 const refunds=await recentRefunds();
 // Active M1 fences can precede both final cancellation and M3 allocation.
 // Exclude the guarded failed-review resolution and the finalised M1 sample.
 const recentPendingRefunds=async()=>(await c.ordersPool.query<OrderRow>(`SELECT o.id,o.payment_method,o.fulfillment,o.status,o.payment_status,o.version::text FROM tala_core_v2.orders o
  WHERE o.restaurant_id=$1 AND o.payment_method='stripe' AND NOT(o.status='cancelled' AND o.payment_status='refunded')
  AND EXISTS(SELECT 1 FROM tala_core_v2.outbox f WHERE f.aggregate_id=o.id AND f.event_type='order.refund.requested.test'
   AND NOT EXISTS(SELECT 1 FROM tala_core_v2.outbox x WHERE x.aggregate_id=o.id AND x.event_type='order.dine_in.refund.failed.reviewed.test' AND x.payload->>'operationId'=f.payload->>'operationId'))
  ORDER BY o.updated_at DESC,o.id LIMIT 26`,[merchant])).rows;
 const pendingRefunds=await recentPendingRefunds();
 if(orders.length!==ids.length)return deny();
 const m3=ids.length?await auditInternalLedger(c.financePool,{orderIds:ids,limit:25}) as Audit:null;
 if(m3&&(m3.examined!==ids.length||m3.withdrawalsAuthorized!==false||
    m3.entries.length!==ids.length||ids.some(id=>m3.entries.filter(x=>x.orderId===id).length!==1)||
    m3.entries.some(x=>x.availableMinor!=='0'||!['held_internally_consistent','fully_reversed','needs_review'].includes(x.state))))return deny();
 const matchedPostedRefunds=new Set<string>();
 let matched=0,hostedFoodMatched=0,dineInMatched=0,refundMatched=0,hostedRefundMatched=0,offlineRefundMatched=0,needsReview=0,cashOutsideScope=0,dineInOutsideScope=0,otherOutsideScope=0;
 for(const order of orders){
  admitted(host);
  const entry=m3?.entries.find(x=>x.orderId===order.id);
  if(!entry||entry.state==='needs_review'){needsReview++;continue;}
  if(order.payment_method==='cash'){cashOutsideScope++;continue;}
  if(entry.state==='fully_reversed'&&order.payment_method==='stripe'){
   try{
    const evidence=await auditCompletedCouponRefundWalletLab(c,{orderId:order.id,restaurantId:merchant,storeId:store,branchId:branch});
    if(evidence.status!=='FULL_COUPON_REFUND_INTERNAL_AUDIT_PASS'||evidence.availableMinor!=='0'||evidence.remoteStripeTestCertified!==false)needsReview++;
    else{matched++;refundMatched++;matchedPostedRefunds.add(order.id);if(evidence.source==='hosted_test')hostedRefundMatched++;else offlineRefundMatched++;}
   }catch{needsReview++;}
   continue;
  }
  if(order.fulfillment==='dine_in'){
   if(order.payment_method!=='stripe'){dineInOutsideScope++;continue;}
   try{
    const evidence=await auditCompletedDineInWalletLab(c,{orderId:order.id,restaurantId:merchant,storeId:store,branchId:branch});
    if(evidence.status!=='HOSTED_DINE_IN_INTERNAL_AUDIT_PASS'||evidence.availableMinor!=='0'||evidence.remoteStripeTestCertified!==false)needsReview++;
    else{matched++;dineInMatched++;}
   }catch{needsReview++;}
   continue;
  }
  if(order.payment_method!=='stripe'||!['pickup','delivery'].includes(order.fulfillment)){
   otherOutsideScope++;continue;
  }
  try{
   const evidence=await auditCompletedNativeHostedFoodOrderLab(c,order.id,merchant);
   if(evidence.status!=='HOSTED_FOOD_INTERNAL_AUDIT_PASS'||evidence.availableMinor!=='0'||evidence.remoteStripeTestCertified!==false)needsReview++;
   else{matched++;hostedFoodMatched++;}
  }catch{needsReview++;} // No source errors, identifiers or credentials returned.
 }
 // Keep the independent refund sample separate from M3 movement counts.
 let refundSamplePostedMatched=0,refundSampleUnpostedMatched=0,refundSampleNeedsReview=0;
 for(const order of refunds.slice(0,25)){
  admitted(host);
  try{
   const id=validUuid(order.id),scope={orderId:id,restaurantId:merchant,storeId:store,branchId:branch};
   if(ids.includes(id)){
    if(matchedPostedRefunds.has(id))refundSamplePostedMatched++;else refundSampleNeedsReview++;
    continue; // Never certify/count the same posted order twice in this sample.
   }
   const journal=await c.financePool.query("SELECT 1 FROM tala_finance_v2.journals WHERE order_id=$1",[id]);
   if(journal.rowCount===1){
    const evidence=await auditCompletedCouponRefundWalletLab(c,scope);
    if(evidence.status!=='FULL_COUPON_REFUND_INTERNAL_AUDIT_PASS'||evidence.availableMinor!=='0'||evidence.remoteStripeTestCertified!==false)refundSampleNeedsReview++;
    else refundSamplePostedMatched++;
   }else if(journal.rowCount===0){
    const evidence=await auditCompletedUnpostedRefundWalletLab(c,scope);
    if(evidence.status!=='FULL_UNPOSTED_REFUND_INTERNAL_AUDIT_PASS'||evidence.availableMinor!=='0'||evidence.remoteStripeTestCertified!==false)refundSampleNeedsReview++;
    else refundSampleUnpostedMatched++;
   }else refundSampleNeedsReview++;
  }catch{refundSampleNeedsReview++;}
 }
 // Pending/confirmed-but-not-compensated are not successful refunds. The
 // diagnostic never retries a request or advances the cancellation.
 let pendingSampleFenceOnly=0,pendingSampleAwaitingProvider=0,pendingSampleConfirmedWaitingCompensation=0,pendingSampleNeedsReview=0;
 for(const order of pendingRefunds.slice(0,25)){
  admitted(host);
  try{
   const evidence=await inspectPendingCreceRefundWalletLab(c,{orderId:order.id,restaurantId:merchant,storeId:store,branchId:branch});
   if(evidence.availableMinor!=='0'||evidence.financialWrites!==false||evidence.remoteStripeTestCertified!==false)pendingSampleNeedsReview++;
   else if(evidence.state==='fence_only')pendingSampleFenceOnly++;
   else if(evidence.state==='awaiting_provider')pendingSampleAwaitingProvider++;
   else if(evidence.state==='confirmed_waiting_compensation')pendingSampleConfirmedWaitingCompensation++;
   else pendingSampleNeedsReview++;
  }catch{pendingSampleNeedsReview++;}
 }
 // A stable before/after read is not an atomic cross-database snapshot.
 if(await link()!==merchant||!isDeepStrictEqual(await snapshot(),first)||!isDeepStrictEqual(await scopedOrders(),orders)||!isDeepStrictEqual(await recentRefunds(),refunds)||!isDeepStrictEqual(await recentPendingRefunds(),pendingRefunds))
  throw new IntegrationError('M11_CRECE_WALLET_RECONCILIATION_CHANGED');
 admitted(host);
 const outsideScope=cashOutsideScope+dineInOutsideScope+otherOutsideScope;
 return Object.freeze({
  state:needsReview||refundSampleNeedsReview||pendingSampleNeedsReview||pendingSampleConfirmedWaitingCompensation?'needs_review':pendingRefunds.length?'refunds_pending':outsideScope?'partial_scope':!ids.length?(refunds.length?'recent_refund_sample_matched':'no_recent_movements'):refundMatched||refunds.length?'recent_wallet_sample_matched':'recent_hosted_sample_matched',
  sampledMovements:first.statement.entries.length,sampledOrders:ids.length,matched,hostedFoodMatched,dineInMatched,refundMatched,hostedRefundMatched,offlineRefundMatched,needsReview,
  cashOutsideScope,dineInOutsideScope,otherOutsideScope,hasMore:first.statement.hasMore,
  refundSampledOrders:Math.min(refunds.length,25),refundSampleHasMore:refunds.length>25,refundSamplePostedMatched,refundSampleUnpostedMatched,refundSampleNeedsReview,
  refundSampleLimit:25,
  pendingSampledOrders:Math.min(pendingRefunds.length,25),pendingSampleHasMore:pendingRefunds.length>25,pendingSampleFenceOnly,pendingSampleAwaitingProvider,pendingSampleConfirmedWaitingCompensation,pendingSampleNeedsReview,pendingSampleLimit:25,
  sampleLimit:25,source:'M3_M8_LOCAL_TEST_EVIDENCE' as const,
  crossDatabaseAtomic:false as const,completeReconciliation:false as const,remoteStripeTestCertified:false as const,
  bankReconciled:false as const,availableMinor:'0' as const,withdrawalsAuthorized:false as const,
  financialWrites:false as const,commercialReady:false as const
 });
}
