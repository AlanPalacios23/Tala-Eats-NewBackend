/** One already delivered offline order. Preview is read-only; apply is explicit
 * and requires a drained private LAB. Existing M11/M3/M5/M10 owners do all writes.
 * No provider requests, order mutations, payouts, or credential output.
 */
import pg from 'pg';
import {createHmac} from 'node:crypto';
import {readM8TestPayment} from '../adapters/m8-test-boundary.js';
import {connectCompletedStripeTestDelivery,auditCompletedDeliveryFinance} from '../adapters/completed-delivery-consumers-lab.js';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {m1OutboxEventUuid} from '../adapters/pickup-lifecycle-lab.js';
import {hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.js';
// @ts-expect-error Native M3 ESM contract.
import {proposeHeldAllocation} from '../../finance/src/ledger.mjs';
const order='8506bfe9-bdaf-4816-ba0c-2af1e9abab37';
const driver='2b94c470-cd06-4554-a7e3-333eb60b26e0';
const appName='tala-delivery-held-'+process.pid;
const pools:pg.Pool[]=[];
let stage='ENV',writesPossible=false;
function need(ok:unknown,code='PROOF_REQUIRED'){if(!ok)throw Error(code);}
function one<T>(rows:T[]):T{need(rows.length===1);return rows[0]!;}
async function main(){
 const apply=process.argv[2]==='--apply';
 need(process.argv.length===2||(process.argv.length===3&&['--preview','--apply'].includes(process.argv[2]!)),'INVALID_MODE');
 const env=process.env;
 need(env.NODE_ENV==='test'&&env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED==='true'&&env.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL==='I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY'&&env.TALA_TELEGRAM_FINANCE_APPROVAL==='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY','LAB_GUARD');
 need(!['CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED','CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED'].some(k=>env[k]==='true')&&!env.STRIPE_SECRET_KEY&&!env.STRIPE_WEBHOOK_SECRET&&!env.DATABASE_URL&&!env.PGHOST,'UNSAFE_CONFIG');
 if(apply)need(env.TALA_DELIVERY_HELD_RECOVERY_APPROVAL==='I_APPROVE_ONE_SYNTHETIC_DELIVERY_HELD_ONLY','APPLY_NOT_APPROVED');
 need(/^[a-f0-9]{64}$/.test(env.TELEGRAM_DEMO_ACCOUNT_KEY??''),'KEY_REQUIRED');
 stage='DATABASE_CONFIG';
 const base=new URL(env.TELEGRAM_STATE_DB_URL??'');
 need(base.protocol==='postgresql:'&&base.hostname==='127.0.0.1'&&base.port==='15465'&&base.username==='tala_telegram_lab'&&base.password&&base.pathname==='/tala_integration_v2_test'&&!base.search&&!base.hash,'LAB_ONLY');
 async function pool(name:string,writable=false){
  stage='DB_'+name;
  const u=new URL(base.href);u.pathname='/'+name;
  const ro=!(apply&&writable);
  const p=new pg.Pool({connectionString:u.href,max:3,connectionTimeoutMillis:3000,statement_timeout:15000,application_name:appName,options:'-c default_transaction_read_only='+(ro?'on':'off')});
  pools.push(p);p.on('error',()=>{});
  const d=one((await p.query("SELECT current_database() AS db,current_user AS actor,inet_server_addr()=inet '127.0.0.1' AS local,inet_server_port() AS port,current_setting('transaction_read_only') AS ro,current_setting('server_version_num')::int AS version")).rows);
  need(d.db===name&&d.actor==='tala_telegram_lab'&&d.local===true&&d.port===15465&&d.ro===(ro?'on':'off')&&d.version>=180000&&d.version<190000,'LAB_ONLY');
  return p;
 }
 const kid='worker01';
 const derive=(label:string)=>createHmac('sha256',Buffer.from(env.TELEGRAM_DEMO_ACCOUNT_KEY!,'hex')).update('delivery-worker:'+label).digest();
 const c={ordersPool:await pool('tala_core_v2_test'),integrationPool:await pool('tala_integration_v2_test',true),restaurantsPool:await pool('tala_restaurants_v2_test',true),paymentsPool:await pool('tala_payments_v2_test'),financePool:await pool('tala_finance_v2_test',true),notificationPool:await pool('tala_notifications_v2_test',true),analyticsPool:await pool('tala_analytics_v2_test',true),kid,keys:{orders:{[kid]:derive('orders')},logistics:{[kid]:derive('logistics')},payments:{[kid]:derive('payments')}}};
 console.log('SEVEN_LAB_DATABASES=PASS');
 async function quiet(){
  const q=one((await c.integrationPool.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE backend_type='client backend' AND datname LIKE 'tala_%_v2_test' AND application_name IS DISTINCT FROM $1",[appName])).rows);
  need(q.n===0,'LAB_NOT_DRAINED');
 }
 if(apply){stage='MAINTENANCE';await quiet();}
 stage='SOURCE_PROOF';
 // A preview must not invoke inspectM6StockHold: the operational adapter
 // uses SELECT FOR UPDATE, which PostgreSQL correctly rejects in READ ONLY.
 // Inspect persisted source evidence without row locks; apply still rechecks
 // through the existing canonical coordinator under drained maintenance.
 const intent=one((await c.integrationPool.query("SELECT intent_id,m8_payment_id,m4_customer_id,m1_buyer_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_order_id=$1 AND state='verified'",[order])).rows);
 const source=one((await c.ordersPool.query("SELECT buyer_id,total_minor::text FROM tala_core_v2.orders WHERE id=$1 AND fulfillment='delivery' AND payment_method='stripe' AND payment_status='paid' AND status='delivered'",[order])).rows);
 const hold=one((await c.restaurantsPool.query("SELECT state,m1_order_id FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1",[intent.intent_id])).rows);
 need(source.buyer_id===intent.m1_buyer_id&&hold.state==='confirmed'&&hold.m1_order_id===order,'SOURCE_LINK_MISMATCH');
 stage='M8_READONLY_PROOF';
 const pay=await readM8TestPayment(c.paymentsPool,{actorId:intent.m4_customer_id,canReadPayments:true},intent.m8_payment_id);
 need(pay.provider==='stripe_test'&&pay.state==='succeeded'&&pay.orderRef===order&&pay.customerRef===intent.m4_customer_id&&String(pay.amountCents)===source.total_minor&&pay.currency==='MXN'&&!pay.stripeTestFacts.some(x=>x.refundId!==null)&&!pay.refunds.some(x=>x.state==='requested'||x.state==='succeeded'),'PAYMENT_MISMATCH');
 const ref='TalaOffline'+intent.m8_payment_id.replace(/-/g,'');
 const stored=one((await c.paymentsPool.query('SELECT provider_ref FROM tala_payments_v2.payments WHERE id=$1',[intent.m8_payment_id])).rows);
 const facts=pay.stripeTestFacts.filter(x=>x.type==='FundsConfirmed.v1');
 need(stored.provider_ref==='pi_'+ref&&facts.length===1&&facts[0]?.eventId==='evt_'+ref&&facts[0]?.amountCents===pay.amountCents&&facts[0]?.source==='stripe_test'&&facts[0]?.currency==='MXN','OFFLINE_PROOF_REQUIRED');
 need(!await hasStripeTestRefundFence(c.ordersPool,order),'REFUND_FENCE');
 const o=one((await c.ordersPool.query(`SELECT o.restaurant_id,o.total_minor::text,o.price_snapshot,d.driver_id,b.event_key
 FROM tala_core_v2.orders o JOIN tala_core_v2.order_driver_assignments d ON d.order_id=o.id
 JOIN tala_core_v2.order_handoffs h ON h.order_id=o.id JOIN tala_core_v2.outbox b ON b.aggregate_id=o.id
 JOIN tala_core_v2.order_events e ON e.order_id=o.id AND e.event_key=b.event_key
 WHERE o.id=$1 AND d.driver_id=$2 AND o.fulfillment='delivery' AND o.payment_method='stripe' AND o.payment_status='paid' AND o.status='delivered'
 AND h.pin_consumed_at IS NOT NULL AND h.custody_settled_at IS NULL AND h.cash_amount_minor=o.total_minor
 AND h.buyer_cash_ack_at IS NULL AND h.custodian_cash_ack_at IS NULL AND h.custodian_id IS NULL AND h.custodian_role IS NULL
 AND b.event_type='order.delivered' AND b.payload->>'orderId'=o.id::text AND b.payload->>'to'='delivered'
 AND e.actor_role='driver' AND e.actor_id=d.driver_id AND e.previous_status='on_the_way' AND e.new_status='delivered'
 AND e.data @> '{"pinVerified":true,"paymentProvider":"stripe_test","paymentVerified":true,"cashCollected":false}'::jsonb`,[order,driver])).rows);
 need(o.total_minor==='23160'&&/^[0-9a-f]{64}$/.test(o.event_key),'ORDER_SCOPE_MISMATCH');
 const link=await c.integrationPool.query("SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.branch_catalog_links b ON b.m6_store_id=i.store_id AND b.m6_branch_id=i.branch_id WHERE i.m1_order_id=$1 AND i.intent_id=$2 AND b.m1_restaurant_id=$3 AND i.state='verified'",[order,intent.intent_id,o.restaurant_id]);
 need(link.rowCount===1,'MERCHANT_LINK_MISMATCH');
 const snapshot=requireApprovedV4Snapshot(o.price_snapshot,'delivery',o.total_minor);
 await assertStoredM1OrderLines(c.ordersPool,order,o.price_snapshot);
 console.log('DELIVERY_PAYMENT_PIN_STOCK_PROOF=PASS');
 stage='PREVIEW';
 const proposal=proposeHeldAllocation({orderId:order,restaurantId:o.restaurant_id,snapshot,commandKey:'m11-delivery-held-'+order});
 const existing=await c.financePool.query("SELECT id,kind,event_key,snapshot_hash,restaurant_id,snapshot=$2::jsonb AND lines=$3::jsonb AS matches FROM tala_finance_v2.journals WHERE order_id=$1",[order,JSON.stringify(proposal.snapshot),JSON.stringify(proposal.lines)]);
 if(existing.rowCount){const j=one(existing.rows);need(j.kind==='allocation_held'&&j.event_key===proposal.eventKey&&j.snapshot_hash===proposal.snapshotHash&&j.restaurant_id===o.restaurant_id&&j.matches===true,'JOURNAL_CONFLICT');}
 need(!(await c.financePool.query('SELECT 1 FROM tala_finance_v2.held_reversals WHERE order_id=$1',[order])).rowCount,'ALLOCATION_REVERSED');
 const claims=await c.financePool.query('SELECT original_journal_id,driver_id,amount_minor::text FROM tala_finance_v2.driver_held_claims WHERE order_id=$1',[order]);
 if(claims.rowCount){const cl=one(claims.rows);need(existing.rowCount===1&&cl.original_journal_id===existing.rows[0].id&&cl.driver_id===driver&&cl.amount_minor===snapshot.driverPayableMinor,'DRIVER_CLAIM_CONFLICT');}
 const eventId=m1OutboxEventUuid(o.event_key);
 async function consumers(){return (await c.integrationPool.query('SELECT consumer,state FROM tala_integration_v2.deliveries WHERE event_id=$1 ORDER BY consumer',[eventId])).rows;}
 const states=await consumers();
 need(!states.some(x=>x.state==='dead'),'CONSUMER_DEAD_REVIEW_REQUIRED');
 console.table([{total_minor:snapshot.totalMinor,items_minor:snapshot.itemsMinor,service_minor:snapshot.serviceFeeMinor,commission_minor:snapshot.merchantCommissionMinor,delivery_minor:snapshot.deliveryFeeMinor,tip_minor:snapshot.tipMinor,restaurant_minor:snapshot.merchantPayableMinor,driver_minor:snapshot.driverPayableMinor,platform_minor:snapshot.platformGrossMinor}]);
 for(const l of proposal.lines)console.log('M3_LINE='+l.accountCode+':'+l.side+':'+l.amountMinor);
 console.log('M3_EXISTING_JOURNALS='+existing.rowCount);
 console.log('M3_EXISTING_DRIVER_CLAIMS='+claims.rowCount);
 console.table(states);
 console.log('M3_CANONICAL_PROPOSAL=PASS');
 if(!apply){
  console.log('DELIVERY_FINANCE_PREVIEW='+ (existing.rowCount?'EXISTING_POSTING_REVIEW':'READY_FOR_REVIEW'));
  console.log('DATABASE_WRITES=0');return;
 }
 stage='MAINTENANCE_RECHECK';await quiet();
 // M6 needs a read-write transaction solely for the existing FOR UPDATE lock.
 // No stock mutation is invoked. M1 and M8 remain read-only.
 // Explicitly use existing coordinator, never synthesize source events or alter M1.
 stage='POST';writesPossible=true;
 const auth={authenticated:true,canRelayM1Outbox:true,canRecordHeldFinance:true};
 const first=await connectCompletedStripeTestDelivery(c,auth,order);
 stage='REPLAY';
 const second=await connectCompletedStripeTestDelivery(c,auth,order);
 need(first.eventId===eventId&&first.eventId===second.eventId&&first.journalId===second.journalId&&first.driverClaimId===second.driverClaimId&&second.journalReplayed&&second.driverClaimReplayed&&second.duplicateEvent,'REPLAY_MISMATCH');
 console.log('IDEMPOTENCY=PASS');
 stage='AUDIT';
 const audit=await auditCompletedDeliveryFinance(c,{authenticated:true,canAuditHeldFinance:true},[order]);
 const row=one([...audit.entries]);
 need(row.state==='held_source_matched'&&row.totalMinor===snapshot.totalMinor&&row.merchantHeldMinor===snapshot.merchantPayableMinor&&row.driverHeldMinor===snapshot.driverPayableMinor&&row.platformHeldMinor===snapshot.platformGrossMinor&&audit.availableMinor==='0'&&audit.withdrawalsAuthorized===false,'AUDIT_MISMATCH');
 console.log('M3_RECONCILIATION=PASS');
 console.log('ALLOCATION_BALANCED=PASS');
 stage='CONSUMERS';
 const after=await consumers();console.table(after);
 need(['notifications','analytics'].every(name=>after.some(x=>x.consumer===name&&x.state==='delivered')),'CONSUMERS_PENDING');
 console.log('M5_M10_CONSUMERS=PASS');
 console.log('DELIVERY_FINANCE=PASS');
}
main().catch(e=>{const code=e?.code??e?.message;console.log('FAILED_STAGE='+stage);console.log('ERROR_CODE='+(/^[A-Z0-9_]{1,80}$/.test(code??'')?code:'UNKNOWN'));console.log('DATABASE_WRITES='+(writesPossible?'AUDIT_BEFORE_RETRY':'0'));process.exitCode=1;}).finally(async()=>{await Promise.allSettled(pools.map(p=>p.end()));console.log('REMOTE_STRIPE_TEST=NOT_CERTIFIED');console.log('PAYOUTS=DISABLED');console.log('COMMERCIAL_READY=false');});
