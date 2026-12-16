/**
 * Private pilot pickup audit, no writes or network provider requests.
 * Run via git show | node from the installed pilot root, Node 24.
 * Output excludes full IDs, credentials, payment refs and raw errors.
 * Only audits one explicitly selected 8-hex display prefix.
 */
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const require=createRequire(resolve('modules/integration/package.json'));
const {Pool}=require('pg');
const prefix=(process.argv[2]??'').toLowerCase();
const pools=[];
let failures=0,stage='ENV';
const report=(key,ok)=>{console.log(key+'='+(ok?'PASS':'FAIL'));if(!ok)failures++;};
const unique=rows=>{if(rows.length!==1)throw Error('EXPECTED_UNIQUE');return rows[0];};
const same=(a,b)=>String(a)===String(b);
async function connect(key,name){
 stage='DB_'+name;
 const u=new URL(process.env[key]??'');
 if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1'||u.port!=='15465'||u.pathname!=='/'+name||u.username!=='tala_telegram_lab'||!u.password||u.search||u.hash)throw Error('TARGET');
 const p=new Pool({connectionString:u.href,max:1,connectionTimeoutMillis:3000,statement_timeout:5000,options:'-c default_transaction_read_only=on'});
 pools.push(p);p.on('error',()=>{});
 const d=unique((await p.query("SELECT current_database() AS db,current_user AS actor,inet_server_addr()=inet '127.0.0.1' AS local,inet_server_port() AS port,current_setting('transaction_read_only') AS ro,current_setting('server_version_num')::int AS version")).rows);
 if(d.db!==name||d.actor!=='tala_telegram_lab'||d.local!==true||d.port!==15465||d.ro!=='on'||d.version<180000||d.version>=190000)throw Error('TARGET');
 return p;
}
try{
 if(!/^[0-9a-f]{8}$/.test(prefix)||process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||['CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED','CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED'].some(k=>process.env[k]==='true')||process.env.STRIPE_SECRET_KEY||process.env.STRIPE_WEBHOOK_SECRET||process.env.DATABASE_URL||process.env.PGHOST)throw Error('ENV');
 const core=await connect('TELEGRAM_ORDERS_QUOTE_DB_URL','tala_core_v2_test');
 const integration=await connect('TELEGRAM_STATE_DB_URL','tala_integration_v2_test');
 const m6=await connect('TELEGRAM_CATALOG_DB_URL','tala_restaurants_v2_test');
 const m8=await connect('TELEGRAM_DEMO_PAYMENTS_DB_URL','tala_payments_v2_test');
 const m3=await connect('TELEGRAM_DEMO_FINANCE_DB_URL','tala_finance_v2_test');
 console.log('FIVE_DATABASES_READONLY=PASS');
 stage='M1_ORDER';
 const o=unique((await core.query("SELECT id,buyer_id,restaurant_id,status,payment_status,payment_method,fulfillment,total_minor::text,price_snapshot,version::text FROM tala_core_v2.orders WHERE left(id::text,8)=$1 LIMIT 2",[prefix])).rows);
 console.log('ORDER_PREFIX_UNIQUE=PASS');
 report('M1_PICKUP_DELIVERED',o.status==='delivered'&&o.fulfillment==='pickup');
 report('M1_PAYMENT_PAID',o.payment_status==='paid'&&o.payment_method==='stripe');
 stage='M1_LINES';
 const lines=(await core.query('SELECT product_id,unit_minor::text,quantity FROM tala_core_v2.order_lines WHERE order_id=$1 ORDER BY line_number',[o.id])).rows;
 const s=o.price_snapshot;
 const frozen=s?.lines;
 report('M1_FROZEN_LINES',Array.isArray(frozen)&&lines.length>0&&lines.length===frozen.length&&lines.every((l,i)=>l.product_id===frozen[i].productId&&same(l.unit_minor,frozen[i].unitMinor)&&l.quantity===frozen[i].quantity));
 const items=lines.reduce((n,l)=>n+BigInt(l.unit_minor)*BigInt(l.quantity),0n);
 const commission=(items*1700n+5000n)/10000n;
 const raw=(items*700n+5000n)/10000n,service=raw>2500n?2500n:raw;
 const total=items+service;
 const merchant=items-commission,platform=commission+service;
 report('M1_PRICING_V4',s.policyVersion==='pilot-2026-12-v4-17pct-7pct-cap2500'&&same(s.itemsMinor,items)&&same(s.merchantCommissionMinor,commission)&&same(s.merchantPayableMinor,merchant)&&same(s.serviceFeeMinor,service)&&same(s.deliveryFeeMinor,0)&&same(s.driverPayableMinor,0)&&same(s.tipMinor,0)&&same(s.platformGrossMinor,platform)&&same(s.totalMinor,total)&&same(o.total_minor,total));
 console.log('ITEMS_MINOR='+items);
 console.log('SERVICE_MINOR='+service);
 console.log('MERCHANT_COMMISSION_MINOR='+commission);
 console.log('MERCHANT_PAYABLE_MINOR='+merchant);
 console.log('PLATFORM_GROSS_MINOR='+platform);
 console.log('TOTAL_MINOR='+total);
 stage='M1_EVENTS';
 const events=(await core.query('SELECT new_status,count(*)::int AS n FROM tala_core_v2.order_events WHERE order_id=$1 GROUP BY new_status',[o.id])).rows;
 const by=new Map(events.map(e=>[e.new_status,e.n]));
 report('M1_TERMINAL_EVENT_UNIQUE',by.get('delivered')===1);
 console.log('M1_EVENT_STATES='+events.map(x=>x.new_status+':'+x.n).sort().join(','));
 stage='M11_INTENT';
 const i=unique((await integration.query('SELECT intent_id,m8_payment_id,m4_customer_id,m1_buyer_id,state FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_order_id=$1 LIMIT 2',[o.id])).rows);
 report('M11_INTENT_VERIFIED',i.state==='verified'&&i.m1_buyer_id===o.buyer_id);
 stage='M8_PAYMENT';
 const p=unique((await m8.query('SELECT id,order_ref,customer_ref,provider,provider_ref,state,amount_cents::text,currency FROM tala_payments_v2.payments WHERE id=$1',[i.m8_payment_id])).rows);
 const offline=typeof p.provider_ref==='string'&&p.provider_ref==='pi_TalaOffline'+p.id.replace(/-/g,'');
 report('M8_PAYMENT_MATCH',p.provider==='stripe_test'&&p.state==='succeeded'&&p.order_ref===o.id&&p.customer_ref===i.m4_customer_id&&p.currency==='MXN'&&same(p.amount_cents,total));
 console.log('M8_PAYMENT_ORIGIN='+(offline?'SYNTHETIC_OFFLINE':'NOT_CLASSIFIED_AS_OFFLINE'));
 const facts=(await m8.query("SELECT fact_type,amount_cents::text,currency,source,refund_id,stripe_event_id FROM tala_payments_v2.stripe_test_facts WHERE payment_id=$1",[p.id])).rows;
 const funds=facts.filter(f=>f.fact_type==='FundsConfirmed.v1'&&f.source==='stripe_test'&&f.currency==='MXN'&&f.refund_id===null&&same(f.amount_cents,total));
 report('M8_FUNDS_FACT_UNIQUE',funds.length===1&&(!offline||funds[0].stripe_event_id==='evt_TalaOffline'+p.id.replace(/-/g,'')));
 const refunds=unique((await m8.query("SELECT count(*)::int AS n FROM tala_payments_v2.refunds WHERE payment_id=$1 AND state IN ('requested','succeeded')",[p.id])).rows);
 report('M8_NO_ACTIVE_REFUNDS',refunds.n===0&&!facts.some(f=>f.refund_id!==null));
 stage='M6_HOLD';
 const h=unique((await m6.query('SELECT hold_id,state,m1_order_id FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1',[i.intent_id])).rows);
 report('M6_HOLD_CONFIRMED',h.state==='confirmed'&&h.m1_order_id===o.id);
 const hl=(await m6.query('SELECT variant_id,quantity,price_minor::text,stock_before,stock_after FROM tala_restaurants_v2.order_stock_hold_lines WHERE hold_id=$1',[h.hold_id])).rows;
 report('M6_STOCK_DEDUCTION',hl.length>0&&hl.every(l=>Number.isInteger(l.stock_before)&&Number.isInteger(l.stock_after)&&l.stock_before-l.stock_after===l.quantity)&&hl.reduce((n,l)=>n+BigInt(l.price_minor)*BigInt(l.quantity),0n)===items&&hl.reduce((n,l)=>n+l.quantity,0)===lines.reduce((n,l)=>n+l.quantity,0));
 // M1 inventory mutation is atomic with order creation, but current stock
 // alone cannot prove its exact historical delta. No historical delta claim.
 console.log('M1_HISTORICAL_STOCK_DELTA=NOT_INDEPENDENTLY_VERIFIED');
 stage='M3_JOURNAL';
 const journals=(await m3.query('SELECT kind,restaurant_id,snapshot,lines FROM tala_finance_v2.journals WHERE order_id=$1',[o.id])).rows;
 console.log('M3_JOURNAL_COUNT='+journals.length);
 if(journals.length===0){
  console.log('M3_JOURNAL=PENDING_NOT_POSTED');
 }else{
  const j=journals[0],a=Array.isArray(j.lines)?j.lines:[];
  const debits=a.filter(l=>l.side==='debit').reduce((n,l)=>n+BigInt(l.amountMinor),0n);
  const credits=a.filter(l=>l.side==='credit').reduce((n,l)=>n+BigInt(l.amountMinor),0n);
  report('M3_JOURNAL_BALANCED',journals.length===1&&j.kind==='allocation_held'&&j.restaurant_id===o.restaurant_id&&a.length>0&&a.every(l=>['debit','credit'].includes(l.side)&&BigInt(l.amountMinor)>0n)&&debits===total&&credits===total&&same(j.snapshot?.totalMinor,total)&&same(j.snapshot?.merchantPayableMinor,merchant)&&same(j.snapshot?.platformGrossMinor,platform));
 }
 console.log('PICKUP_AUDIT='+(!failures?(journals.length===0?'CORE_PASS_M3_PENDING':'CORE_AND_JOURNAL_PASS'):'FAIL'));
 console.log('REMOTE_STRIPE_TEST=NOT_CERTIFIED');
 console.log('COMMERCIAL_READY=false');
 process.exitCode=failures?1:0;
}catch{
 console.log('PICKUP_AUDIT=CHECK_FAILED_'+stage);
 console.log('COMMERCIAL_READY=false');
 process.exitCode=1;
}finally{await Promise.allSettled(pools.map(p=>p.end()));}
