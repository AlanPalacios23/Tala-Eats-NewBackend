import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const manifest=JSON.parse(readFileSync(new URL('../release/core-v2-unified-integration.json',import.meta.url),'utf8'));
const files=readdirSync(new URL('../modules/integration/migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort();
test('unified LAB has one ordered migration series and preserves Telegram migrations',()=>{
 const ids=files.map(x=>Number(x.split('_')[0]));
 assert.deepEqual(ids,Array.from({length:61},(_,i)=>i+1));
 assert.equal(files.filter(x=>x.includes('_telegram_')).length,11);
 assert.ok(files.includes('032_telegram_custom_checkout_reviews_lab.sql'));
 assert.ok(files.includes('033_crece_coupon_application_lab.sql'));
 assert.ok(files.includes('034_crece_coupon_consumption_lab.sql'));
 assert.ok(files.includes('035_crece_sponsored_directory_lab.sql'));
 assert.ok(files.includes('036_dine_in_table_sessions.sql'));
 assert.ok(files.includes('037_dine_in_checkout_binding.sql'));
 assert.ok(files.includes('038_dine_in_hosted_nonissuance.sql'));
 assert.ok(files.includes('039_dine_in_group_cart_lab.sql'));
 assert.ok(files.includes('040_dine_in_group_review_lab.sql'));
 assert.ok(files.includes('041_dine_in_group_consumption_lab.sql'));
 assert.ok(files.includes('042_dine_in_group_restore_lab.sql'));
 assert.ok(files.includes('043_telegram_contact_registration_lab.sql'));
 assert.ok(files.includes('044_telegram_native_identity_link_lab.sql'));
 assert.ok(files.includes('050_native_food_pickup_nonissuance.sql'));
 assert.ok(files.includes('051_native_food_single_pending.sql'));
 assert.equal(Object.keys(manifest.integrated.migrationMap).length,14);
 for(const [oldPath,newPath] of Object.entries(manifest.integrated.migrationMap)){
  assert.equal(Number(newPath.split('/').at(-1).split('_')[0]),Number(oldPath.split('/').at(-1).split('_')[0])+5);
  const sql=readFileSync(new URL('../'+newPath,import.meta.url));
  assert.ok(sql.length>0);
 }
});
test('unification cannot imply commercial approval',()=>{
 assert.equal(manifest.commercialActivation,false);
 assert.equal(manifest.stage,'partial_lab');
 assert.equal(manifest.restrictions.commercialReady,false);
 assert.equal(manifest.restrictions.livePayment,false);
 assert.ok(manifest.pending.length>=1);
 const crece=JSON.parse(readFileSync(new URL('../release/crece-commercial-certification.json',import.meta.url),'utf8'));
 assert.equal(crece.benefits.length,27);assert.ok(crece.benefits.every(b=>b.status==='blocked'));
});


test('Kali deployment planner pins all ten TEST database migration groups without executing them',async()=>{
 const {execFileSync,spawnSync}=await import('node:child_process');
 const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 const plan=JSON.parse(execFileSync(process.execPath,['scripts/telegram-kali-deployment-plan.mjs','--manifest',sha],{encoding:'utf8'}));
 assert.equal(plan.source,sha);assert.equal(plan.executed,false);assert.equal(plan.commercialReady,false);
 assert.equal(plan.databases.length,10);assert.equal(new Set(plan.databases.map(x=>x.db)).size,10);
 const group=db=>plan.databases.find(x=>x.db===db).files;
 assert.equal(group('tala_integration_v2_test').length,61);
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('061_crece_scheduled_capacity_lab.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('060_crece_catalog_publication_lab.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('059_crece_coupon_delivery_evidence.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('058_native_food_custom_delivery_evidence.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('057_native_food_telegram_notices.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('054_food_pickup_single_pending.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('053_custom_hosted_nonissuance.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('052_native_food_expired_without_window.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('051_native_food_single_pending.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('050_native_food_pickup_nonissuance.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('046_dine_in_configured_intent_plan_lab.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('047_table_signed_inbox.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('048_dine_in_telegram_notices.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('049_dine_in_durable_signed_inbox.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('045_dine_in_custom_draft_lab.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('044_telegram_native_identity_link_lab.sql')));
 assert.equal(group('tala_users_v2_test').length,10);
 assert.ok(group('tala_users_v2_test').some(x=>x.path.endsWith('010_telegram_native_customer_lab.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('043_telegram_contact_registration_lab.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('042_dine_in_group_restore_lab.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('041_dine_in_group_consumption_lab.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('040_dine_in_group_review_lab.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('039_dine_in_group_cart_lab.sql')));
 assert.ok(group('tala_integration_v2_test').some(x=>x.path.endsWith('036_dine_in_table_sessions.sql')));
 assert.equal(group('tala_finance_v2_test').length,11);
 assert.ok(group('tala_finance_v2_test').some(x=>x.path.endsWith('011_delivery_coupon_held_allocation.sql')));
 assert.equal(group('tala_locations_v2_test').length,2);
 assert.ok(group('tala_core_v2_test').some(x=>x.path.endsWith('007_food_modifiers_flows_lab.sql')));
 assert.ok(group('tala_payments_v2_test').some(x=>x.path.endsWith('005_hosted_terminal_evidence.sql')));
 assert.ok(group('tala_payments_v2_test').some(x=>x.path.endsWith('006_hosted_nonissuance.sql')));
 for(const db of plan.databases){
  assert.match(db.db,/^tala_[a-z]+_v2_test$/);
  for(const f of db.files)assert.equal(f.blob,execFileSync('git',['rev-parse',sha+':'+f.path],{encoding:'utf8'}).trim());
 }
 const denied=spawnSync(process.execPath,['scripts/telegram-kali-deployment-plan.mjs','--inspect',sha],{encoding:'utf8',env:{...process.env,NODE_ENV:'production'}});
 assert.equal(denied.status,2);assert.match(denied.stderr,/DEPLOY_PLAN_DENIED/);
});


test('Kali backup refuses unapproved and non-LAB invocations before reading configuration',async()=>{
 const {spawnSync}=await import('node:child_process');
 const command='scripts/telegram-kali-backup-lab.mjs';
 for(const [args,env] of [[[],{NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false'}],[['I_APPROVE_QUIESCED_PRIVATE_TELEGRAM_LAB_BACKUP_ONLY'],{NODE_ENV:'production'}]]){
  const denied=spawnSync(process.execPath,[command,...args],{encoding:'utf8',env:{...process.env,...env}});
  assert.equal(denied.status,1);assert.match(denied.stderr,/TELEGRAM_LAB_BACKUP_DENIED_OR_FAILED/);
 }
});

test('Kali inventory distinguishes installed unconfigured databases and denies incorrect server identity without network',async()=>{
 const {execFileSync,spawnSync}=await import('node:child_process');
 const {mkdtempSync,mkdirSync,writeFileSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join,resolve}=await import('node:path');
 const root=resolve('.');
 const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 const gitDir=execFileSync('git',['rev-parse','--absolute-git-dir'],{encoding:'utf8'}).trim();
 const temp=mkdtempSync(join(tmpdir(),'tala-inventory-fixture-'));
 try{
  // The planner resolves pg from cwd. Supply a deliberately isolated fake
  // package so no real credentials, database or network can ever be used.
  const pkg=join(temp,'modules/integration/node_modules/pg');
  mkdirSync(pkg,{recursive:true});
  writeFileSync(join(temp,'modules/integration/package.json'),'{}');
  writeFileSync(join(pkg,'index.js'),`
const assert=require('node:assert/strict');
const available=['tala_integration_v2_test','tala_finance_v2_test','tala_locations_v2_test'];
exports.Pool=class {
 constructor(config){
  const url=new URL(config.connectionString);
  assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'15465');
  assert.equal(url.username,'tala_telegram_lab');
  assert.equal(config.options,'-c default_transaction_read_only=on');
  this.db=url.pathname.slice(1);assert.ok(available.includes(this.db));
 }
 on(){}
 async end(){}
 async query(sql){
  assert.match(sql,/^SELECT /);
  if(sql.startsWith('SELECT current_database()'))return {rows:[{db:this.db,local:true,port:process.env.FIXTURE_WRONG_PORT==='1'?15445:15465,actor:process.env.FIXTURE_WRONG_ACTOR==='1'?'other':'tala_telegram_lab',ro:'on',version:180007}]};
  if(sql.startsWith('SELECT datname FROM pg_database'))return {rows:available.map(datname=>({datname}))};
  if(sql.startsWith('SELECT n.nspname AS schema'))return {rows:[{schema:'tala_fixture',name:'fixture_table',kind:'r'}]};
  throw Error('unexpected query');
 }
};`);
  const env={PATH:process.env.PATH,GIT_DIR:gitDir,GIT_WORK_TREE:root,NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TELEGRAM_STATE_DB_URL:'postgresql://tala_telegram_lab:synthetic_inventory_password@127.0.0.1:15465/tala_integration_v2_test'};
  const run=extra=>{
   const result=spawnSync(process.execPath,[join(root,'scripts/telegram-kali-deployment-plan.mjs'),'--inspect',sha],{cwd:temp,env:{...env,...extra},encoding:'utf8',timeout:15000});
   assert.ifError(result.error);assert.equal(result.status,1,result.stderr);
   assert.ok(!result.stdout.includes('synthetic_inventory_password'));
   const report=JSON.parse(result.stdout);
   assert.equal(report.executed,false);assert.equal(report.commercialReady,false);
   return report;
  };
  const report=run({});
  const entry=(r,db)=>r.databases.find(x=>x.db===db);
  assert.equal(report.status,'BLOCKED');
  assert.equal(entry(report,'tala_finance_v2_test').status,'MISSING_CONFIGURATION');
  assert.equal(entry(report,'tala_finance_v2_test').inventoryConnection,'LOCAL_PG18_READONLY');
  assert.deepEqual(entry(report,'tala_finance_v2_test').objects,[{schema:'tala_fixture',name:'fixture_table',kind:'r'}]);
  assert.equal(entry(report,'tala_finance_v2_test').history,'UNVERIFIED');
  assert.equal(entry(report,'tala_core_v2_test').status,'MISSING_DATABASE');
  const invalid=run({TELEGRAM_DEMO_FINANCE_DB_URL:'postgresql://tala_telegram_lab:synthetic_inventory_password@127.0.0.1:15445/tala_finance_v2_test'});
  assert.equal(entry(invalid,'tala_finance_v2_test').status,'CONNECTION_DENIED');
  assert.equal(entry(invalid,'tala_finance_v2_test').objects,undefined);
  for(const extra of [{FIXTURE_WRONG_PORT:'1'},{FIXTURE_WRONG_ACTOR:'1'}]){
   const denied=run(extra);
   assert.equal(denied.status,'TARGET_DENIED');
   assert.deepEqual(denied.databases,[]);
  }
 }finally{rmSync(temp,{recursive:true,force:true});}
});
