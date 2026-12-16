/** F01: reconcile exactly the three accepted synthetic orders, read only.
 * Not a global balance, real Stripe settlement or payout certification.
 */
import pg from 'pg';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.js';
// @ts-expect-error M3 native ESM contracts.
import {proposeHeldAllocation} from '../../finance/src/ledger.mjs';
// @ts-expect-error M3 native ESM contracts.
import {auditInternalLedger} from '../../finance/src/reconciliation.mjs';
const expected=[
 {prefix:'e07c18f1',mode:'pickup',total:'27285',merchant:'21165',driver:'0',platform:'6120'},
 {prefix:'28e7efdb',mode:'pickup',total:'42100',merchant:'32868',driver:'0',platform:'9232'},
 {prefix:'8506bfe9',mode:'delivery',total:'23160',merchant:'14940',driver:'3200',platform:'5020'}
] as const;
const pools:pg.Pool[]=[];
let stage='ENV';
function need(ok:unknown,code:string){if(!ok)throw Error(code);}
function one<T>(rows:T[]):T{need(rows.length===1,'EXPECTED_UNIQUE');return rows[0]!;}
async function main(){
 const e=process.env;
 need(process.argv.length===2,'INVALID_MODE');
 need(e.NODE_ENV==='test'&&e.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&e.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&e.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL==='I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY'&&e.TALA_TELEGRAM_FINANCE_APPROVAL==='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY','LAB_GUARD');
 need(!['CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED','CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED'].some(k=>e[k]==='true')&&!e.DATABASE_URL&&!e.PGHOST&&!e.STRIPE_SECRET_KEY&&!e.STRIPE_WEBHOOK_SECRET,'UNSAFE_CONFIG');
 stage='DB_CONFIG';
 const base=new URL(e.TELEGRAM_STATE_DB_URL??'');
 need(base.protocol==='postgresql:'&&base.hostname==='127.0.0.1'&&base.port==='15465'&&base.username==='tala_telegram_lab'&&base.password&&base.pathname==='/tala_integration_v2_test'&&!base.search&&!base.hash,'LAB_ONLY');
 async function pool(name:string){
  const u=new URL(base);u.pathname='/'+name;
  const p=new pg.Pool({connectionString:u.href,max:2,connectionTimeoutMillis:3000,statement_timeout:10000,options:'-c default_transaction_read_only=on'});pools.push(p);p.on('error',()=>{});
  const d=one((await p.query("SELECT current_database() AS db,current_user AS actor,inet_server_addr()=inet '127.0.0.1' AS local,inet_server_port() AS port,current_setting('transaction_read_only') AS ro,current_setting('server_version_num')::int AS version")).rows);
  need(d.db===name&&d.actor==='tala_telegram_lab'&&d.local===true&&d.port===15465&&d.ro==='on'&&d.version>=180000&&d.version<190000,'LAB_ONLY');
  return p;
 }
 const core=await pool('tala_core_v2_test'),integration=await pool('tala_integration_v2_test'),restaurants=await pool('tala_restaurants_v2_test'),payments=await pool('tala_payments_v2_test'),finance=await pool('tala_finance_v2_test');
 console.log('FIVE_READONLY_DATABASES=PASS');
 const ids:string[]=[],rows:Array<{order:string;total:string;merchant:string;driver:string;platform:string}>=[];
 for(const ex of expected){
  stage='SOURCE_'+ex.prefix.toUpperCase();
  const o=one((await core.query("SELECT id,buyer_id,restaurant_id,total_minor::text,price_snapshot,fulfillment FROM tala_core_v2.orders WHERE left(id::text,8)=$1 AND status='delivered' AND payment_status='paid' AND payment_method='stripe'",[ex.prefix])).rows);
  need(o.fulfillment===ex.mode&&o.total_minor===ex.total,'ORDER_SCOPE_MISMATCH');
  const snap=requireApprovedV4Snapshot(o.price_snapshot,ex.mode,o.total_minor);
  await assertStoredM1OrderLines(core,o.id,o.price_snapshot);
  need(snap.merchantPayableMinor===ex.merchant&&snap.driverPayableMinor===ex.driver&&snap.platformGrossMinor===ex.platform&&!await hasStripeTestRefundFence(core,o.id),'ALLOCATION_MISMATCH');
  const i=one((await integration.query("SELECT i.intent_id,i.m8_payment_id,i.m4_customer_id FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.branch_catalog_links b ON b.m6_store_id=i.store_id AND b.m6_branch_id=i.branch_id WHERE i.m1_order_id=$1 AND i.state='verified' AND i.m1_buyer_id=$2 AND b.m1_restaurant_id=$3",[o.id,o.buyer_id,o.restaurant_id])).rows);
  const p=one((await payments.query("SELECT id,provider_ref FROM tala_payments_v2.payments WHERE id=$1 AND order_ref=$2 AND customer_ref=$3 AND amount_cents=$4 AND currency='MXN' AND provider='stripe_test' AND state='succeeded'",[i.m8_payment_id,o.id,i.m4_customer_id,o.total_minor])).rows);
  const ref='TalaOffline'+p.id.replace(/-/g,'');
  const facts=(await payments.query("SELECT fact_type,amount_cents::text,currency,source,refund_id,stripe_event_id FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1",[p.id])).rows;
  need(p.provider_ref==='pi_'+ref&&facts.length===1&&facts[0]?.fact_type==='FundsConfirmed.v1'&&facts[0]?.amount_cents===o.total_minor&&facts[0]?.currency==='MXN'&&facts[0]?.source==='stripe_test'&&facts[0]?.refund_id===null&&facts[0]?.stripe_event_id==='evt_'+ref&&!(await payments.query("SELECT 1 FROM tala_payments_v2.refunds WHERE payment_id=$1 AND state IN ('requested','succeeded')",[p.id])).rowCount,'OFFLINE_PROOF_REQUIRED');
  need((await restaurants.query("SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND state='confirmed' AND m1_order_id=$2",[i.intent_id,o.id])).rowCount===1,'HOLD_MISMATCH');
  const terminal=one((await core.query("SELECT count(*)::int AS n FROM tala_core_v2.order_events WHERE order_id=$1 AND new_status='delivered'",[o.id])).rows);
  need(terminal.n===1,'TERMINAL_EVENT_MISMATCH');
  stage='JOURNAL_'+ex.prefix.toUpperCase();
  const commandKey=(ex.mode==='pickup'?'m11-digital-pickup-held-v1-':'m11-delivery-held-')+o.id;
  const proposal=proposeHeldAllocation({orderId:o.id,restaurantId:o.restaurant_id,snapshot:snap,commandKey});
  const j=one((await finance.query("SELECT id,kind,event_key,snapshot_hash,restaurant_id,snapshot=$2::jsonb AND lines=$3::jsonb AS matches FROM tala_finance_v2.journals WHERE order_id=$1",[o.id,JSON.stringify(proposal.snapshot),JSON.stringify(proposal.lines)])).rows);
  need(j.kind==='allocation_held'&&j.event_key===proposal.eventKey&&j.snapshot_hash===proposal.snapshotHash&&j.restaurant_id===o.restaurant_id&&j.matches===true,'JOURNAL_MISMATCH');
  need(!(await finance.query('SELECT 1 FROM tala_finance_v2.held_reversals WHERE order_id=$1',[o.id])).rowCount&&!(await finance.query('SELECT 1 FROM tala_finance_v2.stripe_test_charge_postings WHERE original_journal_id=$1',[j.id])).rowCount,'SETTLEMENT_SCOPE_MISMATCH');
  const claims=(await finance.query("SELECT original_journal_id,driver_id,amount_minor::text FROM tala_finance_v2.driver_held_claims WHERE order_id=$1",[o.id])).rows;
  if(ex.mode==='delivery'){
   const d=one((await core.query('SELECT driver_id FROM tala_core_v2.order_driver_assignments WHERE order_id=$1',[o.id])).rows);
   const cl=one(claims);need(cl.original_journal_id===j.id&&cl.driver_id===d.driver_id&&cl.amount_minor===ex.driver,'DRIVER_CLAIM_MISMATCH');
  }else need(claims.length===0,'PICKUP_DRIVER_CLAIM');
  ids.push(o.id);rows.push({order:ex.prefix,total:snap.totalMinor,merchant:snap.merchantPayableMinor,driver:snap.driverPayableMinor,platform:snap.platformGrossMinor});
  console.log('ORDER_'+ex.prefix.toUpperCase()+'=PASS');
 }
 stage='AGGREGATE';
 const audit=await auditInternalLedger(finance,{orderIds:ids,limit:10});
 need(audit.examined===3&&audit.consistent===3&&audit.reversed===0&&audit.needsReview===0&&audit.withdrawalsAuthorized===false&&audit.entries.every((x:{state:string;availableMinor:string})=>x.state==='held_internally_consistent'&&x.availableMinor==='0'),'LEDGER_AUDIT_MISMATCH');
 const sum=(k:'total'|'merchant'|'driver'|'platform')=>rows.reduce((n,x)=>n+BigInt(x[k]),0n);
 need(sum('total')===92545n&&sum('merchant')===68973n&&sum('driver')===3200n&&sum('platform')===20372n&&sum('total')===sum('merchant')+sum('driver')+sum('platform'),'AGGREGATE_MISMATCH');
 console.table(rows);
 console.log('TOTAL_MINOR='+sum('total'));console.log('MERCHANT_MINOR='+sum('merchant'));console.log('DRIVER_MINOR='+sum('driver'));console.log('PLATFORM_MINOR='+sum('platform'));console.log('DIFFERENCE_MINOR=0');console.log('SCOPED_AVAILABLE_MINOR=0');console.log('THREE_ORDER_RECONCILIATION=PASS');
}
main().catch(e=>{const code=e?.code??e?.message;console.log('FAILED_STAGE='+stage);console.log('ERROR_CODE='+(/^[A-Z0-9_]{1,80}$/.test(code??'')?code:'UNKNOWN'));process.exitCode=1;}).finally(async()=>{await Promise.allSettled(pools.map(p=>p.end()));console.log('DATABASE_WRITES=0');console.log('REMOTE_STRIPE_TEST=NOT_CERTIFIED');console.log('PAYOUTS=DISABLED');console.log('COMMERCIAL_READY=false');});
