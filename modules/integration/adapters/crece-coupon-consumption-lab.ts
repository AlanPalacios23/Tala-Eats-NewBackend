/** Coupon-aware M3 held allocation and immutable M11 consumption. Internal
 * only, called under existing checkout lock with verified M8 facts. */
import type {Pool,PoolClient} from 'pg';
import {requireCouponOrderSnapshot,type CouponApplication} from '../src/crece-coupon-order-policy.js';
import type {M8ReadPayment} from './m8-test-boundary.js';
import {recordLabHeldAllocation,readMerchantFinancialBalance,reverseLabHeldAllocation}
// @ts-expect-error M3 native ESM, no TS declaration
 from '../../finance/src/store.mjs';
import {auditInternalLedger}
// @ts-expect-error M3 native ESM, no TS declaration
 from '../../finance/src/reconciliation.mjs';
export function couponSettlementGuard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL!=='I_APPROVE_SYNTHETIC_COUPON_HELD_ACCOUNTING_ONLY')throw Error('M11_CRECE_COUPON_SETTLEMENT_DISABLED');
}
type Order={id:string;restaurant_id:string;buyer_id:string;total_minor:string;price_snapshot:Record<string,unknown>};
type Intent={intent_id:string;m4_customer_id:string;m1_buyer_id:string;m1_order_id:string|null;m8_payment_id:string|null};
export function deliveryCouponSettlementGuard(){
 couponSettlementGuard();
 if(process.env.TALA_NATIVE_DELIVERY_COUPON_SETTLEMENT_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_SETTLEMENT_ONLY'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('M11_CRECE_DELIVERY_COUPON_SETTLEMENT_DISABLED');
}
export async function checkCouponApplicationLab(c:PoolClient,i:Intent,row:Order,fulfillment:'pickup'|'delivery'='pickup'){
 if(fulfillment==='delivery')deliveryCouponSettlementGuard();
 return readCouponApplicationProof(c,i,row,fulfillment);
}
async function readCouponApplicationProof(c:PoolClient,i:Intent,row:Order,fulfillment:'pickup'|'delivery'){
 const q=requireCouponOrderSnapshot(row.price_snapshot,row.total_minor,fulfillment),a=q.application;
 const b=(await c.query<{hold_id:string;rule_id:string;actor_id:string;evidence_id:string;delivery_evidence_id:string|null;original_total_minor:string;discount_minor:string;customer_total_minor:string;platform_net_minor:string}>('SELECT hold_id,rule_id,actor_id,evidence_id,delivery_evidence_id,original_total_minor::text,discount_minor::text,customer_total_minor::text,platform_net_minor::text FROM tala_integration_v2.crece_coupon_lab_applications WHERE intent_id=$1',[i.intent_id])).rows[0];
 if(!b||b.hold_id!==a.holdId||b.rule_id!==a.ruleId||b.actor_id!==i.m4_customer_id||b.evidence_id!==row.price_snapshot.customizationEvidenceId||(fulfillment==='delivery'?b.delivery_evidence_id!==b.evidence_id:b.delivery_evidence_id!==null)||b.original_total_minor!==a.originalTotalMinor||b.discount_minor!==a.discountMinor||b.customer_total_minor!==a.customerTotalMinor||b.platform_net_minor!==a.platformNetMinor||i.m1_buyer_id!==row.buyer_id||i.m1_order_id!==row.id)throw Error('M11_CRECE_COUPON_APPLICATION_MISMATCH');
 return q;
}
export async function recordCouponConsumptionLab(c:PoolClient,financePool:Pool,i:Intent,row:Order,p:M8ReadPayment,fulfillment:'pickup'|'delivery'='pickup'){
 couponSettlementGuard();
 const q=await checkCouponApplicationLab(c,i,row,fulfillment),a:CouponApplication=q.application;
 const facts=p.stripeTestFacts.filter(x=>x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.currency==='MXN'&&x.refundId===null&&x.amountCents===p.amountCents);
 if(p.state!=='succeeded'||p.provider!=='stripe_test'||p.orderRef!==row.id||p.customerRef!==i.m4_customer_id||p.id!==i.m8_payment_id||p.currency!=='MXN'||String(p.amountCents)!==row.total_minor||facts.length!==1||p.refunds.some(x=>x.state==='requested'||x.state==='succeeded'))throw Error('M11_CRECE_COUPON_PAYMENT_PROOF_REQUIRED');
 const db=(await financePool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(db?.name!=='tala_finance_v2_test'||db.local!==true)throw Error('M11_CRECE_COUPON_FINANCE_DB_ONLY');
 if((await c.query('SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[a.holdId])).rowCount)throw Error('M11_CRECE_COUPON_RELEASE_CONFLICT');
 const snapshot={...q.base,policyVersion:'pilot-2026-12-v4-crece-platform-coupon-lab',totalMinor:a.customerTotalMinor,platformGrossMinor:a.platformNetMinor,originalTotalMinor:a.originalTotalMinor,discountMinor:a.discountMinor,couponPercentBps:String(a.percentBps)};
 const journal=await recordLabHeldAllocation(financePool,{orderId:row.id,restaurantId:row.restaurant_id,snapshot,commandKey:'m11-coupon-held-'+row.id});
 const audit=await auditInternalLedger(financePool,{orderIds:[row.id],limit:1});
 if(audit.consistent!==1||audit.reversed!==0||audit.entries[0]?.journalId!==journal.journalId||audit.entries[0]?.totalMinor!==row.total_minor)throw Error('M11_CRECE_COUPON_JOURNAL_MISMATCH');
 const f=facts[0]!;
 await c.query('INSERT INTO tala_integration_v2.crece_coupon_lab_consumptions(hold_id,order_id,payment_id,journal_id,event_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[a.holdId,row.id,p.id,journal.journalId,f.eventId]);
 const prior=(await c.query<{order_id:string;payment_id:string;journal_id:string;event_id:string}>('SELECT order_id,payment_id,journal_id,event_id FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[a.holdId])).rows[0];
 if(!prior||prior.order_id!==row.id||prior.payment_id!==p.id||prior.journal_id!==journal.journalId||prior.event_id!==f.eventId)throw Error('M11_CRECE_COUPON_CONSUMPTION_CONFLICT');
 const balance=await readMerchantFinancialBalance(financePool,row.restaurant_id);
 return {journalId:journal.journalId,couponConsumed:true as const,discountMinor:a.discountMinor,merchantHeldMinor:q.base.merchantPayableMinor,platformHeldMinor:a.platformNetMinor,merchantPendingMinor:balance.pendingMinor,availableMinor:'0' as const,withdrawable:false as const};
}

/** Preflight and final compensation for the existing M11 full-refund fence.
 * Only held allocations are reversible; a consumed coupon is never erased.
 * Its capacity is restored after a verified full refund and M3 reversal. */
export async function checkCouponRefundLab(c:PoolClient,financePool:Pool,i:Intent,row:Order,p:M8ReadPayment,allowReversed=false,fulfillment:'pickup'|'delivery'='pickup'){
 couponSettlementGuard();
 if(fulfillment==='delivery'){deliveryCouponSettlementGuard();if(process.env.TALA_NATIVE_DELIVERY_COUPON_REFUND_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_COUPON_REFUND_ONLY')throw Error('M11_CRECE_COUPON_REFUND_DISABLED');}
 if(process.env.TALA_TELEGRAM_CUSTOM_COUPON_REFUND_APPROVAL!=='I_APPROVE_SYNTHETIC_FULL_COUPON_REFUND_ONLY')throw Error('M11_CRECE_COUPON_REFUND_DISABLED');
 return readCouponRefundProof(c,financePool,i,row,p,allowReversed,fulfillment);
}
/** Diagnostic proof only: no operation approval, writer or refund request.
 * Requires an isolated TEST connection in a read-only transaction. */
export async function readCouponRefundAuditProofLab(c:PoolClient,financePool:Pool,i:Intent,row:Order,p:M8ReadPayment,fulfillment:'pickup'|'delivery'){
 const target=(await c.query<{name:string;local:boolean;ro:string}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local,current_setting('transaction_read_only') AS ro")).rows[0];
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||target?.name!=='tala_integration_v2_test'||target.local!==true||target.ro!=='on')throw Error('M11_CRECE_COUPON_REFUND_AUDIT_DENIED');
 return readCouponRefundProof(c,financePool,i,row,p,true,fulfillment);
}
async function readCouponRefundProof(c:PoolClient,financePool:Pool,i:Intent,row:Order,p:M8ReadPayment,allowReversed:boolean,fulfillment:'pickup'|'delivery'){
 const q=await readCouponApplicationProof(c,i,row,fulfillment);
 const db=(await financePool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(db?.name!=='tala_finance_v2_test'||db.local!==true)throw Error('M11_CRECE_COUPON_FINANCE_DB_ONLY');
 const consumed=(await c.query<{order_id:string;payment_id:string;journal_id:string;event_id:string}>('SELECT order_id,payment_id,journal_id,event_id FROM tala_integration_v2.crece_coupon_lab_consumptions WHERE hold_id=$1',[q.application.holdId])).rows[0];
 if(!consumed||consumed.order_id!==row.id||consumed.payment_id!==p.id||p.id!==i.m8_payment_id||!p.stripeTestFacts.some(x=>x.eventId===consumed.event_id&&x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.currency==='MXN'&&x.refundId===null&&x.amountCents===p.amountCents))throw Error('M11_CRECE_COUPON_CONSUMPTION_CONFLICT');
 const audit=await auditInternalLedger(financePool,{orderIds:[row.id],limit:1});
 if(audit.consistent!==1||(!allowReversed&&audit.reversed!==0)||audit.entries[0]?.journalId!==consumed.journal_id||audit.entries[0]?.totalMinor!==row.total_minor)throw Error('M11_CRECE_COUPON_JOURNAL_MISMATCH');
 const posted=await financePool.query('SELECT 1 FROM tala_finance_v2.stripe_test_charge_postings WHERE original_journal_id=$1',[consumed.journal_id]);
 if(posted.rowCount)throw Error('M11_CRECE_COUPON_REFUND_MANUAL_REVIEW');
 return {application:q.application,journalId:consumed.journal_id};
}
export async function compensateCouponRefundLab(c:PoolClient,financePool:Pool,i:Intent,row:Order,p:M8ReadPayment,refundId:string,fulfillment:'pickup'|'delivery'='pickup'){
 const q=await checkCouponRefundLab(c,financePool,i,row,p,true,fulfillment);
 if(!p.refunds.some(x=>x.id===refundId&&x.state==='succeeded'&&x.amountCents===p.amountCents)||p.stripeTestFacts.filter(x=>x.type==='ProviderRefundConfirmed.v1'&&x.source==='stripe_test'&&x.currency==='MXN'&&x.refundId===refundId&&x.amountCents===p.amountCents).length!==1)throw Error('M11_STRIPE_FULL_REFUND_PROOF_REQUIRED');
 const reversed=await reverseLabHeldAllocation(financePool,{orderId:row.id,commandKey:'m11-coupon-refund-'+refundId});
 const audit=await auditInternalLedger(financePool,{orderIds:[row.id],limit:1});
 if(reversed.originalJournalId!==q.journalId||audit.consistent!==1||audit.reversed!==1)throw Error('M11_CRECE_COUPON_JOURNAL_MISMATCH');
 // Use the existing immutable release table; serialize against capacity reads.
 await c.query('BEGIN');
 try{
  await c.query("SET LOCAL lock_timeout='3000ms'");
  await c.query('SELECT id FROM tala_integration_v2.crece_coupon_lab_rules WHERE id=$1 FOR UPDATE',[q.application.ruleId]);
  await c.query('INSERT INTO tala_integration_v2.crece_coupon_lab_releases(hold_id,operation_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[q.application.holdId,refundId]);
  const release=(await c.query<{operation_id:string}>('SELECT operation_id FROM tala_integration_v2.crece_coupon_lab_releases WHERE hold_id=$1',[q.application.holdId])).rows[0];
  if(release?.operation_id!==refundId)throw Error('M11_CRECE_COUPON_RELEASE_CONFLICT');
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
 return {journalId:q.journalId,reversalId:reversed.reversalId,couponCapacityRestored:true as const,withdrawable:false as const};
}
