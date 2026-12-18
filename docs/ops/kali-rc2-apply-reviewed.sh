#!/usr/bin/env bash
# Applies reviewed RC2 delta to the existing private TEST cluster only.
set -Eeuo pipefail
umask 077
OLD=1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da
REF=f71a96abec7f6f78647c0dff4ab9cef8052c5a9e
[[ "${1:-}" == I_APPROVE_REVIEWED_QUIESCED_KALI_TEST_UPGRADE_ONLY ]]
[[ "$(id -u)" != 0 ]]
[[ "$(git -C "$HOME/tala-telegram-pilot" rev-parse HEAD)" == "$OLD" ]]
[[ -z "$(git -C "$HOME/tala-telegram-pilot" status --porcelain --untracked-files=no)" ]]
REVIEW=""
for DIR in "$HOME"/tala-rc2-review.*; do
  if [[ -d "$DIR" ]] && [[ "$(git -C "$DIR" rev-parse HEAD 2>/dev/null)" == "$REF" ]]; then REVIEW="$DIR"; break; fi
done
[[ -n "$REVIEW" ]]; cd "$REVIEW"
env -i HOME="$HOME" PATH="$PATH" node --input-type=module - "$OLD" "$REF" <<'NODE'
import { loadMigrationManifest,createHistoryTemplate,reviewMigrationHistory } from './scripts/telegram-kali-migration-history.mjs';
import { verifyPrivateBackup } from './scripts/telegram-kali-backup-verify.mjs';
import {readFileSync,writeFileSync,lstatSync,realpathSync,mkdirSync,renameSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {homedir} from 'node:os';
import {parseEnv} from 'node:util';
import {execFileSync} from 'node:child_process';
const [old,ref]=process.argv.slice(2),home=homedir(),uid=process.getuid();
const hash=x=>createHash('sha256').update(x).digest('hex');
const ok=(v,m)=>{if(!v)throw Error(m)};
const dir=join(home,'.config/tala-telegram'),cfg=join(dir,'pilot.env'),review=join(dir,'menu-digital-upgrade');
const backup=join(home,'.local/share/tala-telegram-lab/backups/predeploy-db3QOj');
const report=join(home,'tala-rc2-rehearsal.3fCZ1Y');
const manifestHash='f52a16cd54bda1ca705f21692bb881626a7f6988dc83f7405806cdf258d34ca8';
const changes={core:'5c8504fe3ab47a4cf8960e587fbe77e76e0d3b7364486d5951864469025454ec',restaurants:'19e73a703a954af940631ed09dadfaa6b5aac9c4c11eb93a73b2d627d6e136dc',users:'6d9e0181629fe654b1805745780a9ba38cfd82e1534705abaea07b4756974274',notifications:'24b539a17aed46bfe2ae7c85e0ef1792107ec6e1e615ac045e02b1ec2a290dc6'};
function privatePath(p,mode,isDir=false){const st=lstatSync(p);ok(st.uid===uid&&!st.isSymbolicLink()&&(st.mode&0o777)===mode&&realpathSync(p)===p&&(isDir?st.isDirectory():st.isFile()),'PRIVATE_PATH_REQUIRED')}
privatePath(dir,0o700,true);privatePath(cfg,0o600);privatePath(report,0o700,true);
ok(!existsSync(join(report,'data')),'REHEARSAL_NOT_COMPLETED');
const b=await verifyPrivateBackup(backup,{expectedSource:ref,expectedManifestSha256:manifestHash});
ok(b.archivesVerified===10,'BACKUP_COUNT');
const original=readFileSync(cfg),env=parseEnv(original.toString());
ok(hash(original)===hash(readFileSync(join(backup,'pilot.env'))),'CONFIG_CHANGED_SINCE_BACKUP');
for(const k of ['DATABASE_URL','STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET'])ok(!env[k],'FORBIDDEN_CONFIG');
const safety={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false'};
for(const [k,v] of Object.entries(safety))ok(!env[k]||env[k]===v,'UNSAFE_CONFIG');
const base=new URL(env.TELEGRAM_STATE_DB_URL);
ok(base.protocol==='postgresql:'&&base.hostname==='127.0.0.1'&&base.port==='15465'&&base.pathname==='/tala_integration_v2_test'&&base.username==='tala_telegram_lab'&&base.password&&!base.search&&!base.hash,'TARGET');
const previous=loadMigrationManifest(old),candidate=loadMigrationManifest(ref),history=createHistoryTemplate(candidate);
const prior=new Map(previous.databases.flatMap(g=>g.files.map(f=>[f.path,f.sha256])));
const next=new Map(candidate.databases.flatMap(g=>g.files.map(f=>[f.path,f.sha256])));
ok(prior.size===102&&next.size===133&&[...prior].every(([p,h])=>next.get(p)===h),'MIGRATION_SET');
const pending=candidate.databases.flatMap(g=>g.files.filter(f=>!prior.has(f.path)).map(f=>g.db+'\t'+f.path)).join('\n')+'\n';
ok(readFileSync(join(report,'pending.tsv'),'utf8')===pending,'REHEARSAL_PLAN_MISMATCH');
const require=createRequire(resolve('modules/integration/package.json'));
const {Pool}=require('pg');
const pool=new Pool({connectionString:base.href,max:1,connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on'});
const dbs=candidate.databases.map(g=>g.db);
async function quiescent(){let r=(await pool.query("SELECT count(*)::int n FROM pg_stat_activity WHERE datname=ANY($1::text[]) AND pid<>pg_backend_pid() AND backend_type='client backend'",[dbs])).rows[0];ok(r.n===0,'PILOT_WRITERS_ACTIVE')}
const pgEnv={PATH:'/usr/bin:/bin',HOME:home,LANG:'C.UTF-8',PGHOST:'127.0.0.1',PGPORT:'15465',PGUSER:'tala_telegram_lab',PGPASSWORD:decodeURIComponent(base.password),PGCONNECT_TIMEOUT:'5',PGOPTIONS:'-c default_transaction_read_only=on'};
const normalize=s=>s.split('\n').filter(l=>!/^\\(?:un)?restrict /.test(l)&&!l.startsWith('--')&&l.trim()).join('\n')+'\n';
try{
 const d=(await pool.query("SELECT inet_server_addr()=inet '127.0.0.1' local,inet_server_port() port,current_user actor,current_setting('data_directory') dir,current_setting('transaction_read_only') ro,current_setting('server_version_num')::int version")).rows[0];
 ok(d.local&&d.port===15465&&d.actor==='tala_telegram_lab'&&d.dir===join(home,'.local/share/tala-telegram-lab/data')&&d.ro==='on'&&d.version>=180000&&d.version<190000,'TARGET_IDENTITY');
 await quiescent();
 for(const g of history.databases){
  const domain=g.db.replace(/^tala_|_v2_test$/g,'');
  const diff=readFileSync(join(report,g.db+'.diff'),'utf8');
  const lines=diff.split('\n').filter(x=>/^[+-]/.test(x)&&!/^\+\+\+|^---/.test(x));
  ok(changes[domain]?hash(lines.join('\n')+'\n')===changes[domain]:diff==='','SCHEMA_DIFF_NOT_REVIEWED:'+g.db);
  const actual=readFileSync(join(report,g.db+'.actual.sql'),'utf8');
  const present=normalize(execFileSync('/usr/lib/postgresql/18/bin/pg_dump',['--schema-only','--no-owner','--no-privileges','--dbname',g.db],{env:pgEnv,encoding:'utf8',maxBuffer:16*1024*1024}));
  const expected=readFileSync(join(report,g.db+'.expected.sql'),'utf8');
  // pg_restore may flatten associative AND trees; the exact, reviewed diff above
  // proves that both snapshots are accepted representations of the same schema.
  if(present!==normalize(actual)&&present!==normalize(expected)){
   writeFileSync(join(report,g.db+'.live-review.sql'),present,{mode:0o600});
   throw Error('LIVE_SCHEMA_CHANGED:'+g.db);
  }
  const evidence={db:g.db,baseline:old,sourceSchemaSha256:hash(actual),referenceSchemaSha256:hash(readFileSync(join(report,g.db+'.expected.sql'))),reviewedDiffSha256:hash(diff),basis:'historical deployed checkout and operator-reported 102 migration baseline; reproduced schema with only reviewed associative AND formatting differences; not an original historical journal',backupManifestSha256:manifestHash};
  g.state='REVIEWED_EXISTING';g.applied=previous.databases.find(x=>x.db===g.db).files;g.evidenceSha256=hash(JSON.stringify(evidence));
  console.log('REVIEWED_BASELINE='+g.db);
 }
 await quiescent();
}finally{await pool.end()}
const plan=reviewMigrationHistory(candidate,history);
ok(plan.status==='HISTORY_PLAN_REVIEWED'&&plan.databases.reduce((n,g)=>n+g.pending.length,0)===31,'PLAN');
if(!existsSync(review))mkdirSync(review,{mode:0o700});privatePath(review,0o700,true);
for(const name of ['history.json','restore.json','approval.json'])ok(!existsSync(join(review,name)),'REVIEW_FILE_EXISTS:'+name);
const restored={backupId:'predeploy-db3QOj',backupManifestSha256:manifestHash,archiveIntegrityVerified:true,restoreResult:'operator reported RESTORE_DATABASES_PASS=10/10 and RESTAURACION_AISLADA=PASS; all ten archives restored again in the rehearsal',rehearsalResult:'operator reported REHEARSAL_MIGRATIONS_PASS=31, PERSISTENT_PILOT_WRITES=0, REHEARSAL_EXIT=0',schemaDiffReview:'15 CHECK expressions differ only by associative AND parentheses; verified hashes and live schema against restored archive',reviewedAt:new Date().toISOString(),commercialReady:false};
const historyBytes=JSON.stringify(history,null,2)+'\n',restoreBytes=JSON.stringify(restored,null,2)+'\n';
const missing=Object.entries(safety).filter(([k])=>!env[k]);
const configBytes=Buffer.concat([original,Buffer.from('\n'+missing.map(([k,v])=>k+'='+v).join('\n')+'\n')]);
const parsed=parseEnv(configBytes.toString());ok(Object.entries(safety).every(([k,v])=>parsed[k]===v),'SAFETY_CONFIG');
const temp=join(dir,'.pilot.rc2-'+process.pid);writeFileSync(temp,configBytes,{mode:0o600,flag:'wx'});renameSync(temp,cfg);
writeFileSync(join(review,'history.json'),historyBytes,{mode:0o600,flag:'wx'});
writeFileSync(join(review,'restore.json'),restoreBytes,{mode:0o600,flag:'wx'});
const approval={version:1,source:ref,configSha256:hash(configBytes),historySha256:hash(historyBytes),restoreVerified:true,writersStopped:true,commercialReady:false,reviewedAt:new Date().toISOString(),backupSource:ref,backupManifestSha256:manifestHash,restoreEvidenceSha256:hash(restoreBytes),backupId:'predeploy-db3QOj'};
writeFileSync(join(review,'approval.json'),JSON.stringify(approval,null,2)+'\n',{mode:0o600,flag:'wx'});
console.log('REVIEWED_PENDING_MIGRATIONS=31');
NODE
env -i HOME="$HOME" PATH="$PATH" node scripts/telegram-kali-reviewed-upgrade.mjs --inspect
env -i HOME="$HOME" PATH="$PATH" node scripts/telegram-kali-reviewed-upgrade.mjs --apply I_APPROVE_REVIEWED_QUIESCED_KALI_TEST_UPGRADE_ONLY
echo RC2_DATABASE_UPGRADE_COMPLETED
echo COMMERCIAL_READY=false
