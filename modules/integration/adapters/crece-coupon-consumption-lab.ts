/** Coupon-aware M3 held allocation and immutable M11 consumption. Internal
 * only, called under existing checkout lock with verified M8 facts. */
import type {Pool,PoolClient} from 'pg';
import {requireCouponOrderSnapshot,type CouponApplication} from '../src/crece-coupon-order-policy.js';
import type {M8ReadPayment} from './m8-test-boundary.js';
import {recordLabHeldAllocation,readMerchantFinancialBalance}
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
export async function checkCouponApplicationLab(c:PoolClient,i:Intent,row:Order){
 const q=requireCouponOrderSnapshot(row.price_snapshot,row.total_minor),a=q.application;
 const b=(await c.query<{hold_id:string;rule_id:string;actor_id:string;evidence_id:string;original_total_minor:string;discount_minor:string;customer_total_minor:string;platform_net_minor:string}>('SELECT hold_id,rule_id,actor_id,evidence_id,original_total_minor::text,discount_minor::text,customer_total_minor::text,platform_net_minor::text FROM tala_integration_v2.crece_coupon_lab_applications WHERE intent_id=$1',[i.intent_id])).rows[0];
 if(!b||b.hold_id!==a.holdId||b.rule_id!==a.ruleId||b.actor_id!==i.m4_customer_id||b.evidence_id!==row.price_snapshot.customizationEvidenceId||b.original_total_minor!==a.originalTotalMinor||b.discount_minor!==a.discountMinor||b.customer_total_minor!==a.customerTotalMinor||b.platform_net_minor!==a.platformNetMinor||i.m1_buyer_id!==row.buyer_id||i.m1_order_id!==row.id)throw Error('M11_CRECE_COUPON_APPLICATION_MISMATCH');
 return q;
}
export async function recordCouponConsumptionLab(c:PoolClient,financePool:Pool,i:Intent,row:Order,p:M8ReadPayment){
 couponSettlementGuard();
 const q=await checkCouponApplicationLab(c,i,row),a:CouponApplication=q.application;
 const facts=p.stripeTestFacts.filter(x=>x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.currency==='MXN'&&x.refundId===null&&x.amountCents===p.amountCents);
 if(p.state!=='succeeded'||p.provider!=='stripe_test'||p.orderRef!==row.id||p.customerRef!==i.m4_customer_id||p.id!==i.m8_payment_id||p.currency!=='MXN'||String(p.amountCents)!==row.total_minor||facts.length!==1||p.refunds.some(x=>x.state==='requested'||x.state==='succeeded'))throw Error('M11_CRECE_COUPON_PAYMENT_PROOF_REQUIRED');
 const db=(await financePool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(db?.name!=='tala_finance_v2_test'||db.local!==true)throw Error('M11_CRECE_COUPON_FINANCE_DB_ONLY');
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
