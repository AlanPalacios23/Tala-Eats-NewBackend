/** Kali CLI: audited TEST-only PG18 read-only connections. Never print IDs or credentials. */
import pg from 'pg';
import {auditCompletedNativeHostedFoodLab} from '../adapters/native-food-hosted-audit-lab.js';
import {auditCreceBranchWalletLab} from '../adapters/crece-wallet-reconciliation-lab.js';
import {validUuid} from '../src/events.js';
const pools:pg.Pool[]=[];
async function main(){
 const e=process.env,reference=process.argv[2]??'';
 const walletMode=reference==='--wallet-branch';
 const scope=walletMode&&process.argv.length===5?{storeId:validUuid(process.argv[3]),branchId:validUuid(process.argv[4])}:null;
 if((walletMode?(!scope||e.TALA_CRECE_WALLET_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_WALLET_RECONCILIATION_ONLY'):(process.argv.length!==3||!/^[a-f0-9]{8}$/.test(reference)))||e.NODE_ENV!=='test'||e.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||e.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||e.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||e.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||['CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED'].some(k=>e[k]==='true')||e.DATABASE_URL||e.PGHOST||e.STRIPE_SECRET_KEY||e.STRIPE_WEBHOOK_SECRET)throw Error('ENV');
 async function connect(key:string,name:string){
  const u=new URL(e[key]??'');if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1'||u.port!=='15465'||u.username!=='tala_telegram_lab'||!u.password||u.pathname!=='/'+name||u.search||u.hash)throw Error('TARGET');
  const p=new pg.Pool({connectionString:u.href,max:2,connectionTimeoutMillis:3000,statement_timeout:10000,options:'-c default_transaction_read_only=on'});pools.push(p);p.on('error',()=>{});
  const d=(await p.query("SELECT current_database() AS db,current_user AS actor,inet_server_addr()=inet '127.0.0.1' AS local,inet_server_port() AS port,current_setting('transaction_read_only') AS ro,current_setting('server_version_num')::int AS version")).rows[0];
  if(d?.db!==name||d.actor!=='tala_telegram_lab'||d.local!==true||d.port!==15465||d.ro!=='on'||d.version<180000||d.version>=190000)throw Error('TARGET');return p;
 }
 const config={ordersPool:await connect('TELEGRAM_ORDERS_QUOTE_DB_URL','tala_core_v2_test'),integrationPool:await connect('TELEGRAM_STATE_DB_URL','tala_integration_v2_test'),restaurantsPool:await connect('TELEGRAM_CATALOG_DB_URL','tala_restaurants_v2_test'),paymentsPool:await connect('TELEGRAM_DEMO_PAYMENTS_DB_URL','tala_payments_v2_test'),financePool:await connect('TELEGRAM_DEMO_FINANCE_DB_URL','tala_finance_v2_test')};
 const result=scope?await auditCreceBranchWalletLab(config,{authenticated:true,canAuditHeldFinance:true},scope):await auditCompletedNativeHostedFoodLab(config,reference);
 console.log(JSON.stringify(result));
 // A limited or empty branch sample is not a successful full reconciliation.
 if(scope&&'state' in result&&(!['recent_hosted_sample_matched','recent_wallet_sample_matched','recent_refund_sample_matched'].includes(result.state)||result.hasMore||result.refundSampleHasMore||result.pendingSampleHasMore||result.pendingSampledOrders>0))process.exitCode=1;
}
main().catch(()=>{console.error('NATIVE_FOOD_HOSTED_AUDIT=FAILED_OR_INCOMPLETE');process.exitCode=1;}).finally(async()=>{await Promise.allSettled(pools.map(p=>p.end()));console.log('COMMERCIAL_READY=false');});
