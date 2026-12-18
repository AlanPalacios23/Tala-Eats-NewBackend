#!/usr/bin/env bash
# RC2 Food preproduction readiness. Read-only, NO secrets, NO service restarts.
set -euo pipefail
cd "$HOME/tala-telegram-pilot"
test "$(id -u)" != 0
test "$(node -p 'process.versions.node.split(".")[0]')" = 24
CFG="$HOME/.config/tala-telegram/pilot.env"
test -f "$CFG"
env -i HOME="$HOME" PATH="$PATH" node --env-file="$CFG" --input-type=module <<'NODE'
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {createDecipheriv} from 'node:crypto';
const {Pool}=createRequire(resolve('modules/integration/package.json'))('pg');
const env=process.env,pools=[];
let stage='CONFIG';
const result={commercialReady:false,readOnly:true};
const check=(x)=>{if(!x)throw Error('CHECK')};
async function open(key,db){
 stage='DATABASE_'+db;
 const u=new URL(env[key]??'');
 check(u.protocol==='postgresql:'&&u.hostname==='127.0.0.1'&&u.port==='15465'&&u.username==='tala_telegram_lab'&&u.password&&u.pathname==='/'+db&&!u.search&&!u.hash);
 const p=new Pool({connectionString:u.href,max:1,connectionTimeoutMillis:5000,statement_timeout:8000,options:'-c default_transaction_read_only=on'});
 pools.push(p);
 const d=(await p.query("SELECT current_database() db,inet_server_addr()=inet '127.0.0.1' local,inet_server_port() port,current_setting('transaction_read_only') ro,current_setting('data_directory') dir")).rows[0];
 check(d?.db===db&&d.local===true&&d.port===15465&&d.ro==='on'&&d.dir===join(env.HOME,'.local/share/tala-telegram-lab/data'));
 return p;
}
try{
 check(env.NODE_ENV==='test'&&env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED==='false'&&env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED==='false');
 check(env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_APPROVAL==='I_APPROVE_SYNTHETIC_NATIVE_DELIVERY_PREVIEW_ONLY'&&/^[a-f0-9]{64}$/.test(env.TELEGRAM_NATIVE_FOOD_LOCATION_KEY??''));
 const integration=await open('TELEGRAM_STATE_DB_URL','tala_integration_v2_test');
 await open('TELEGRAM_DEMO_USERS_DB_URL','tala_users_v2_test');
 await open('TELEGRAM_ORDERS_QUOTE_DB_URL','tala_core_v2_test');
 const restaurants=await open('TELEGRAM_CATALOG_DB_URL','tala_restaurants_v2_test');
 const locations=await open('TELEGRAM_NATIVE_FOOD_LOCATIONS_DB_URL','tala_locations_v2_test');
 result.databaseConnections=5;
 stage='NATIVE_REGISTRATION';
 const owners=(await integration.query(`SELECT DISTINCT b.registration_id AS id
 FROM tala_integration_v2.telegram_contact_bindings b
 JOIN tala_integration_v2.customer_identity_links l ON l.m4_user_id=b.registration_id
 WHERE l.proof_method='native_telegram_projection_lab'
 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.telegram_contact_revocations r WHERE r.bot_id=b.bot_id AND r.subject_hash=b.subject_hash)
 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.customer_link_revocations r WHERE r.m4_user_id=b.registration_id)
 LIMIT 51`)).rows;
 check(owners.length<=50);result.activeNativeRegistrations=owners.length;
 stage='LOCATION_READ';
 const key=Buffer.from(env.TELEGRAM_NATIVE_FOOD_LOCATION_KEY,'hex');
 let saved=0,decryptFailures=0,synthetic=0,ownersWithSynthetic=0;
 for(const owner of owners){
  const rows=(await locations.query(`SELECT id,owner_id,ciphertext,nonce,auth_tag,is_default,version
   FROM tala_locations_v2.saved_places WHERE owner_id=$1::uuid AND deleted_at IS NULL
   ORDER BY is_default DESC,created_at DESC,id DESC LIMIT 15`,[owner.id])).rows;
  let eligible=0;
  for(const row of rows){
   saved++;
   try{
    const dec=createDecipheriv('aes-256-gcm',key,row.nonce);
    dec.setAAD(Buffer.from('m7|'+owner.id+'|'+row.id+'|v1'));
    dec.setAuthTag(row.auth_tag);
    const d=JSON.parse(Buffer.concat([dec.update(row.ciphertext),dec.final()]).toString('utf8'));
    if(d.city==='tala'&&/^DEMO [a-zA-Z0-9 _-]{1,45}$/.test(d.label)&&typeof d.addressLine==='string'&&d.addressLine.startsWith('Destino ficticio ')&&d.reference===''&&d.postalCode===null){eligible++;synthetic++;}
   }catch{decryptFailures++;}
  }
  if(eligible)ownersWithSynthetic++;
 }
 Object.assign(result,{savedPlaces:saved,decryptFailures,syntheticPlaces:synthetic,ownersWithSynthetic});
 stage='COVERAGE';
 const z=(await locations.query("SELECT (SELECT count(*)::int FROM tala_locations_v2.coverage_zones WHERE city='tala' AND status='active') AS circles,(SELECT count(*)::int FROM tala_locations_v2.polygon_zones WHERE city='tala' AND status='active') AS polygons")).rows[0];
 result.activeCoverageZones=z.circles+z.polygons;
 stage='RESTAURANTS';
 const b=(await restaurants.query(`SELECT count(*)::int AS branches,
 count(*) FILTER(WHERE b.is_active AND b.delivery_enabled)::int AS delivery,
 count(*) FILTER(WHERE b.is_active AND b.delivery_enabled AND b.latitude IS NOT NULL AND b.longitude IS NOT NULL)::int AS origins
 FROM tala_restaurants_v2.branches b JOIN tala_restaurants_v2.stores s ON s.id=b.store_id
 WHERE s.slug LIKE 'telegram-demo-%' AND b.city='tala'`)).rows[0];
 Object.assign(result,{demoBranches:b.branches,deliveryEnabledBranches:b.delivery,deliveryBranchesWithOrigin:b.origins});
 result.readyForDestinationTest=owners.length>0&&decryptFailures===0&&ownersWithSynthetic===owners.length&&result.activeCoverageZones>0&&b.origins>0;
 console.log(JSON.stringify(result,null,2));
 if(!result.readyForDestinationTest)process.exitCode=2;
}catch(e){
 // SQLSTATE category only; never output SQL parameters, connection strings or row contents.
 const code=typeof e?.code==='string'&&/^[0-9A-Z]{5}$/.test(e.code)?e.code:'CHECK_FAILED';
 console.log(JSON.stringify({...result,readyForDestinationTest:false,failedStage:stage,code},null,2));process.exitCode=1;
}finally{await Promise.allSettled(pools.map(p=>p.end()));}
NODE
