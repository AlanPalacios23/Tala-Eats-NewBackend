/** Explicit operator-only Kali TEST upgrade. Never starts PM2 or accepts LIVE.
 * Missing databases may be created only from reviewed absence. Any ambiguous
 * creation or history fails closed. Restore evidence is reviewed by an operator,
 * not authenticated by this program.
 */
import {execFileSync,spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {lstat,realpath,readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {resolve,join} from 'node:path';
import {parseEnv} from 'node:util';
import {loadMigrationManifest,reviewMigrationHistory} from './telegram-kali-migration-history.mjs';
import {buildJournaledMigration} from './telegram-migration-journal.mjs';
import {inspectConnectableDatabases,inspectReviewedUpgrade,executeReviewedUpgrade} from './telegram-reviewed-upgrade.mjs';
import {verifyPrivateBackup} from './telegram-kali-backup-verify.mjs';
const deny=()=>{throw Error('KALI_REVIEWED_UPGRADE_DENIED');};
const hash=b=>createHash('sha256').update(b).digest('hex'),sha=/^[a-f0-9]{40}$/,digest=/^[a-f0-9]{64}$/;
const uid=process.getuid?.(),home=homedir(),base=join(home,'.config/tala-telegram'),reviewDir=join(base,'menu-digital-upgrade');
const git=(...args)=>execFileSync('git',args,{stdio:['ignore','pipe','pipe'],maxBuffer:8*1024*1024});
async function privatePath(p,dir=false){
 const s=await lstat(p);if(s.uid!==uid||s.isSymbolicLink()||(s.mode&0o777)!==(dir?0o700:0o600)||await realpath(p)!==p||!(dir?s.isDirectory():s.isFile())||(!dir&&(s.nlink!==1||s.size>4*1024*1024)))deny();
 return p;
}
let control,pool;
try{
 const [mode,approval,...extra]=process.argv.slice(2);
 if(!uid||Number(process.versions.node.split('.')[0])!==24||extra.length||!['--inspect','--apply'].includes(mode)||mode==='--apply'&&approval!=='I_APPROVE_REVIEWED_QUIESCED_KALI_TEST_UPGRADE_ONLY'||mode==='--inspect'&&approval!==undefined)deny();
 if(git('status','--porcelain','--untracked-files=no').toString().trim())deny();
 const source=git('rev-parse','HEAD').toString().trim();if(!sha.test(source))deny();
 await privatePath(base,true);await privatePath(reviewDir,true);
 const config=await readFile(await privatePath(join(base,'pilot.env'))),env=parseEnv(config.toString('utf8'));
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||['CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED','CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED','CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED'].some(k=>env[k]!=='false')||['DATABASE_URL','STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET'].some(k=>env[k]||process.env[k]))deny();
 const raw=await readFile(await privatePath(join(reviewDir,'history.json'))),manifest=loadMigrationManifest(source),plan=reviewMigrationHistory(manifest,JSON.parse(raw));
 if(plan.status!=='HISTORY_PLAN_REVIEWED')deny();
 const u=new URL(env.TELEGRAM_STATE_DB_URL??'');
 if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1'||u.port!=='15465'||u.pathname!=='/tala_integration_v2_test'||u.username!=='tala_telegram_lab'||!u.password||u.search||u.hash)deny();
 const pgEnv={PATH:'/usr/bin:/bin',HOME:home,LANG:'C.UTF-8',PGHOST:'127.0.0.1',PGPORT:'15465',PGUSER:'tala_telegram_lab',PGPASSWORD:decodeURIComponent(u.password),PGCONNECT_TIMEOUT:'5',PGOPTIONS:'-c statement_timeout=120000'};
 const targetDir=await realpath(join(home,'.local/share/tala-telegram-lab/data'));
 if(targetDir!==join(home,'.local/share/tala-telegram-lab/data')||!/^\/[A-Za-z0-9_./-]+$/.test(targetDir))deny();
 await privatePath(targetDir,true);
 const {Pool}=createRequire(resolve('modules/integration/package.json'))('pg');
 const controlUrl=new URL(u);controlUrl.pathname='/postgres';
 pool=new Pool({connectionString:controlUrl.href,max:1,connectionTimeoutMillis:3000,statement_timeout:5000});pool.on('error',()=>{});
 control=await pool.connect();let lost=false;control.on('error',()=>{lost=true;});control.on('end',()=>{lost=true;});
 const identity=(await control.query("SELECT current_database() AS db, current_user AS actor, inet_server_addr()=inet '127.0.0.1' AS local,inet_server_port() AS port,current_setting('server_version_num')::int AS version,current_setting('data_directory') AS directory, (SELECT system_identifier::text FROM pg_control_system()) AS cluster")).rows[0];
 if(identity.db!=='postgres'||identity.actor!=='tala_telegram_lab'||!identity.local||identity.port!==15465||identity.version<180000||identity.version>=190000||identity.directory!==targetDir||!/^\d{1,20}$/.test(identity.cluster??''))deny();
 const names=manifest.databases.map(g=>g.db);
 const run=(db,input)=>{
  if(!names.includes(db))deny();
  const guard="DO $guard$ BEGIN IF current_database()<>'"+db+"' OR current_user<>'tala_telegram_lab' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' OR inet_server_port()<>15465 OR current_setting('data_directory')<>'"+targetDir+"' OR (SELECT system_identifier::text FROM pg_control_system())<>'"+identity.cluster+"' THEN RAISE EXCEPTION 'KALI_TARGET_CHANGED'; END IF; END $guard$;\n";
  const result=spawnSync('/usr/lib/postgresql/18/bin/psql',['-X','-qAt','-v','ON_ERROR_STOP=1','--no-password','-d',db],{env:pgEnv,input:guard+input,encoding:'utf8',timeout:180000,maxBuffer:4*1024*1024});
  if(result.status!==0)deny();return result.stdout.trim();
 };
 const inspect=async()=>{
  if(lost)deny();
  const existing=inspectConnectableDatabases(names,(await control.query('SELECT datname,datallowconn FROM pg_database WHERE datname=ANY($1::text[])',[names])).rows);
  return manifest.databases.map(g=>{
   if(!existing.has(g.db))return {db:g.db,exists:false,rows:[]};
   const present=run(g.db,"SELECT to_regclass('tala_upgrade_audit.applied_migrations') IS NOT NULL;");
   return {db:g.db,exists:true,rows:present==='t'?JSON.parse(run(g.db,"SELECT coalesce(json_agg(json_build_object('path',path,'blob',blob,'sha256',sha256,'source',source)),'[]'::json) FROM tala_upgrade_audit.applied_migrations;")):[]};
  });
 };
 if(mode==='--inspect'){
  const inventory=await inspect(),resume=inspectReviewedUpgrade(manifest,plan,inventory);
  console.log(JSON.stringify({...resume,inventory:inventory.map(g=>({db:g.db,exists:g.exists,journalEntries:g.rows.length})),commercialReady:false},null,2));
 }else{
  // Explicitly reviewed maintenance evidence; never self-generate a PASS.
  const approved=JSON.parse(await readFile(await privatePath(join(reviewDir,'approval.json')),'utf8'));
  const reviewed=Date.parse(approved.reviewedAt),now=Date.now();
  if(approved.version!==1||approved.source!==source||approved.configSha256!==hash(config)||approved.historySha256!==hash(raw)||approved.restoreVerified!==true||approved.writersStopped!==true||approved.commercialReady!==false||!Number.isFinite(reviewed)||reviewed>now||now-reviewed>86400000||!sha.test(approved.backupSource??'')||!digest.test(approved.backupManifestSha256??'')||!digest.test(approved.restoreEvidenceSha256??'')||!/^predeploy-[A-Za-z0-9]+$/.test(approved.backupId??''))deny();
  const evidence=await readFile(await privatePath(join(reviewDir,'restore.json')));
  if(hash(evidence)!==approved.restoreEvidenceSha256)deny();
  const backup=await verifyPrivateBackup(join(home,'.local/share/tala-telegram-lab/backups',approved.backupId),{expectedSource:approved.backupSource,expectedManifestSha256:approved.backupManifestSha256});
  const requiredArchives=plan.databases.filter(g=>!g.createDatabase).map(g=>g.db).sort();
  if(JSON.stringify(backup.archiveDatabases)!==JSON.stringify(requiredArchives))deny();
  const lock=(await control.query("SELECT pg_try_advisory_lock(hashtextextended('tala-kali-reviewed-upgrade-v1',0)) AS ok")).rows[0]?.ok;if(lock!==true)deny();
  const assertQuiescent=async()=>{
   if(lost)deny();
   const result=await control.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND datname=ANY($1::text[]) AND backend_type='client backend'",[names]);
   if(result.rows[0]?.n!==0)deny();
  };
  await assertQuiescent();
  const result=await executeReviewedUpgrade(manifest,plan,{
   inspect,assertQuiescent,
   createDatabase:async db=>{if(!names.includes(db))deny();await control.query('CREATE DATABASE '+db);},
   apply:async(db,file)=>{const sql=git('show',source+':'+file.path).toString('utf8');run(db,buildJournaledMigration({db,file,source,sql}));}
  });
  console.log(JSON.stringify({...result,serverStartRequested:false,remoteRestoreEvidenceVerified:false},null,2));
 }
}catch{console.error('KALI_REVIEWED_UPGRADE_DENIED_OR_INTERRUPTED');process.exitCode=1;}
finally{if(control)control.release(true);await pool?.end().catch(()=>{});}
