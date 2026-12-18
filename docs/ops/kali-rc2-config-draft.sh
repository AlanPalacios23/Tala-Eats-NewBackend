#!/usr/bin/env bash
# Build private RC2 config draft only. Never replaces pilot.env or starts processes.
set -Eeuo pipefail
umask 077
cd "$HOME/tala-telegram-pilot"
REF=f71a96abec7f6f78647c0dff4ab9cef8052c5a9e
[[ "$(git rev-parse HEAD)" == "$REF" ]]
git branch backup/pilot-ux10-20261212 1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da 2>/dev/null ||
  [[ "$(git rev-parse backup/pilot-ux10-20261212)" == 1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da ]]
echo "Configuration draft only; no services will start."
read -rs -p 'Stripe TEST secret key (sk_test_..., Enter if unavailable): ' NEW_RC2_STRIPE </dev/tty; echo
read -rs -p 'Stripe TEST webhook secret (whsec_..., Enter if unavailable): ' NEW_RC2_WEBHOOK </dev/tty; echo
printf '%s\n' 'Synthetic TEST tariff only, not a commercial tariff. Enter leaves configuration pending.'
read -r -p 'Base tariff in cents MXN: ' NEW_RC2_BASE </dev/tty
read -r -p 'Per kilometre in cents MXN: ' NEW_RC2_KM </dev/tty
read -r -p 'Maximum distance in metres: ' NEW_RC2_METERS </dev/tty
export NEW_RC2_STRIPE NEW_RC2_WEBHOOK NEW_RC2_BASE NEW_RC2_KM NEW_RC2_METERS
node --input-type=module <<'NODE'
import {MENU_DIGITAL_FLAGS,FOOD_MENU_FLAGS,MENU_DIGITAL_DATABASES,FOOD_MENU_DATABASES,inspectMenuDigitalConfig} from './scripts/telegram-menu-digital-config.mjs';
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,lstatSync,realpathSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
const dir=join(homedir(),'.config/tala-telegram'),cfg=join(dir,'pilot.env'),dst=join(dir,'pilot.rc2.env');
const uid=process.getuid();
for(const [p,mode,isDir] of [[dir,0o700,true],[cfg,0o600,false]]){const s=lstatSync(p);if(!uid||s.uid!==uid||s.isSymbolicLink()||(s.mode&0o777)!==mode||realpathSync(p)!==p||(isDir?!s.isDirectory():!s.isFile()))throw Error('PRIVATE_PATH_REQUIRED')}
const env=parseEnv(readFileSync(cfg,'utf8'));
for(const k of ['STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET','DATABASE_URL'])if(env[k])throw Error('UNSAFE_EXISTING_CONFIG');
const base=new URL(env.TELEGRAM_STATE_DB_URL);
if(base.protocol!=='postgresql:'||base.hostname!=='127.0.0.1'||base.port!=='15465'||base.username!=='tala_telegram_lab'||base.pathname!=='/tala_integration_v2_test'||!base.password||base.search||base.hash)throw Error('WRONG_TARGET');
const draft={...env,...MENU_DIGITAL_FLAGS,...FOOD_MENU_FLAGS};
for(const k of ['TALA_TELEGRAM_DEMO_ACCOUNT_APPROVAL','TELEGRAM_DEMO_ACCOUNT_KEY'])delete draft[k];
for(const [key,db] of Object.entries({...MENU_DIGITAL_DATABASES,...FOOD_MENU_DATABASES})){const u=new URL(base);u.pathname='/'+db;draft[key]??=u.href;}
for(const k of ['TELEGRAM_NATIVE_PHONE_KEY','TELEGRAM_NATIVE_M4_PEPPER','TELEGRAM_DINE_IN_QR_KEY','TELEGRAM_NATIVE_FOOD_REVIEW_KEY','TELEGRAM_NATIVE_FOOD_LOCATION_KEY','TELEGRAM_NATIVE_FOOD_DELIVERY_REVIEW_KEY','TELEGRAM_NATIVE_DELIVERY_ANALYTICS_ORDERS_KEY','TELEGRAM_NATIVE_DELIVERY_ANALYTICS_LOGISTICS_KEY','TELEGRAM_NATIVE_DELIVERY_ANALYTICS_PAYMENTS_KEY'])draft[k]??=randomBytes(32).toString('hex');
draft.TELEGRAM_NATIVE_DELIVERY_ANALYTICS_KID??='rc2-lab';
for(const [p,k,re] of [['NEW_RC2_STRIPE','TELEGRAM_CONFIGURED_STRIPE_TEST_KEY',/^sk_test_[A-Za-z0-9_]{12,}$/],['NEW_RC2_WEBHOOK','TALA_DINE_IN_STRIPE_TEST_SIGNING_SECRET',/^whsec_[A-Za-z0-9_]{16,}$/]]){const v=process.env[p];if(v){if(!re.test(v))throw Error('INVALID_TEST_KEY_FORMAT');draft[k]=v;}}
if(draft.TELEGRAM_MINIAPP_URL&&!draft.TELEGRAM_CHECKOUT_RETURN_ORIGIN)draft.TELEGRAM_CHECKOUT_RETURN_ORIGIN=new URL(draft.TELEGRAM_MINIAPP_URL).origin+'/';
draft.TALA_DINE_IN_STRIPE_TEST_PORT??='18452';draft.TALA_DINE_IN_STAFF_PORT??='18453';
const inputs=['NEW_RC2_BASE','NEW_RC2_KM','NEW_RC2_METERS'];
if(inputs.every(k=>process.env[k]!=='')){for(const [i,k] of ['TELEGRAM_NATIVE_FOOD_TARIFF_BASE_MINOR','TELEGRAM_NATIVE_FOOD_TARIFF_PER_KM_MINOR','TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS'].entries())draft[k]=process.env[inputs[i]];draft.TELEGRAM_NATIVE_FOOD_TARIFF_VERSION='distance-lab-rc2-test';}
if(!draft.TELEGRAM_NATIVE_DELIVERY_DISPATCH_DRIVER_IDS){
 const {Pool}=createRequire(resolve('modules/integration/package.json'))('pg');
 const u=new URL(base);u.pathname='/tala_core_v2_test';
 const pool=new Pool({connectionString:u.href,max:1,connectionTimeoutMillis:3000,options:'-c default_transaction_read_only=on'});
 try{const d=(await pool.query("SELECT current_database() db, inet_server_addr()=inet '127.0.0.1' local,inet_server_port() port,current_user actor,current_setting('transaction_read_only') ro")).rows[0];if(d.db!=='tala_core_v2_test'||!d.local||d.port!==15465||d.actor!=='tala_telegram_lab'||d.ro!=='on')throw Error('WRONG_TARGET');const rows=(await pool.query("SELECT id::text FROM tala_core_v2.accounts WHERE email='telegram-demo-driver@example.test' AND role='driver' AND is_active")).rows;if(rows.length===1)draft.TELEGRAM_NATIVE_DELIVERY_DISPATCH_DRIVER_IDS=rows[0].id;}finally{await pool.end()}
}
function quote(v){if(v.includes('\n')||v.includes('\r'))throw Error('CONFIG_REVIEW_REQUIRED');if(!v.includes("'"))return "'"+v+"'";if(!v.includes('"'))return '"'+v+'"';throw Error('CONFIG_REVIEW_REQUIRED')}
const content=Object.entries(draft).map(([k,v])=>{if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)||typeof v!=='string')throw Error('CONFIG_REVIEW_REQUIRED');return k+'='+quote(v)}).join('\n')+'\n';
const parsed=parseEnv(content);if(Object.entries(draft).some(([k,v])=>parsed[k]!==v))throw Error('CONFIG_ROUNDTRIP_FAILED');
writeFileSync(dst,content,{mode:0o600,flag:'wx'});
const report=inspectMenuDigitalConfig(parsed);
console.log(JSON.stringify({profile:report.profile,ready:report.ready,commercialReady:false,draftCreated:true,activeConfigChanged:false,checks:report.checks.filter(x=>x.status!=='MATCH')},null,2));
NODE
unset NEW_RC2_STRIPE NEW_RC2_WEBHOOK NEW_RC2_BASE NEW_RC2_KM NEW_RC2_METERS
