import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const manifest=JSON.parse(readFileSync(new URL('../release/core-v2-unified-integration.json',import.meta.url),'utf8'));
const files=readdirSync(new URL('../modules/integration/migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort();
test('unified LAB has one ordered migration series and preserves Telegram migrations',()=>{
 const ids=files.map(x=>Number(x.split('_')[0]));
 assert.deepEqual(ids,Array.from({length:35},(_,i)=>i+1));
 assert.equal(files.filter(x=>x.includes('_telegram_')).length,7);
 assert.ok(files.includes('032_telegram_custom_checkout_reviews_lab.sql'));
 assert.ok(files.includes('033_crece_coupon_application_lab.sql'));
 assert.ok(files.includes('034_crece_coupon_consumption_lab.sql'));
 assert.ok(files.includes('035_crece_sponsored_directory_lab.sql'));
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
 assert.equal(group('tala_integration_v2_test').length,35);
 assert.equal(group('tala_finance_v2_test').length,9);
 assert.equal(group('tala_locations_v2_test').length,2);
 assert.ok(group('tala_core_v2_test').some(x=>x.path.endsWith('007_food_modifiers_flows_lab.sql')));
 assert.ok(group('tala_payments_v2_test').some(x=>x.path.endsWith('005_hosted_terminal_evidence.sql')));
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
