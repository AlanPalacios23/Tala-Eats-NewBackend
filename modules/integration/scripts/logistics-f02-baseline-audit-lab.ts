/** F02 historical baseline: no dispatch, no PIN reuse, no GPS coordinates,
 * no provider requests. Audits only the accepted synthetic delivery.
 */
import pg from 'pg';
const order='8506bfe9-bdaf-4816-ba0c-2af1e9abab37';
const driver='2b94c470-cd06-4554-a7e3-333eb60b26e0';
const pools:pg.Pool[]=[];
let stage='ENV';
function need(ok:unknown,code:string){if(!ok)throw Error(code);}
function one<T>(rows:T[]):T{need(rows.length===1,'EXPECTED_UNIQUE');return rows[0]!;}
async function main(){
 const e=process.env;
 need(process.argv.length===2,'INVALID_MODE');
 need(e.NODE_ENV==='test'&&e.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&e.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&e.TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL==='I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY','LAB_GUARD');
 need(!['CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED','CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED'].some(k=>e[k]==='true')&&!e.DATABASE_URL&&!e.PGHOST&&!e.STRIPE_SECRET_KEY&&!e.STRIPE_WEBHOOK_SECRET,'UNSAFE_CONFIG');
 stage='DB_CONFIG';
 const base=new URL(e.TELEGRAM_STATE_DB_URL??'');
 need(base.protocol==='postgresql:'&&base.hostname==='127.0.0.1'&&base.port==='15465'&&base.username==='tala_telegram_lab'&&base.password&&base.pathname==='/tala_integration_v2_test'&&!base.search&&!base.hash,'LAB_ONLY');
 async function pool(name:string){
  const u=new URL(base);u.pathname='/'+name;
  const p=new pg.Pool({connectionString:u.href,max:1,connectionTimeoutMillis:3000,statement_timeout:10000,options:'-c default_transaction_read_only=on'});pools.push(p);p.on('error',()=>{});
  const d=one((await p.query("SELECT current_database() AS db,current_user AS actor,inet_server_addr()=inet '127.0.0.1' AS local,inet_server_port() AS port,current_setting('transaction_read_only') AS ro,current_setting('server_version_num')::int AS version")).rows);
  need(d.db===name&&d.actor==='tala_telegram_lab'&&d.local===true&&d.port===15465&&d.ro==='on'&&d.version>=180000&&d.version<190000,'LAB_ONLY');
  return p;
 }
 const core=await pool('tala_core_v2_test'),integration=await pool('tala_integration_v2_test');
 console.log('TWO_READONLY_DATABASES=PASS');
 stage='TERMINAL_ORDER';
 const o=one((await core.query("SELECT status,payment_status,fulfillment,version::text,total_minor::text FROM tala_core_v2.orders WHERE id=$1",[order])).rows);
 need(o.status==='delivered'&&o.payment_status==='paid'&&o.fulfillment==='delivery'&&o.version==='9'&&o.total_minor==='23160','ORDER_SCOPE_MISMATCH');
 const a=one((await core.query('SELECT driver_id FROM tala_core_v2.order_driver_assignments WHERE order_id=$1',[order])).rows);
 need(a.driver_id===driver,'ASSIGNMENT_MISMATCH');
 stage='OFFER';
 const f=one((await core.query("SELECT state,driver_id,extract(epoch FROM (expires_at-created_at))::numeric AS ttl_seconds,decided_at>=created_at AND decided_at<expires_at AS accepted_in_time FROM tala_core_v2.dispatch_offers WHERE order_id=$1",[order])).rows);
 need(f.state==='accepted'&&f.driver_id===driver&&Number(f.ttl_seconds)>=59&&Number(f.ttl_seconds)<=61&&f.accepted_in_time===true,'OFFER_PROOF_MISMATCH');
 console.log('OFFER_ACCEPTED_WITHIN_TTL=PASS');console.log('DRIVER_ASSIGNMENT_UNIQUE=PASS');
 stage='EVENTS';
 const events=(await core.query("SELECT previous_status,new_status,actor_role FROM tala_core_v2.order_events WHERE order_id=$1 ORDER BY created_at,id",[order])).rows;
 const distinct=events.filter(x=>x.previous_status!==x.new_status).map(x=>x.new_status);
 need(distinct.slice(-4).join('|')==='assigned|picked_up|on_the_way|delivered'&&events.filter(x=>x.new_status==='delivered'&&x.actor_role==='driver').length===1,'EVENT_SEQUENCE_MISMATCH');
 const out=(await core.query("SELECT event_type,count(*)::int AS n FROM tala_core_v2.outbox WHERE aggregate_id=$1 AND event_type IN ('dispatch.offer.created','dispatch.offer.accepted','order.delivered') GROUP BY event_type",[order])).rows;
 need(out.length===3&&out.every(x=>x.n===1),'OUTBOX_MISMATCH');
 const h=one((await core.query("SELECT pin_consumed_at IS NOT NULL AS consumed,custody_settled_at IS NULL AND custodian_id IS NULL AND buyer_cash_ack_at IS NULL AND custodian_cash_ack_at IS NULL AS no_cash FROM tala_core_v2.order_handoffs WHERE order_id=$1",[order])).rows);
 need(h.consumed===true&&h.no_cash===true,'HANDOFF_MISMATCH');
 console.log('DELIVERY_EVENT_SEQUENCE=PASS');console.log('OUTBOX_UNIQUE=PASS');console.log('PIN_CONSUMED_NO_CASH=PASS');
 stage='PRESENCE_PRIVACY';
 const p=one((await core.query("SELECT a.is_active,p.approved,p.is_online,coalesce(p.dispatch_heartbeat_at>=clock_timestamp()-interval '90 seconds',false) AS heartbeat_fresh,p.max_active_deliveries FROM tala_core_v2.driver_profiles p JOIN tala_core_v2.accounts a ON a.id=p.account_id WHERE p.account_id=$1 AND a.role='driver'",[driver])).rows);
 console.table([{active:p.is_active,approved:p.approved,online:p.is_online,heartbeat_fresh:p.heartbeat_fresh,capacity:p.max_active_deliveries}]);
 const gps=one((await core.query('SELECT count(*)::int AS n FROM tala_core_v2.driver_latest_locations WHERE driver_id=$1',[driver])).rows);
 const share=one((await integration.query("SELECT count(*)::int AS n,count(*) FILTER(WHERE expires_at>clock_timestamp())::int AS unexpired FROM tala_integration_v2.telegram_order_location_shares WHERE order_id=$1",[order])).rows);
 console.log('GPS_ROWS_CURRENT='+gps.n);console.log('SHARE_ROWS_CURRENT='+share.n);console.log('SHARE_ROWS_UNEXPIRED='+share.unexpired);
 console.log('GPS_HISTORICAL_DEVICE_ACCEPTANCE=NOT_PROVEN_BY_CURRENT_ROWS');
 console.log('HISTORICAL_DELIVERY_LOGISTICS=PASS');
}
main().catch(e=>{const code=e?.code??e?.message;console.log('FAILED_STAGE='+stage);console.log('ERROR_CODE='+(/^[A-Z0-9_]{1,80}$/.test(code??'')?code:'UNKNOWN'));process.exitCode=1;}).finally(async()=>{await Promise.allSettled(pools.map(p=>p.end()));console.log('DATABASE_WRITES=0');console.log('COMMERCIAL_READY=false');});
