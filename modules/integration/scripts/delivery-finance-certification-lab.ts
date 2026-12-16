/** Private Kali acceptance harness, not a new worker. One explicitly chosen
 * synthetic order + the existing DEMO driver. No Stripe requests or payouts.
 * --list is read only; --run requires operator approval, stops after 15 min
 * or two completed cycles, then audits the original journal and claim.
 */
import pg from 'pg';
import {createHmac} from 'node:crypto';
import {validUuid} from '../src/events.js';
import {runLogisticsRuntimeLab} from '../adapters/logistics-runtime-lab.js';
import {verifyStripeDelivery} from '../adapters/stripe-test-dispatch-lab.js';
import {readM8TestPayment} from '../adapters/m8-test-boundary.js';
import {auditCompletedDeliveryFinance} from '../adapters/completed-delivery-consumers-lab.js';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
import {hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.js';
const pools:pg.Pool[]=[];
let stage='ENV',mayWrite=false;
function need(ok:unknown,code:string){if(!ok)throw Error(code);}
function one<T>(rows:T[]):T{need(rows.length===1,'SCOPE_NOT_UNIQUE');return rows[0]!;}
async function main(){
 const [mode,id,...extra]=process.argv.slice(2);
 const run=mode==='--run';
 need(extra.length===0&&((mode==='--list'&&!id)||(run&&id)),'INVALID_MODE');
 const e=process.env;
 need(e.NODE_ENV==='test'&&e.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&e.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&e.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED==='true'&&e.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL==='I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY'&&e.TALA_TELEGRAM_FINANCE_APPROVAL==='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY','LAB_GUARD');
 const flags=['CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED','CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED'];
 need(flags.every(k=>e[k]===undefined||e[k]==='false')&&!e.DATABASE_URL&&!e.PGHOST&&!e.STRIPE_SECRET_KEY&&!e.STRIPE_WEBHOOK_SECRET,'UNSAFE_CONFIG');
 if(run)need(e.TALA_DELIVERY_CERTIFICATION_APPROVAL==='I_APPROVE_ONE_SYNTHETIC_DELIVERY_WORKER_CERTIFICATION','RUN_NOT_APPROVED');
 const order=run?validUuid(id):null;
 need(/^[a-f0-9]{64}$/.test(e.TELEGRAM_DEMO_ACCOUNT_KEY??''),'KEY_REQUIRED');
 stage='DB_CONFIG';
 const base=new URL(e.TELEGRAM_STATE_DB_URL??'');
 need(base.protocol==='postgresql:'&&base.hostname==='127.0.0.1'&&base.port==='15465'&&base.username==='tala_telegram_lab'&&base.password&&base.pathname==='/tala_integration_v2_test'&&!base.search&&!base.hash,'LAB_ONLY');
 async function pool(name:string,writable=false){
  const u=new URL(base);u.pathname='/'+name;
  const ro=!(run&&writable);
  const p=new pg.Pool({connectionString:u.href,max:6,connectionTimeoutMillis:3000,statement_timeout:15000,application_name:'tala-delivery-certification-'+process.pid,options:'-c default_transaction_read_only='+(ro?'on':'off')});pools.push(p);p.on('error',()=>{});
  const d=one((await p.query("SELECT current_database() AS db,current_user AS actor,inet_server_addr()=inet '127.0.0.1' AS local,inet_server_port() AS port,current_setting('transaction_read_only') AS ro,current_setting('server_version_num')::int AS version")).rows);
  need(d.db===name&&d.actor==='tala_telegram_lab'&&d.local===true&&d.port===15465&&d.ro===(ro?'on':'off')&&d.version>=180000&&d.version<190000,'LAB_ONLY');
  return p;
 }
 const ordersPool=await pool('tala_core_v2_test',true);
 stage='SCOPE';
 const actor=one((await ordersPool.query<{id:string}>("SELECT a.id FROM tala_core_v2.accounts a JOIN tala_core_v2.driver_profiles d ON d.account_id=a.id WHERE a.email='telegram-demo-driver@example.test' AND a.role='driver' AND a.is_active AND d.approved")).rows);
 const merchant=one((await ordersPool.query<{id:string}>("SELECT id FROM tala_core_v2.accounts WHERE email='telegram-demo-merchant@example.test' AND role='merchant' AND is_active")).rows);
 if(!run){
  const rows=await ordersPool.query("SELECT o.id,o.status,o.total_minor::text FROM tala_core_v2.orders o WHERE o.fulfillment='delivery' AND o.payment_method='stripe' AND o.payment_status='paid' AND o.status='ready' AND EXISTS(SELECT 1 FROM tala_core_v2.restaurant_memberships m WHERE m.restaurant_id=o.restaurant_id AND m.member_id=$1 AND m.is_active) ORDER BY o.created_at DESC LIMIT 10",[merchant.id]);
  console.table(rows.rows);console.log('READY_CANDIDATES='+rows.rowCount);console.log('DATABASE_WRITES=0');return;
 }
 const target=one((await ordersPool.query("SELECT o.id,o.status,o.total_minor::text,o.price_snapshot FROM tala_core_v2.orders o WHERE o.id=$1 AND o.fulfillment='delivery' AND o.payment_method='stripe' AND o.payment_status='paid' AND o.status IN ('ready','delivered') AND EXISTS(SELECT 1 FROM tala_core_v2.restaurant_memberships m WHERE m.restaurant_id=o.restaurant_id AND m.member_id=$2 AND m.is_active)",[order,merchant.id])).rows);
 const assigned=await ordersPool.query<{driver_id:string}>('SELECT driver_id FROM tala_core_v2.order_driver_assignments WHERE order_id=$1',[order]);
 need(target.status==='ready'?assigned.rowCount===0:assigned.rowCount===1&&assigned.rows[0]?.driver_id===actor.id,'DRIVER_SCOPE_MISMATCH');
 const snapshot=requireApprovedV4Snapshot(target.price_snapshot,'delivery',target.total_minor);
 const kid='worker01',derive=(label:string)=>createHmac('sha256',Buffer.from(e.TELEGRAM_DEMO_ACCOUNT_KEY!,'hex')).update(label).digest();
 const c={ordersPool,integrationPool:await pool('tala_integration_v2_test',true),restaurantsPool:await pool('tala_restaurants_v2_test',true),paymentsPool:await pool('tala_payments_v2_test'),usersPool:await pool('tala_users_v2_test'),financePool:await pool('tala_finance_v2_test',true),notificationPool:await pool('tala_notifications_v2_test',true),analyticsPool:await pool('tala_analytics_v2_test',true),kid,keys:{orders:{[kid]:derive('delivery-worker:orders')},logistics:{[kid]:derive('delivery-worker:logistics')},payments:{[kid]:derive('delivery-worker:payments')}},usersPasswordPepper:derive('password-pepper')};
 console.log('EIGHT_LAB_DATABASES=PASS');
 stage='OFFLINE_PROOF';
 const proof=await verifyStripeDelivery(c,order!,[target.status]);
 const pay=await readM8TestPayment(c.paymentsPool,{actorId:proof.intent.m4_customer_id,canReadPayments:true},proof.intent.m8_payment_id);
 const ref='TalaOffline'+proof.intent.m8_payment_id.replace(/-/g,'');
 const stored=one((await c.paymentsPool.query('SELECT provider_ref FROM tala_payments_v2.payments WHERE id=$1',[proof.intent.m8_payment_id])).rows);
 const facts=pay.stripeTestFacts.filter(x=>x.type==='FundsConfirmed.v1');
 need(stored.provider_ref==='pi_'+ref&&facts.length===1&&facts[0]?.eventId==='evt_'+ref&&facts[0]?.amountCents===pay.amountCents&&facts[0]?.source==='stripe_test'&&facts[0]?.currency==='MXN'&&!await hasStripeTestRefundFence(c.ordersPool,order!),'OFFLINE_PROOF_REQUIRED');
 const before=await c.financePool.query<{id:string}>('SELECT id FROM tala_finance_v2.journals WHERE order_id=$1',[order]);
 need(target.status==='ready'?before.rowCount===0:before.rowCount===1,'INITIAL_JOURNAL_SCOPE');
 console.log('SYNTHETIC_COHORT=PASS');console.log('INITIAL_STATUS='+target.status);console.log('INITIAL_JOURNALS='+before.rowCount);
 for(const k of flags)e[k]='false';
 Object.assign(e,{TALA_DISPATCH_WORKER_APPROVAL:'I_APPROVE_SYNTHETIC_DISPATCH_COHORT_ONLY',TALA_DELIVERY_WORKER_APPROVAL:'I_APPROVE_SYNTHETIC_DELIVERY_REPLAY_ONLY',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY',TALA_LOGISTICS_RUNTIME_APPROVAL:'I_APPROVE_ISOLATED_LOGISTICS_RUNTIME_ONLY'});
 const controller=new AbortController();let completed=0,timedOut=false;
 const stop=()=>controller.abort();
 process.once('SIGINT',stop);process.once('SIGTERM',stop);
 const timer=setTimeout(()=>{timedOut=true;stop();},900000);
 stage='WORKER';mayWrite=true;
 try{
  await runLogisticsRuntimeLab(c,{orderIds:[order!],driverIds:[actor.id]},{intervalMs:5000,signal:controller.signal,onCycle:r=>{
   const dispatch=r.dispatch[0]?.state??'none',delivery=r.delivery[0]?.state??'none';
   console.log('DISPATCH='+dispatch+' DELIVERY='+delivery);
   if(delivery==='completed'){if(++completed>=2)stop();}
   else completed=0;
   if(delivery==='needs_review'||dispatch==='needs_review')stop();
  },onFailure:()=>console.log('WORKER_TICK_FAILED')});
 }finally{clearTimeout(timer);process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
 need(!timedOut&&completed>=2,'WORKER_ACCEPTANCE_INCOMPLETE');
 stage='AUDIT';
 const audit=await auditCompletedDeliveryFinance(c,{authenticated:true,canAuditHeldFinance:true},[order!]);
 const row=one([...audit.entries]);
 const journals=await c.financePool.query<{id:string}>('SELECT id FROM tala_finance_v2.journals WHERE order_id=$1',[order]);
 const claims=await c.financePool.query('SELECT 1 FROM tala_finance_v2.driver_held_claims WHERE order_id=$1 AND driver_id=$2 AND original_journal_id=$3',[order,actor.id,journals.rows[0]?.id??null]);
 need(journals.rowCount===1&&claims.rowCount===1&&(!before.rowCount||before.rows[0]?.id===journals.rows[0]?.id)&&row.state==='held_source_matched'&&row.totalMinor===snapshot.totalMinor&&row.merchantHeldMinor===snapshot.merchantPayableMinor&&row.driverHeldMinor===snapshot.driverPayableMinor&&row.platformHeldMinor===snapshot.platformGrossMinor&&audit.availableMinor==='0'&&audit.withdrawalsAuthorized===false,'FINANCE_AUDIT_MISMATCH');
 console.log('JOURNALS=1');console.log('DRIVER_CLAIMS=1');console.log('TOTAL_MINOR='+row.totalMinor);console.log('RESTAURANT_MINOR='+row.merchantHeldMinor);console.log('DRIVER_MINOR='+row.driverHeldMinor);console.log('PLATFORM_MINOR='+row.platformHeldMinor);
 console.log('M5_M10_CONSUMERS=PASS');console.log('WORKER_REPLAY=PASS');console.log('FINANCE_RECONCILIATION=PASS');console.log(target.status==='ready'?'AUTOMATIC_DELIVERY_FINANCE=PASS':'WORKER_RESTART_REPLAY=PASS');
}
main().catch(e=>{const code=e?.code??e?.message;console.log('FAILED_STAGE='+stage);console.log('ERROR_CODE='+(/^[A-Z0-9_]{1,80}$/.test(code??'')?code:'UNKNOWN'));console.log('DATABASE_WRITES='+(mayWrite?'AUDIT_BEFORE_RETRY':'0'));process.exitCode=1;}).finally(async()=>{await Promise.allSettled(pools.map(p=>p.end()));console.log('REMOTE_STRIPE_TEST=NOT_CERTIFIED');console.log('PAYOUTS=DISABLED');console.log('COMMERCIAL_READY=false');});
