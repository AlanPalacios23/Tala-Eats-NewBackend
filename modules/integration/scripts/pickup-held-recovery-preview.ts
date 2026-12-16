/** Preview by default; explicit isolated maintenance apply for one synthetic pickup.
 * M3 remains the sole journal owner. No payout, provider call or order mutation.
 */
import pg from 'pg';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.ts';
// @ts-expect-error Native M3 ESM contract.
import {proposeHeldAllocation} from '../../finance/src/ledger.mjs';
// @ts-expect-error Native M3 ESM contract.
import {recordLabHeldAllocation} from '../../finance/src/store.mjs';
const pools:pg.Pool[]=[];
const appName='tala-pickup-held-'+process.pid;
let applyStarted=false;
let stage='ENV';
function need(ok:unknown){if(!ok)throw Error('PROOF_REQUIRED');}
function one<T>(rows:T[]):T{need(rows.length===1);return rows[0]!;}
async function db(key:string,name:string,writable=false){
 stage='DB_'+name;
 const u=new URL(process.env[key]??'');
 need(u.protocol==='postgresql:'&&u.hostname==='127.0.0.1'&&u.port==='15465'&&u.pathname==='/'+name&&u.username==='tala_telegram_lab'&&u.password&&!u.search&&!u.hash);
 const p=new pg.Pool({connectionString:u.href,max:1,connectionTimeoutMillis:3000,statement_timeout:5000,application_name:appName,options:'-c default_transaction_read_only='+(writable?'off':'on')});
 pools.push(p);p.on('error',()=>{});
 const d=one((await p.query("SELECT current_database() AS db,current_user AS actor,inet_server_addr()=inet '127.0.0.1' AS local,inet_server_port() AS port,current_setting('transaction_read_only') AS ro,current_setting('server_version_num')::int AS version")).rows);
 need(d.db===name&&d.actor==='tala_telegram_lab'&&d.local===true&&d.port===15465&&d.ro===(writable?'off':'on')&&d.version>=180000&&d.version<190000);
 return p;
}
async function quiet(p:pg.Pool){
 const other=one((await p.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE backend_type='client backend' AND datname LIKE 'tala_%_v2_test' AND application_name IS DISTINCT FROM $1",[appName])).rows);
 need(other.n===0);
}
async function main(){
 const prefix=(process.argv[2]??'').toLowerCase();
 const apply=process.argv[3]==='--apply';
 need(process.argv.length===(apply?4:3));
 if(apply)need(process.env.TALA_PICKUP_HELD_RECOVERY_APPROVAL==='I_APPROVE_ONE_SYNTHETIC_PICKUP_HELD_ONLY'&&prefix==='e07c18f1');
 need(/^[0-9a-f]{8}$/.test(prefix)&&process.env.NODE_ENV==='test'&&process.env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false');
 need(!['CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED','CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED'].some(k=>process.env[k]==='true')&&!process.env.STRIPE_SECRET_KEY&&!process.env.STRIPE_WEBHOOK_SECRET&&!process.env.DATABASE_URL&&!process.env.PGHOST);
 const core=await db('TELEGRAM_ORDERS_QUOTE_DB_URL','tala_core_v2_test');
 const integ=await db('TELEGRAM_STATE_DB_URL','tala_integration_v2_test');
 const stock=await db('TELEGRAM_CATALOG_DB_URL','tala_restaurants_v2_test');
 const payments=await db('TELEGRAM_DEMO_PAYMENTS_DB_URL','tala_payments_v2_test');
 const finance=await db('TELEGRAM_DEMO_FINANCE_DB_URL','tala_finance_v2_test');
 console.log('FIVE_DATABASES_READONLY=PASS');
 if(apply){stage='MAINTENANCE';await quiet(finance);console.log('LAB_CONNECTIONS_DRAINED=PASS');}
 stage='M1_ORDER';
 const o=one((await core.query("SELECT id,buyer_id,restaurant_id,status,payment_status,payment_method,fulfillment,total_minor::text,price_snapshot FROM tala_core_v2.orders WHERE left(id::text,8)=$1 LIMIT 2",[prefix])).rows);
 need(o.status==='delivered'&&o.payment_status==='paid'&&o.payment_method==='stripe'&&o.fulfillment==='pickup');
 const snapshot=requireApprovedV4Snapshot(o.price_snapshot,'pickup',o.total_minor);
 await assertStoredM1OrderLines(core,o.id,o.price_snapshot);
 need(!await hasStripeTestRefundFence(core,o.id));
 console.log('M1_FROZEN_PRICING=PASS');
 stage='M1_HANDOFF';
 const h=one((await core.query("SELECT e.event_key FROM tala_core_v2.orders o JOIN tala_core_v2.digital_pickup_pins p ON p.order_id=o.id JOIN tala_core_v2.order_events e ON e.order_id=o.id JOIN tala_core_v2.outbox b ON b.aggregate_id=o.id AND b.event_key=e.event_key WHERE o.id=$1 AND p.consumed_at IS NOT NULL AND e.actor_role='merchant' AND e.previous_status='ready' AND e.new_status='delivered' AND e.data @> '{\"pinVerified\":true,\"testOnly\":true,\"paymentMethod\":\"stripe\",\"settlementPerformed\":false}'::jsonb AND b.event_type='order.digital_pickup.delivered.test' AND b.payload->>'orderId'=o.id::text AND b.payload->>'to'='delivered'",[o.id])).rows);
 need(/^[0-9a-f]{64}$/.test(h.event_key));
 console.log('M1_PIN_AND_OUTBOX_PROOF=PASS');
 stage='M11_LINK';
 const i=one((await integ.query("SELECT intent_id,m8_payment_id,m4_customer_id,m1_buyer_id,state FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_order_id=$1 LIMIT 2",[o.id])).rows);
 need(i.state==='verified'&&i.m1_buyer_id===o.buyer_id);
 console.log('M11_LINK=PASS');
 stage='M8_PROOF';
 const p=one((await payments.query('SELECT id,order_ref,customer_ref,provider,provider_ref,state,amount_cents::text,currency FROM tala_payments_v2.payments WHERE id=$1',[i.m8_payment_id])).rows);
 need(p.provider==='stripe_test'&&p.state==='succeeded'&&p.order_ref===o.id&&p.customer_ref===i.m4_customer_id&&p.currency==='MXN'&&p.amount_cents===o.total_minor&&p.provider_ref==='pi_TalaOffline'+p.id.replace(/-/g,''));
 const facts=(await payments.query('SELECT fact_type,amount_cents::text,currency,source,refund_id,stripe_event_id FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1',[p.id])).rows;
 const confirmed=facts.filter(f=>f.fact_type==='FundsConfirmed.v1');
 need(confirmed.length===1&&confirmed[0].amount_cents===o.total_minor&&confirmed[0].currency==='MXN'&&confirmed[0].source==='stripe_test'&&confirmed[0].stripe_event_id==='evt_TalaOffline'+p.id.replace(/-/g,'')&&!facts.some(f=>f.refund_id!==null));
 need(!(await payments.query("SELECT 1 FROM tala_payments_v2.refunds WHERE payment_id=$1 AND state IN ('requested','succeeded')",[p.id])).rowCount);
 console.log('M8_OFFLINE_PROOF=PASS');
 stage='M6_HOLD';
 const hold=one((await stock.query('SELECT state,m1_order_id FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1',[i.intent_id])).rows);
 need(hold.state==='confirmed'&&hold.m1_order_id===o.id);
 console.log('M6_HOLD=PASS');
 stage='M3_PREVIEW';
 const j=proposeHeldAllocation({orderId:o.id,restaurantId:o.restaurant_id,snapshot,commandKey:'m11-digital-pickup-held-v1-'+o.id});
 const existing=await finance.query('SELECT id,event_key,snapshot_hash,restaurant_id,snapshot,lines,kind FROM tala_finance_v2.journals WHERE order_id=$1',[o.id]);
 if(existing.rowCount){
   const old=one(existing.rows);
   need(old.kind==='allocation_held'&&old.event_key===j.eventKey&&old.snapshot_hash===j.snapshotHash&&old.restaurant_id===o.restaurant_id);
   const match=one((await finance.query('SELECT snapshot=$2::jsonb AND lines=$3::jsonb AS ok FROM tala_finance_v2.journals WHERE id=$1',[old.id,JSON.stringify(j.snapshot),JSON.stringify(j.lines)])).rows);
   need(match.ok===true);
 }
 const reversals=await finance.query('SELECT 1 FROM tala_finance_v2.held_reversals WHERE order_id=$1',[o.id]);
 need(!reversals.rowCount);
 console.log('M3_EXISTING_JOURNALS='+existing.rowCount);
 console.log('M3_CANONICAL_PROPOSAL=PASS');
 for(const l of j.lines)console.log('M3_LINE='+l.accountCode+':'+l.side+':'+l.amountMinor);
 console.log('M3_PREVIEW='+ (existing.rowCount?'ALREADY_POSTED':'READY_FOR_REVIEW'));
 if(!apply){console.log('M3_WRITES=0');console.log('COMMERCIAL_READY=false');return;}
 stage='MAINTENANCE_RECHECK';await quiet(finance);
 const writer=await db('TELEGRAM_DEMO_FINANCE_DB_URL','tala_finance_v2_test',true);
 await quiet(writer);
 stage='M3_POST';
 const input={orderId:o.id,restaurantId:o.restaurant_id,snapshot,commandKey:'m11-digital-pickup-held-v1-'+o.id};
 applyStarted=true;
 const first=await recordLabHeldAllocation(writer,input);
 stage='M3_REPLAY';
 const second=await recordLabHeldAllocation(writer,input);
 need(first.status==='held'&&second.status==='held'&&first.journalId===second.journalId&&second.replayed===true);
 stage='M3_VERIFY';
 const stored=one((await finance.query('SELECT id,kind,restaurant_id,event_key,snapshot_hash,snapshot=$2::jsonb AND lines=$3::jsonb AS matches FROM tala_finance_v2.journals WHERE order_id=$1',[o.id,JSON.stringify(j.snapshot),JSON.stringify(j.lines)])).rows);
 need(stored.id===first.journalId&&stored.kind==='allocation_held'&&stored.restaurant_id===o.restaurant_id&&stored.event_key===j.eventKey&&stored.snapshot_hash===j.snapshotHash&&stored.matches===true);
 need(!(await finance.query('SELECT 1 FROM tala_finance_v2.held_reversals WHERE order_id=$1',[o.id])).rowCount);
 console.log('M3_HELD_ALLOCATION='+ (first.replayed?'ALREADY_POSTED':'POSTED'));
 console.log('M3_IDEMPOTENT_REPLAY=PASS');
 console.log('M3_JOURNAL_UNIQUE_AND_MATCHED=PASS');
 console.log('M3_RECOVERY=PASS');
 console.log('REMOTE_STRIPE_TEST=NOT_CERTIFIED');
 console.log('PAYOUTS=DISABLED');
 console.log('COMMERCIAL_READY=false');
}
main().catch(()=>{console.log('M3_PREVIEW=CHECK_FAILED_'+stage);console.log('M3_WRITES='+(applyStarted?'CHECK_EXISTING_JOURNAL_BEFORE_RETRY':'0'));console.log('COMMERCIAL_READY=false');process.exitCode=1;}).finally(async()=>{await Promise.allSettled(pools.map(p=>p.end()));});
