/** Rehearse an upgrade from the old five-database installer profile to the
 * complete unified schema, on a disposable GitHub-hosted CI cluster only.
 * Does not inspect or touch Kali. Existing fixture hashes must survive.
 */
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {existsSync,mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {loadMigrationManifest,createHistoryTemplate,reviewMigrationHistory} from './telegram-kali-migration-history.mjs';
import {buildJournaledMigration} from './telegram-migration-journal.mjs';
import {reconcileJournalResume} from './telegram-migration-resume.mjs';
import {executeReviewedUpgrade} from './telegram-reviewed-upgrade.mjs';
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
const major=process.env.TALA_CI_PG_MAJOR??'16';assert.ok(['16','18'].includes(major));
const bin='/usr/lib/postgresql/'+major+'/bin/';
const pgEnv={PATH:'/usr/bin:/bin',LANG:'C.UTF-8',PGHOST:'127.0.0.1',PGPORT:'15451',PGUSER:'integration_ci',PGPASSWORD:'integration_ci_local_only',PGCONNECT_TIMEOUT:'5'};
function sql(db,statement,port='15451'){
 return execFileSync(bin+'psql',['-X','-qAt','-v','ON_ERROR_STOP=1','--no-password','-d',db,'-c',statement],{env:{...pgEnv,PGPORT:port},encoding:'utf8'}).trim();
}
const core='tala_core_v2_test';
assert.equal(sql(core,"SELECT current_database()||':'||host(inet_server_addr())||':'||current_user"),core+':127.0.0.1:integration_ci');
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
 const r=spawnSync(bin+'psql',['-X','-q','-v','ON_ERROR_STOP=1','--no-password','-d',db],{env:pgEnv,input:git('show',ref+':'+f.path),encoding:'utf8',maxBuffer:4*1024*1024});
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
const fingerprint=(port='15451')=>targets.map(([db,table])=>sql(db,"SELECT count(*)::text||':'||md5(coalesce(string_agg(to_jsonb(t)::text,',' ORDER BY to_jsonb(t)::text),'')) FROM "+table+' t',port));
const snapshots=fingerprint(),initialCount=applied.size;
assert.equal(sql(core,'SHOW server_version_num').slice(0,2),major);
assert.equal(snapshots[1].split(':')[0],'10');assert.equal(snapshots[2].split(':')[0],'100');
// Capture the old schema and its data before applying any forward migration.
// These archives are restored to separate names on the disposable restore
// cluster, alongside the upgraded archives; no existing DB is dropped.
process.umask(0o077);
const rollbackTemp=mkdtempSync(join(process.env.RUNNER_TEMP,'tala-preupgrade-rollback-'));
const domainTables=(db,port='15451')=>sql(db,"SELECT schemaname||'.'||tablename FROM pg_tables WHERE schemaname LIKE 'tala_%' ORDER BY 1",port).split('\n').filter(Boolean);
const tableDigest=(db,table,port='15451')=>{
 assert.match(table,/^tala_[a-z0-9_]+\.[a-z0-9_]+$/);
 return sql(db,"SELECT count(*)::text||':'||md5(coalesce(string_agg(to_jsonb(t)::text,',' ORDER BY to_jsonb(t)::text),'')) FROM "+table+' t',port);
};
const rollbackArchives=[];
for(const db of oldDbs){
 const tables=domainTables(db);
 const archive=join(rollbackTemp,db+'.dump');
 execFileSync(bin+'pg_dump',['--format=custom','--no-password','--file',archive,'--dbname',db],{env:pgEnv,stdio:'pipe'});
 rollbackArchives.push({db,archive,sha256:createHash('sha256').update(readFileSync(archive)).digest('hex'),tables:tables.map(table=>[table,tableDigest(db,table)])});
}
// Review the exact observed CI migration history using the same offline
// planner as Kali. This proof is synthetic and not reusable for Kali.
const reviewedManifest=loadMigrationManifest(sha),reviewedHistory=createHistoryTemplate(reviewedManifest);
for(const group of reviewedHistory.databases){
 group.state=created.has(group.db)?'REVIEWED_EXISTING':'REVIEWED_ABSENT';
 group.applied=reviewedManifest.databases.find(g=>g.db===group.db).files.filter(f=>applied.has(f.path));
 group.evidenceSha256=createHash('sha256').update(JSON.stringify({ciOnly:true,db:group.db,applied:group.applied})).digest('hex');
}
const upgrade=reviewMigrationHistory(reviewedManifest,reviewedHistory);
assert.equal(upgrade.status,'HISTORY_PLAN_REVIEWED');assert.equal(upgrade.executionAuthorized,false);
assert.equal(upgrade.databases.flatMap(g=>g.pending).length,newFiles.size-applied.size);
// Forward-only missing steps, without reapplying historical DDL or seed.
function journalRun(db,f,injectRollback=false){
 const input=buildJournaledMigration({db,file:f,source:sha,sql:git('show',sha+':'+f.path).toString('utf8'),injectRollback});
 return spawnSync(bin+'psql',['-X','-q','-v','ON_ERROR_STOP=1','--no-password','-d',db],{env:pgEnv,input,encoding:'utf8',maxBuffer:4*1024*1024});
}
function readJournals(){
 return reviewedManifest.databases.map(g=>{
  if(!created.has(g.db)||sql(g.db,"SELECT to_regclass('tala_upgrade_audit.applied_migrations') IS NULL")==='t')return {db:g.db,exists:created.has(g.db),rows:[]};
  return {db:g.db,exists:true,rows:JSON.parse(sql(g.db,"SELECT coalesce(json_agg(json_build_object('path',path,'blob',blob,'sha256',sha256,'source',source)),'[]'::json) FROM tala_upgrade_audit.applied_migrations"))};
 });
}
assert.equal(reconcileJournalResume(reviewedManifest,upgrade,readJournals()).remaining,newFiles.size-applied.size);
let testedInterruption=false,executed=0;
const operations={
 inspect:async()=>readJournals(),
 assertQuiescent:async()=>assert.equal(sql(core,"SELECT count(*) FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND datname LIKE 'tala_%_v2_test' AND backend_type='client backend'"),'0'),
 createDatabase:async db=>create(db),
 apply:async(db,f)=>{
  assert.ok(!applied.has(f.path));
  if(!testedInterruption){
   const failed=journalRun(db,f,true);assert.notEqual(failed.status,0);assert.match(failed.stderr??'',/division by zero/);
   assert.equal(sql(db,"SELECT to_regclass('tala_upgrade_audit.applied_migrations') IS NULL"),'t');
   testedInterruption=true;
  }
  const result=journalRun(db,f);
  if(result.status!==0){console.error('JOURNALED_MIGRATION_FAILED '+f.path);console.error(result.stderr?.slice(-2500));throw Error('JOURNALED_MIGRATION_FAILED');}
  applied.add(f.path);executed++;
  const replay=journalRun(db,f);assert.equal(replay.status,0,replay.stderr);assert.match(replay.stdout??'',/MIGRATION_JOURNAL_REPLAY/);
  assert.equal(sql(db,"SELECT count(*) FROM tala_upgrade_audit.applied_migrations WHERE path='"+f.path+"' AND sha256='"+f.sha256+"'"),'1');
  console.log('UPGRADE_MIGRATION_PASS '+f.path);
 }
};
const first=await executeReviewedUpgrade(reviewedManifest,upgrade,operations);
assert.equal(first.applied,newFiles.size-initialCount);assert.equal(first.created,5);
const replayUpgrade=await executeReviewedUpgrade(reviewedManifest,upgrade,operations);
assert.equal(replayUpgrade.applied,0);assert.equal(replayUpgrade.created,0);assert.equal(executed,newFiles.size-initialCount);
console.log('KALI_SHARED_UPGRADE_EXECUTOR_REPLAY_PASS');
assert.ok(testedInterruption);
assert.equal(reconcileJournalResume(reviewedManifest,upgrade,readJournals()).remaining,0);
console.log('KALI_MIGRATION_JOURNAL_RESUME_PASS');
console.log('KALI_MIGRATION_JOURNAL_ROLLBACK_REPLAY_PASS');
for(const group of reviewedHistory.databases){
 group.state='REVIEWED_EXISTING';
 group.applied=reviewedManifest.databases.find(g=>g.db===group.db).files.filter(f=>applied.has(f.path));
 group.evidenceSha256=createHash('sha256').update(JSON.stringify({ciOnly:true,db:group.db,applied:group.applied})).digest('hex');
}
const repeatPlan=reviewMigrationHistory(reviewedManifest,reviewedHistory);
assert.equal(repeatPlan.status,'HISTORY_PLAN_REVIEWED');
assert.equal(repeatPlan.databases.flatMap(g=>g.pending).length,0);
console.log('KALI_MIGRATION_HISTORY_CI_PASS');
assert.equal(applied.size,newFiles.size);assert.equal(created.size,10);assert.deepEqual(fingerprint(),snapshots);
for(const [db,table] of [[core,'tala_whatsapp_v2.food_modifier_schemas'],['tala_payments_v2_test','tala_payments_v2.hosted_test_terminal_evidence'],['tala_finance_v2_test','tala_finance_v2.held_reversals'],['tala_locations_v2_test','tala_locations_v2.saved_places'],['tala_integration_v2_test','tala_integration_v2.telegram_custom_checkout_reviews'],['tala_integration_v2_test','tala_integration_v2.crece_coupon_lab_consumptions'],['tala_integration_v2_test','tala_integration_v2.crece_sponsored_directory_events']]){
 assert.equal(sql(db,"SELECT to_regclass('"+table+"') IS NOT NULL"),'t',table);
}
const replay=spawnSync(runner,['--no-experimental-strip-types',seed],{env:seedEnv,encoding:'utf8'});
assert.notEqual(replay.status,0);assert.match(replay.stderr??'',/TELEGRAM_SEED_NOT_EMPTY/);assert.deepEqual(fingerprint(),snapshots);
// Backup/restore against an independent disposable cluster, never the source.
const restorePort='15452',restoreEnv={...pgEnv,PGPORT:restorePort};
assert.equal(sql(core,"SELECT current_database()||':'||host(inet_server_addr())||':'||current_user",restorePort),core+':127.0.0.1:integration_ci');
assert.equal(sql(core,'SHOW server_version_num',restorePort).slice(0,2),major);
assert.equal(sql(core,'SELECT inet_server_port()',restorePort),restorePort);
assert.equal(sql(core,'SELECT inet_server_port()'),'15451');
assert.notEqual(sql(core,'SHOW data_directory',restorePort),sql(core,'SHOW data_directory'));
assert.equal(sql(core,"SELECT count(*) FROM pg_namespace WHERE nspname LIKE 'tala_%'",restorePort),'0');
assert.equal(sql(core,"SELECT count(*) FROM pg_database WHERE datname LIKE 'tala_%_v2_test'",restorePort),'1');
// A database archive does not contain cluster-wide roles. Restore the known
// restricted NOLOGIN role before ACLs, and reject unexpected role attributes.
const runtimeRole='tala_users_v2_runtime';
const roleAttributes="SELECT rolname||':'||rolsuper||':'||rolinherit||':'||rolcreaterole||':'||rolcreatedb||':'||rolcanlogin||':'||rolreplication||':'||rolbypassrls FROM pg_roles WHERE rolname='tala_users_v2_runtime'";
const sourceRole=sql(core,roleAttributes);
assert.equal(sourceRole,runtimeRole+':false:true:false:false:false:false:false');
assert.equal(sql(core,roleAttributes,restorePort),'');
sql(core,'CREATE ROLE tala_users_v2_runtime NOLOGIN',restorePort);
assert.equal(sql(core,roleAttributes,restorePort),sourceRole);
process.umask(0o077);
const temp=mkdtempSync(join(process.env.RUNNER_TEMP,'tala-restore-rehearsal-'));
let restored=0;
try{
 for(const db of names){
  const archive=join(temp,db+'.dump');
  execFileSync(bin+'pg_dump',['--format=custom','--no-password','--file',archive,'--dbname',db],{env:pgEnv,stdio:'pipe'});
  const hash=createHash('sha256').update(readFileSync(archive)).digest('hex');
  assert.match(hash,/^[a-f0-9]{64}$/);
  execFileSync(bin+'pg_restore',['--list',archive],{env:restoreEnv,stdio:'pipe'});
  if(db!==core)sql(core,'CREATE DATABASE '+db,restorePort);
  execFileSync(bin+'pg_restore',['--exit-on-error','--single-transaction','--no-password','--dbname',db,archive],{env:restoreEnv,stdio:'pipe'});
  assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'),hash);
  // Compare every domain table's cardinality and data digest, not just archive index.
  const list=(port)=>sql(db,"SELECT schemaname||'.'||tablename FROM pg_tables WHERE schemaname LIKE 'tala_%' ORDER BY 1",port).split('\n').filter(Boolean);
  const tables=list('15451');assert.deepEqual(list(restorePort),tables);
  for(const table of tables){assert.match(table,/^tala_[a-z0-9_]+\.[a-z0-9_]+$/);
   const query="SELECT count(*)::text||':'||md5(coalesce(string_agg(to_jsonb(t)::text,',' ORDER BY to_jsonb(t)::text),'')) FROM "+table+' t';
   assert.equal(sql(db,query,restorePort),sql(db,query),'Restore mismatch '+table);
  }
  restored++;console.log('UPGRADE_RESTORE_PASS '+db+' TABLES='+tables.length);
 }
 assert.deepEqual(fingerprint(restorePort),snapshots);assert.deepEqual(fingerprint(),snapshots);
}finally{rmSync(temp,{recursive:true,force:true});}
assert.equal(restored,10);
// Restore the exact pre-migration backup without undoing the successful
// forward rehearsal or mutating the original cluster.
let rollbackRestored=0;
try{
 for(const {db,archive,sha256,tables} of rollbackArchives){
  assert.ok(oldDbs.has(db));const target='rollback_'+db;
  assert.equal(sql(core,"SELECT count(*) FROM pg_database WHERE datname='"+target+"'",restorePort),'0');
  assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'),sha256);
  execFileSync(bin+'pg_restore',['--list',archive],{env:restoreEnv,stdio:'pipe'});
  sql(core,'CREATE DATABASE '+target,restorePort);
  execFileSync(bin+'pg_restore',['--exit-on-error','--single-transaction','--no-password','--dbname',target,archive],{env:restoreEnv,stdio:'pipe'});
  assert.deepEqual(domainTables(target,restorePort),tables.map(([table])=>table));
  for(const [table,digest] of tables)assert.equal(tableDigest(target,table,restorePort),digest,'Pre-upgrade rollback mismatch '+table);
  rollbackRestored++;console.log('UPGRADE_PREVIOUS_SCHEMA_RESTORE_PASS '+db+' TABLES='+tables.length);
 }
 assert.deepEqual(fingerprint(),snapshots);
 assert.deepEqual(fingerprint(restorePort),snapshots);
}finally{rmSync(rollbackTemp,{recursive:true,force:true});}
assert.equal(rollbackRestored,5);
const users='tala_users_v2_test';
const roleAcl="SELECT has_schema_privilege('tala_users_v2_runtime','tala_users_v2','USAGE')::text||':'||has_table_privilege('tala_users_v2_runtime','tala_users_v2.account_roles','SELECT')::text||':'||has_table_privilege('tala_users_v2_runtime','tala_users_v2.account_roles','INSERT')::text||':'||has_table_privilege('tala_users_v2_runtime','tala_users_v2.account_roles','UPDATE')::text||':'||has_table_privilege('tala_users_v2_runtime','tala_users_v2.account_roles','DELETE')::text";
assert.equal(sql(users,roleAcl),'true:true:false:false:false');
assert.equal(sql(users,roleAcl,restorePort),sql(users,roleAcl));
console.log('UPGRADE_RESTORE_ROLE_ACL_PASS');
console.log(JSON.stringify({status:'UPGRADE_REHEARSAL_PASS',baseline,source:sha,initialMigrations:initialCount,addedMigrations:applied.size-initialCount,totalMigrations:applied.size,databases:created.size,preservedFixtureTables:targets.length,restaurants:10,products:100,reseedDenied:true,restoredDatabases:restored,restoreVerified:true,rollbackRestoredDatabases:rollbackRestored,preUpgradeRestoreVerified:true,leastPrivilegeAclVerified:true,postgresVersion:sql(core,'SHOW server_version'),commercialReady:false}));
