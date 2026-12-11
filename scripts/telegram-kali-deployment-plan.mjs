/** Read-only deployment planner. Never executes migrations, grants, or PM2.
 * Run from repository root. --manifest <sha> needs only git and Node 24.
 * --inspect <sha> additionally requires the private existing LAB environment.
 */
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {lstat,realpath} from 'node:fs/promises';
const [mode,sha]=process.argv.slice(2);
function deny(){console.error('DEPLOY_PLAN_DENIED');process.exit(2);}
if(!['--manifest','--inspect'].includes(mode)||!/^[a-f0-9]{40}$/.test(sha??''))deny();
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:8*1024*1024}).trim();
const groups=[
 ['tala_core_v2_test','TELEGRAM_ORDERS_QUOTE_DB_URL',['migrations/','modules/integration/m1-extension/','modules/whatsapp/migrations/']],
 ['tala_restaurants_v2_test','TELEGRAM_CATALOG_DB_URL',['modules/restaurants/migrations/','modules/integration/m6-extension/']],
 ['tala_users_v2_test','TELEGRAM_DEMO_USERS_DB_URL',['modules/users/migrations/']],
 ['tala_payments_v2_test','TELEGRAM_DEMO_PAYMENTS_DB_URL',['modules/payments/migrations/','modules/integration/m8-extension/']],
 ['tala_finance_v2_test','TELEGRAM_DEMO_FINANCE_DB_URL',['modules/finance/migrations/']],
 ['tala_locations_v2_test','TELEGRAM_DEMO_LOCATIONS_DB_URL',['modules/locations/migrations/']],
 ['tala_notifications_v2_test',null,['modules/notifications/migrations/']],
 ['tala_security_v2_test',null,['modules/security/migrations/']],
 ['tala_analytics_v2_test',null,['modules/analytics/migrations/']],
 ['tala_integration_v2_test','TELEGRAM_STATE_DB_URL',['modules/integration/migrations/']]
];
let files;
try{
 if(git('rev-parse','--verify',sha+'^{commit}')!==sha)deny();
 files=git('ls-tree','-r',sha).split('\n').map(line=>{const m=/^100644 blob ([a-f0-9]{40})\t(.+)$/.exec(line);return m?{blob:m[1],path:m[2]}:null}).filter(Boolean);
}catch{deny();}
const manifest=groups.map(([db,env,prefixes])=>({db,env,files:prefixes.flatMap(prefix=>files.filter(f=>f.path.startsWith(prefix)&&/^\d{3}_[a-z0-9_]+\.sql$/.test(f.path.slice(prefix.length))).sort((a,b)=>a.path.localeCompare(b.path)))}));
if(manifest.some(x=>!x.files.length))deny();
if(mode==='--manifest'){
 console.log(JSON.stringify({source:sha,commercialReady:false,executed:false,databases:manifest},null,2));
 process.exit(0);
}
if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||['CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED','CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED'].some(k=>process.env[k]==='true')||process.env.STRIPE_SECRET_KEY||process.env.STRIPE_WEBHOOK_SECRET||process.env.DATABASE_URL)deny();
const {Pool}=createRequire(resolve('modules/integration/package.json'))('pg');
const pools=[];
function url(raw,db){
 const u=new URL(raw??'');
 if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1'||u.port!=='15465'||u.pathname!=='/'+db||u.username!=='tala_telegram_lab'||!u.password||u.search||u.hash)throw Error('TARGET');
 return u;
}
async function connect(u,db){
 const p=new Pool({connectionString:u.href,max:1,connectionTimeoutMillis:3000,statement_timeout:5000,options:'-c default_transaction_read_only=on'});pools.push(p);p.on('error',()=>{});
 const row=(await p.query("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local,inet_server_port() AS port,current_user AS actor,current_setting('transaction_read_only') AS ro,current_setting('server_version_num')::int AS version")).rows[0];
 if(row?.db!==db||row.local!==true||row.port!==15465||row.actor!=='tala_telegram_lab'||row.ro!=='on'||row.version<180000||row.version>=190000)throw Error('TARGET');
 return p;
}
const configGroups={
 custom:{TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_MODIFIER_PREVIEW_ONLY',TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_PREVIEW_ONLY',TALA_TELEGRAM_AUTH_CUSTOM_CHECKOUT_APPROVAL:'I_APPROVE_SYNTHETIC_AUTHENTICATED_CUSTOM_CHECKOUT_ONLY',TALA_TELEGRAM_CUSTOM_UI_APPROVAL:'I_APPROVE_SYNTHETIC_SINGLE_PRODUCT_CHECKOUT_ONLY',TALA_TELEGRAM_CUSTOM_CHECKOUT_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_CHECKOUT_REVIEW_ONLY',TALA_TELEGRAM_CUSTOM_EVIDENCE_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_REVIEW_EVIDENCE_ONLY',TALA_TELEGRAM_CUSTOM_ORDER_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_PENDING_ORDER_ONLY',TALA_TELEGRAM_CUSTOM_COUPON_APPROVAL:'I_APPROVE_SYNTHETIC_CUSTOM_COUPON_HOLD_ONLY',TALA_TELEGRAM_CUSTOM_COUPON_ORDER_APPROVAL:'I_APPROVE_SYNTHETIC_DISCOUNTED_PENDING_ORDER_ONLY',TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL:'I_APPROVE_SYNTHETIC_COUPON_HELD_ACCOUNTING_ONLY',TALA_TELEGRAM_FINANCE_APPROVAL:'I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY',TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL:'I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY'},
 photos:{TALA_TELEGRAM_MEDIA_APPROVAL:'I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY',TALA_TELEGRAM_PHOTO_UPLOAD_APPROVAL:'I_APPROVE_SYNTHETIC_LOCAL_M6_PNG_UPLOAD_ONLY',TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL:'I_APPROVE_SYNTHETIC_MERCHANT_PHOTO_UI_ONLY'},
 sponsors:{TALA_TELEGRAM_SPONSORED_APPROVAL:'I_APPROVE_SYNTHETIC_SPONSORED_DIRECTORY_ONLY'},
 compensation:{TALA_TELEGRAM_CUSTOM_COUPON_REFUND_APPROVAL:'I_APPROVE_SYNTHETIC_FULL_COUPON_REFUND_ONLY',TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL:'I_APPROVE_SYNTHETIC_UNISSUED_CUSTOM_CANCEL_ONLY'},
 delivery:{TALA_TELEGRAM_DELIVERY_APPROVAL:'I_APPROVE_SYNTHETIC_DELIVERY_QUOTE_ONLY',TALA_TELEGRAM_DELIVERY_PURCHASE_APPROVAL:'I_APPROVE_SYNTHETIC_CANONICAL_DELIVERY_ONLY',TALA_TELEGRAM_DIGITAL_DELIVERY_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_DIGITAL_DELIVERY_ONLY',CORE_V2_DISPATCH_STRIPE_TEST_ENABLED:'true',TALA_TELEGRAM_TRACKING_APPROVAL:'I_APPROVE_PRIVATE_LAB_ORDER_LOCATION_SHARE_ONLY'}
};
const report={source:sha,commercialReady:false,executed:false,databases:[],flags:{},media:'NOT_CONFIGURED',merchantScope:'NOT_CHECKED',history:'REQUIRES_REVIEWED_BASELINE_AND_CHECKSUMS'};
let incomplete=false;
try{
 const base=url(process.env.TELEGRAM_STATE_DB_URL,'tala_integration_v2_test');
 const root=await connect(base,'tala_integration_v2_test');
 const available=new Set((await root.query("SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate")).rows.map(r=>r.datname));
 const connected=new Map([['tala_integration_v2_test',root]]);
 for(const m of manifest){
  const entry={db:m.db,expectedMigrations:m.files.length,exists:available.has(m.db),configured:m.env?Boolean(process.env[m.env]):null};
  report.databases.push(entry);
  if(!entry.exists){entry.status='MISSING_DATABASE';incomplete=true;continue;}
  const missing=Boolean(m.env&&!entry.configured);
  if(missing)incomplete=true;
  try{
   const u=m.env&&entry.configured?url(process.env[m.env],m.db):new URL(base);u.pathname='/'+m.db;
   const p=connected.get(m.db)??await connect(u,m.db);connected.set(m.db,p);
   entry.status=missing?'MISSING_CONFIGURATION':'LOCAL_PG18_READONLY';
   entry.inventoryConnection='LOCAL_PG18_READONLY';
   // Missing runtime configuration must not hide already installed schema.
   // Report only application relation identifiers; never query table contents.
   const objects=(await p.query("SELECT n.nspname AS schema,c.relname AS name,c.relkind AS kind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname ~ '^tala_[a-z0-9_]+
   // Presence of objects does not prove a migration or its checksum was applied.
   entry.history='UNVERIFIED';
  }catch{entry.status='CONNECTION_DENIED';incomplete=true;}
 }
 for(const [name,flags] of Object.entries(configGroups)){
  report.flags[name]=Object.entries(flags).map(([key,expected])=>({key,status:process.env[key]===expected?'MATCH':process.env[key]?'INVALID':'MISSING'}));
  if(report.flags[name].some(x=>x.status!=='MATCH'))incomplete=true;
 }
 if(process.env.TELEGRAM_MEDIA_ROOT){
  try{const p=process.env.TELEGRAM_MEDIA_ROOT,s=await lstat(p);
   report.media=s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid?.()&&(s.mode&0o077)===0&&await realpath(p)===p?'PRIVATE_ROOT':'INVALID_ROOT';
  }catch{report.media='INVALID_ROOT';}
 }
 if(report.media!=='PRIVATE_ROOT')incomplete=true;
 const orders=connected.get('tala_core_v2_test'),restaurants=connected.get('tala_restaurants_v2_test');
 if(orders&&restaurants){
  try{
   const actors=(await orders.query("SELECT id FROM tala_core_v2.accounts WHERE email='telegram-demo-merchant@example.test' AND role='merchant' AND is_active")).rows;
   if(actors.length!==1)throw Error('FIXTURE');
   const id=actors[0].id;
   const members=(await orders.query('SELECT restaurant_id FROM tala_core_v2.restaurant_memberships WHERE member_id=$1 AND is_active',[id])).rows.map(x=>x.restaurant_id);
   const stores=(await root.query('SELECT DISTINCT m6_store_id FROM tala_integration_v2.branch_catalog_links WHERE m1_restaurant_id=ANY($1::uuid[])',[members])).rows.map(x=>x.m6_store_id);
   const assigned=(await restaurants.query("SELECT count(DISTINCT store_id)::int AS n FROM tala_restaurants_v2.store_staff WHERE actor_id=$1 AND store_id=ANY($2::uuid[]) AND role IN ('owner','manager','editor')",[id,stores])).rows[0].n;
   report.merchantScope={mappedStores:stores.length,authorizedStores:assigned,status:stores.length>0&&assigned===stores.length?'MATCH':'MISSING_EXPLICIT_M6_GRANT'};
  }catch{report.merchantScope='CHECK_FAILED';}
 }
 if(report.merchantScope.status!=='MATCH')incomplete=true;
}catch{report.status='TARGET_DENIED';incomplete=true;}finally{await Promise.allSettled(pools.map(p=>p.end()));}
report.status=report.status==='TARGET_DENIED'?'TARGET_DENIED':incomplete?'BLOCKED':'INVENTORY_PRESENT_HISTORY_UNVERIFIED';
console.log(JSON.stringify(report,null,2));
// No automatic green deploy decision: history and restore evidence are separate.
process.exitCode=1;
 AND c.relkind IN ('r','p','v','m') ORDER BY n.nspname,c.relname LIMIT 2001")).rows;
   if(objects.length>2000||objects.some(o=>!/^tala_[a-z0-9_]+$/.test(o.schema)||! /^[a-z][a-z0-9_]{0,62}$/.test(o.name)))throw Error('OBJECT_REVIEW_REQUIRED');
   entry.objects=objects.map(o=>({schema:o.schema,name:o.name,kind:o.kind}));
   // Presence of objects does not prove a migration or its checksum was applied.
   entry.history='UNVERIFIED';
  }catch{entry.status='CONNECTION_DENIED';incomplete=true;}
 }
 for(const [name,flags] of Object.entries(configGroups)){
  report.flags[name]=Object.entries(flags).map(([key,expected])=>({key,status:process.env[key]===expected?'MATCH':process.env[key]?'INVALID':'MISSING'}));
  if(report.flags[name].some(x=>x.status!=='MATCH'))incomplete=true;
 }
 if(process.env.TELEGRAM_MEDIA_ROOT){
  try{const p=process.env.TELEGRAM_MEDIA_ROOT,s=await lstat(p);
   report.media=s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid?.()&&(s.mode&0o077)===0&&await realpath(p)===p?'PRIVATE_ROOT':'INVALID_ROOT';
  }catch{report.media='INVALID_ROOT';}
 }
 if(report.media!=='PRIVATE_ROOT')incomplete=true;
 const orders=connected.get('tala_core_v2_test'),restaurants=connected.get('tala_restaurants_v2_test');
 if(orders&&restaurants){
  try{
   const actors=(await orders.query("SELECT id FROM tala_core_v2.accounts WHERE email='telegram-demo-merchant@example.test' AND role='merchant' AND is_active")).rows;
   if(actors.length!==1)throw Error('FIXTURE');
   const id=actors[0].id;
   const members=(await orders.query('SELECT restaurant_id FROM tala_core_v2.restaurant_memberships WHERE member_id=$1 AND is_active',[id])).rows.map(x=>x.restaurant_id);
   const stores=(await root.query('SELECT DISTINCT m6_store_id FROM tala_integration_v2.branch_catalog_links WHERE m1_restaurant_id=ANY($1::uuid[])',[members])).rows.map(x=>x.m6_store_id);
   const assigned=(await restaurants.query("SELECT count(DISTINCT store_id)::int AS n FROM tala_restaurants_v2.store_staff WHERE actor_id=$1 AND store_id=ANY($2::uuid[]) AND role IN ('owner','manager','editor')",[id,stores])).rows[0].n;
   report.merchantScope={mappedStores:stores.length,authorizedStores:assigned,status:stores.length>0&&assigned===stores.length?'MATCH':'MISSING_EXPLICIT_M6_GRANT'};
  }catch{report.merchantScope='CHECK_FAILED';}
 }
 if(report.merchantScope.status!=='MATCH')incomplete=true;
}catch{report.status='TARGET_DENIED';incomplete=true;}finally{await Promise.allSettled(pools.map(p=>p.end()));}
report.status=report.status==='TARGET_DENIED'?'TARGET_DENIED':incomplete?'BLOCKED':'INVENTORY_PRESENT_HISTORY_UNVERIFIED';
console.log(JSON.stringify(report,null,2));
// No automatic green deploy decision: history and restore evidence are separate.
process.exitCode=1;
