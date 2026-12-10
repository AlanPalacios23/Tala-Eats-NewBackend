/** Rehearse an upgrade from the old five-database installer profile to the
 * complete unified schema, on a disposable GitHub-hosted CI cluster only.
 * Does not inspect or touch Kali. Existing fixture hashes must survive.
 */
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
const baseline='4ed902a39a63af399c93989e6fc00eab6096abff';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.env.RUNNER_TEMP||!existsSync(process.env.RUNNER_TEMP)||!process.getuid?.()||process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||['CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED','CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED'].some(k=>process.env[k]!=='false')||process.env.DATABASE_URL||process.env.STRIPE_SECRET_KEY||process.env.STRIPE_WEBHOOK_SECRET)throw Error('CI_REHEARSAL_ONLY');
const git=(...args)=>execFileSync('git',args,{maxBuffer:8*1024*1024});
const sha=git('rev-parse','HEAD').toString().trim();
const manifest=ref=>JSON.parse(execFileSync(process.execPath,['scripts/telegram-kali-deployment-plan.mjs','--manifest',ref],{encoding:'utf8'})).databases;
const before=manifest(baseline),after=manifest(sha);
const oldFiles=new Map(before.flatMap(x=>x.files.map(f=>[f.path,f.blob])));
const newFiles=new Map(after.flatMap(x=>x.files.map(f=>[f.path,f.blob])));
for(const [path,blob] of oldFiles)assert.equal(newFiles.get(path),blob,'Historical migration changed or removed: '+path);
const ciBase='postgresql://integration_ci:integration_ci_local_only@127.0.0.1:15451/';
const pgEnv={PATH:'/usr/bin:/bin',LANG:'C.UTF-8',PGHOST:'127.0.0.1',PGPORT:'15451',PGUSER:'integration_ci',PGPASSWORD:'integration_ci_local_only',PGCONNECT_TIMEOUT:'5'};
function sql(db,statement){
 return execFileSync('/usr/bin/psql',['-X','-qAt','-v','ON_ERROR_STOP=1','--no-password','-d',db,'-c',statement],{env:pgEnv,encoding:'utf8'}).trim();
}
const core='tala_core_v2_test';
assert.equal(sql(core,"SELECT current_database()||':'||inet_server_addr()::text||':'||current_user"),core+':127.0.0.1/32:integration_ci');
assert.equal(sql(core,"SELECT count(*) FROM pg_namespace WHERE nspname LIKE 'tala_%'"),'0');
const names=after.map(x=>x.db),oldDbs=new Set([core,'tala_restaurants_v2_test','tala_users_v2_test','tala_payments_v2_test','tala_integration_v2_test']);
assert.equal(sql(core,"SELECT count(*) FROM pg_database WHERE datname LIKE 'tala_%_v2_test'"),'1');
const created=new Set([core]),applied=new Set();
function create(db){
 assert.ok(names.includes(db));if(created.has(db))return;
 sql(core,'CREATE DATABASE '+db);created.add(db);
}
function apply(db,f,ref){
 assert.ok(created.has(db));assert.ok(!applied.has(f.path));assert.equal(git('rev-parse',ref+':'+f.path).toString().trim(),f.blob);
 const r=spawnSync('/usr/bin/psql',['-X','-q','-v','ON_ERROR_STOP=1','--no-password','-d',db],{env:pgEnv,input:git('show',ref+':'+f.path),encoding:'utf8',maxBuffer:4*1024*1024});
 if(r.status!==0){console.error('UPGRADE_MIGRATION_FAILED '+f.path);console.error(r.stderr?.slice(-2500));throw Error('UPGRADE_MIGRATION_FAILED');}
 applied.add(f.path);console.log('UPGRADE_MIGRATION_PASS '+f.path);
}
// Old deploy/kali-telegram-lab.sh installed five DBs, not retained channel tables.
for(const m of before.filter(x=>oldDbs.has(x.db))){
 create(m.db);
 for(const f of m.files.filter(x=>!x.path.startsWith('modules/whatsapp/migrations/')))apply(m.db,f,baseline);
}
const seedEnv={...process.env,TELEGRAM_CATALOG_DB_URL:ciBase+'tala_restaurants_v2_test',TELEGRAM_ORDERS_QUOTE_DB_URL:ciBase+core,TELEGRAM_INTEGRATION_QUOTE_DB_URL:ciBase+'tala_integration_v2_test',TELEGRAM_SEED_USERS_DB_URL:ciBase+'tala_users_v2_test',TALA_TELEGRAM_CATALOG_APPROVAL:'I_APPROVE_SYNTHETIC_LOCAL_M6_READ_ONLY',TALA_TELEGRAM_QUOTE_APPROVAL:'I_APPROVE_SYNTHETIC_M6_M1_QUOTE_READ_ONLY',TALA_TELEGRAM_SEED_APPROVAL:'I_APPROVE_DISPOSABLE_TELEGRAM_CATALOG_SEED'};
const runner='modules/integration/node_modules/.bin/tsx',seed='modules/integration/scripts/telegram-demo-catalog-bootstrap.ts';
execFileSync(runner,['--no-experimental-strip-types',seed],{env:seedEnv,stdio:'inherit'});
const targets=[[core,'tala_core_v2.accounts'],[core,'tala_core_v2.restaurants'],[core,'tala_core_v2.catalog_products'],[core,'tala_core_v2.restaurant_memberships'],['tala_restaurants_v2_test','tala_restaurants_v2.stores'],['tala_restaurants_v2_test','tala_restaurants_v2.products'],['tala_restaurants_v2_test','tala_restaurants_v2.branch_stock'],['tala_integration_v2_test','tala_integration_v2.branch_catalog_links'],['tala_integration_v2_test','tala_integration_v2.variant_catalog_links']];
const fingerprint=()=>targets.map(([db,table])=>sql(db,"SELECT count(*)::text||':'||md5(coalesce(string_agg(to_jsonb(t)::text,',' ORDER BY to_jsonb(t)::text),'')) FROM "+table+' t'));
const snapshots=fingerprint(),initialCount=applied.size;
assert.equal(snapshots[1].split(':')[0],'10');assert.equal(snapshots[2].split(':')[0],'100');
// Forward-only missing steps, without reapplying historical DDL or seed.
for(const m of after){
 create(m.db);
 for(const f of m.files)if(!applied.has(f.path))apply(m.db,f,sha);
}
assert.equal(applied.size,newFiles.size);assert.equal(created.size,10);assert.deepEqual(fingerprint(),snapshots);
for(const [db,table] of [[core,'tala_whatsapp_v2.food_modifier_schemas'],['tala_payments_v2_test','tala_payments_v2.hosted_test_terminal_evidence'],['tala_finance_v2_test','tala_finance_v2.held_reversals'],['tala_locations_v2_test','tala_locations_v2.saved_places'],['tala_integration_v2_test','tala_integration_v2.telegram_custom_checkout_reviews'],['tala_integration_v2_test','tala_integration_v2.crece_coupon_lab_consumptions'],['tala_integration_v2_test','tala_integration_v2.crece_sponsored_directory_events']]){
 assert.equal(sql(db,"SELECT to_regclass('"+table+"') IS NOT NULL"),'t',table);
}
const replay=spawnSync(runner,['--no-experimental-strip-types',seed],{env:seedEnv,encoding:'utf8'});
assert.notEqual(replay.status,0);assert.match(replay.stderr??'',/TELEGRAM_SEED_NOT_EMPTY/);assert.deepEqual(fingerprint(),snapshots);
console.log(JSON.stringify({status:'UPGRADE_REHEARSAL_PASS',baseline,source:sha,initialMigrations:initialCount,addedMigrations:applied.size-initialCount,totalMigrations:applied.size,databases:created.size,preservedFixtureTables:targets.length,restaurants:10,products:100,reseedDenied:true,postgresVersion:sql(core,'SHOW server_version'),commercialReady:false}));
