/**
 * Preflight inventory only. Uses already configured local TEST credentials,
 * does not contact Telegram, Stripe, Groq, PM2 or public services.
 * No credentials, host paths, fixture IDs or raw database errors printed.
 * Run with Node 24 from the existing private pilot checkout.
 */
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
// Resolve from the existing repository root; permits git show | node with no checkout.
const require=createRequire(resolve('modules/integration/package.json'));
const {Pool}=require('pg');
const checks=[
 ['TELEGRAM_ORDERS_QUOTE_DB_URL','tala_core_v2_test',['tala_core_v2.orders','tala_core_v2.order_lines','tala_core_v2.restaurant_memberships','tala_whatsapp_v2.food_modifier_schemas']],
 ['TELEGRAM_CATALOG_DB_URL','tala_restaurants_v2_test',['tala_restaurants_v2.stores','tala_restaurants_v2.store_staff','tala_restaurants_v2.product_photos','tala_restaurants_v2.branch_stock']],
 ['TELEGRAM_DEMO_USERS_DB_URL','tala_users_v2_test',['tala_users_v2.accounts']],
 ['TELEGRAM_STATE_DB_URL','tala_integration_v2_test',['tala_integration_v2.variant_catalog_links','tala_integration_v2.branch_catalog_links','tala_integration_v2.telegram_order_location_shares','tala_integration_v2.hosted_checkout_windows','tala_integration_v2.hosted_checkout_sessions','tala_integration_v2.telegram_custom_checkout_reviews','tala_integration_v2.crece_coupon_lab_applications','tala_integration_v2.crece_coupon_lab_consumptions','tala_integration_v2.crece_sponsored_directory_events']],
 ['TELEGRAM_INTEGRATION_QUOTE_DB_URL','tala_integration_v2_test',['tala_integration_v2.crece_coupon_lab_rules']],
 ['TELEGRAM_DEMO_PAYMENTS_DB_URL','tala_payments_v2_test',['tala_payments_v2.payments','tala_payments_v2.stripe_test_methods','tala_payments_v2.hosted_test_terminal_evidence']],
 ['TELEGRAM_DEMO_FINANCE_DB_URL','tala_finance_v2_test',['tala_finance_v2.journals','tala_finance_v2.held_reversals']],
 ['TELEGRAM_DEMO_LOCATIONS_DB_URL','tala_locations_v2_test',['tala_locations_v2.saved_places','tala_locations_v2.coverage_zones']]
];
const flags=['TALA_TELEGRAM_MODIFIER_PREVIEW_APPROVAL','TALA_TELEGRAM_COUPON_PREVIEW_APPROVAL','TALA_TELEGRAM_AUTH_CUSTOM_CHECKOUT_APPROVAL','TALA_TELEGRAM_CUSTOM_UI_APPROVAL','TALA_TELEGRAM_CUSTOM_CHECKOUT_APPROVAL','TALA_TELEGRAM_CUSTOM_EVIDENCE_APPROVAL','TALA_TELEGRAM_CUSTOM_ORDER_APPROVAL','TALA_TELEGRAM_CUSTOM_COUPON_APPROVAL','TALA_TELEGRAM_CUSTOM_COUPON_ORDER_APPROVAL','TALA_TELEGRAM_CUSTOM_COUPON_SETTLEMENT_APPROVAL','TALA_TELEGRAM_CUSTOM_COUPON_REFUND_APPROVAL','TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL','TALA_TELEGRAM_MEDIA_APPROVAL','TALA_TELEGRAM_PHOTO_UPLOAD_APPROVAL','TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL','TALA_TELEGRAM_SPONSORED_APPROVAL','TALA_TELEGRAM_FINANCE_APPROVAL','TALA_TELEGRAM_DELIVERY_PURCHASE_APPROVAL','TALA_TELEGRAM_DIGITAL_DELIVERY_APPROVAL','TALA_TELEGRAM_TRACKING_APPROVAL'];
function report(name,status){console.log(name+'='+status);}
let incomplete=false;
if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||['CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED','CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED'].some(k=>process.env[k]==='true')||process.env.STRIPE_SECRET_KEY||process.env.STRIPE_WEBHOOK_SECRET||process.env.DATABASE_URL){
 report('INVENTORY','DENIED_UNSAFE_ENVIRONMENT');process.exit(2);
}
for(const [key,name,tables] of checks){
 let pool;
 try{
  const raw=process.env[key];if(!raw){report(key,'NOT_CONFIGURED');incomplete=true;continue;}
  const u=new URL(raw);
  if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1'||u.port!=='15465'||u.pathname!=='/'+name||u.username!=='tala_telegram_lab'||!u.password||u.search||u.hash){report(key,'DENIED_WRONG_TARGET');incomplete=true;continue;}
  pool=new Pool({connectionString:raw,max:1,connectionTimeoutMillis:3000,statement_timeout:5000,options:'-c default_transaction_read_only=on'});
  pool.on('error',()=>{});
  const d=(await pool.query("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local,current_setting('transaction_read_only') AS ro,current_setting('server_version_num')::int AS version")).rows[0];
  if(d.name!==name||d.local!==true||d.ro!=='on'||d.version<180000||d.version>=190000){report(key,'DENIED_TARGET_OR_VERSION');incomplete=true;continue;}
  report(key,'PG18_LOCAL_READONLY');
  for(const table of tables){
   const exists=(await pool.query('SELECT to_regclass($1) IS NOT NULL AS present',[table])).rows[0]?.present===true;
   report(table,exists?'PRESENT':'MISSING');if(!exists)incomplete=true;
  }
  if(name==='tala_core_v2_test'){
   const fixtures=(await pool.query("SELECT count(*)::int AS n FROM tala_core_v2.accounts WHERE is_active AND ((email='telegram-demo-merchant@example.test' AND role='merchant') OR (email='telegram-demo-driver@example.test' AND role='driver'))")).rows[0]?.n;
   report('DEMO_OPERATOR_FIXTURES',fixtures===2?'PRESENT':'MISSING');if(fixtures!==2)incomplete=true;
  }
 }catch{report(key,'CHECK_FAILED');incomplete=true;}finally{await pool?.end().catch(()=>{});}
}
for(const k of flags)report(k,process.env[k]?'CONFIGURED_UNVERIFIED':'NOT_CONFIGURED');
report('INVENTORY',incomplete?'INCOMPLETE':'OBJECTS_PRESENT_NOT_RELEASE_APPROVAL');
process.exitCode=incomplete?1:0;
