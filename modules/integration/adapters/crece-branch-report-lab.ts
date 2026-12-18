/** Private branch-scoped M10 report and CSV. No payment or ledger claim. */
import type {Pool} from 'pg';
import {merchantAnalytics} from '../../analytics/src/analytics.js';
import {IntegrationError,validUuid} from '../src/events.js';
const fields=['ordersCompleted','ordersCanceled','deliveriesCompleted','paymentsConfirmed','refundsConfirmed','orderGmvCents','paymentsCents','refundsCents','netPaymentFlowCents'] as const;
const fail=(code:string):never=>{throw new IntegrationError(code);};
function day(v:unknown):v is string{
 return typeof v==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
}
export async function readCreceBranchReportLab(config:{integrationPool:Pool;analyticsPool:Pool},input:{actorId:string;storeId:string;branchId:string;from:string;to:string}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')return fail('M11_CRECE_COMMERCIAL_DISABLED');
 const storeId=validUuid(input.storeId),branchId=validUuid(input.branchId),actor=validUuid(input.actorId);
 if(!day(input.from)||!day(input.to)||input.to<input.from||Date.parse(input.to)-Date.parse(input.from)>30*86400000||input.to>new Date().toISOString().slice(0,10))return fail('M11_CRECE_REPORT_RANGE_INVALID');
 const dbs=await Promise.all([config.integrationPool.query<{db:string}>('SELECT current_database() AS db'),config.analyticsPool.query<{db:string}>('SELECT current_database() AS db')]);
 if(dbs[0].rows[0]?.db!=='tala_integration_v2_test'||dbs[1].rows[0]?.db!=='tala_analytics_v2_test')return fail('M11_CRECE_LAB_ONLY');
 const link=async()=> (await config.integrationPool.query<{m1_restaurant_id:string;created_at:Date}>('SELECT m1_restaurant_id,created_at FROM tala_integration_v2.branch_catalog_links WHERE m6_store_id=$1 AND m6_branch_id=$2',[storeId,branchId])).rows[0];
 const before=await link();
 if(!before)return fail('M11_CRECE_REPORT_BRANCH_NOT_LINKED');
 // Exclude any partial day predating the immutable branch link.
 const linked=new Date(before.created_at),first=new Date(Math.ceil(linked.getTime()/86400000)*86400000).toISOString().slice(0,10);
 if(input.from<first)return fail('M11_CRECE_REPORT_BEFORE_LINK');
 const merchantId=validUuid(before.m1_restaurant_id);
 const report=await merchantAnalytics(config.analyticsPool,{actorId:actor,authenticated:true,merchantId,canReadMerchantAnalytics:true},merchantId,input.from,input.to);
 const after=await link();
 if(!after||after.m1_restaurant_id!==before.m1_restaurant_id||new Date(after.created_at).getTime()!==linked.getTime())return fail('M11_CRECE_REPORT_LINK_CHANGED');
 const dates=new Set<string>();
 for(const row of report.days){
  if(!day(row.date)||row.date<input.from||row.date>input.to||dates.has(row.date))return fail('M11_CRECE_REPORT_SOURCE_INVALID');
  dates.add(row.date);
 }
 // M10's two read statements can observe different snapshots; reject any mismatch.
 for(const key of fields){
  if(!/^-?\d+$/.test(report.totals[key])||report.days.some(row=>!/^\d+$/.test(row[key])&&!(key==='netPaymentFlowCents'&&/^-?\d+$/.test(row[key]))))return fail('M11_CRECE_REPORT_SOURCE_INVALID');
  if(report.days.reduce((sum,row)=>sum+BigInt(row[key]),0n)!==BigInt(report.totals[key]))return fail('M11_CRECE_REPORT_SNAPSHOT_CHANGED');
 }
 // Independently derive the same UTC rows from the immutable M10 ingestion
 // journal. The signed issuer was verified when each event entered M10.
 // This proves rollup consistency only, not completeness of upstream delivery.
 const events=await config.analyticsPool.query<{date:string;ordersCompleted:string;ordersCanceled:string;deliveriesCompleted:string;paymentsConfirmed:string;refundsConfirmed:string;orderGmvCents:string;paymentsCents:string;refundsCents:string;netPaymentFlowCents:string;invalid:string}>(
  `SELECT event_day::text AS date,
  count(*) FILTER(WHERE kind='order.completed')::text AS "ordersCompleted",
  count(*) FILTER(WHERE kind='order.canceled')::text AS "ordersCanceled",
  count(*) FILTER(WHERE kind='delivery.completed')::text AS "deliveriesCompleted",
  count(*) FILTER(WHERE kind='payment.confirmed')::text AS "paymentsConfirmed",
  count(*) FILTER(WHERE kind='refund.confirmed')::text AS "refundsConfirmed",
  coalesce(sum(amount_cents) FILTER(WHERE kind='order.completed'),0)::text AS "orderGmvCents",
  coalesce(sum(amount_cents) FILTER(WHERE kind='payment.confirmed'),0)::text AS "paymentsCents",
  coalesce(sum(amount_cents) FILTER(WHERE kind='refund.confirmed'),0)::text AS "refundsCents",
  (coalesce(sum(amount_cents) FILTER(WHERE kind='payment.confirmed'),0)-coalesce(sum(amount_cents) FILTER(WHERE kind='refund.confirmed'),0))::text AS "netPaymentFlowCents",
  count(*) FILTER(WHERE NOT (
    (kind IN ('order.completed','order.canceled') AND issuer='orders') OR
    (kind='delivery.completed' AND issuer='logistics') OR
    (kind IN ('payment.confirmed','refund.confirmed') AND issuer='payments')
  ))::text AS invalid
  FROM tala_analytics_v2.ingested_events
  WHERE merchant_id=$1 AND event_day BETWEEN $2::date AND $3::date
  GROUP BY event_day ORDER BY event_day`,[merchantId,input.from,input.to]);
 if(events.rows.length!==report.days.length)return fail('M11_CRECE_REPORT_SOURCE_DRIFT');
 for(const observed of events.rows){
  const row=report.days.find(r=>r.date===observed.date);
  if(!row||observed.invalid!=='0'||fields.some(k=>observed[k]!==row[k]))return fail('M11_CRECE_REPORT_SOURCE_DRIFT');
 }
 const totals=Object.fromEntries(fields.map(k=>[k,report.totals[k]])) as Record<typeof fields[number],string>;
 const days=report.days.map(row=>({date:row.date,...Object.fromEntries(fields.map(k=>[k,row[k]]))})) as Array<{date:string}&Record<typeof fields[number],string>>;
 // Fixed header + strict numeric/date values only; negative numeric net flow is not arbitrary spreadsheet formula.
 const csv=['date,'+fields.join(','),...days.map(row=>[row.date,...fields.map(k=>row[k])].join(','))].join('\r\n')+'\r\n';
 return {branchId,from:input.from,to:input.to,timeZone:'UTC' as const,currency:'MXN' as const,days,totals,csv,source:'M10' as const,ingestedEventsMatch:true as const,derivedNotLedger:true as const,sourceCompletenessVerified:false as const,commercialReady:false as const,financialWrites:false as const};
}
