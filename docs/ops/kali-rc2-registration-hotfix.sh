#!/usr/bin/env bash
# RC2 registration-only update. No schema changes, dependency installs or LIVE.
set -Eeuo pipefail
umask 077
[[ "${1:-}" == I_APPROVE_PRIVATE_TESTER_OWN_CONTACT_HMAC_ONLY ]] || { echo 'PRIVATE_CONTACT_APPROVAL_REQUIRED'; exit 1; }
cd "$HOME/tala-telegram-pilot"
BASE=f71a96abec7f6f78647c0dff4ab9cef8052c5a9e
REF=108badab955ca448262e1b7e419fd71ee9643cbf
export PM2_HOME="$HOME/.pm2-tala-telegram"
DIR="$HOME/.config/tala-telegram"
CFG="$DIR/pilot.env"
GO="$DIR/menu-digital-go"
startReviewedBot(){
  # The runtime independently checks the SHA/config/evidence before any I/O.
  # Start the same bounded PM2 ecosystem directly: the previous Kali run of
  # the umbrella --check had a plain-Node child-loader mismatch. CI verifies
  # the complete suite; the equivalent real TSX negative control is below.
  env -i HOME="$HOME" PATH="$PATH" node --env-file="$CFG" scripts/telegram-menu-digital-start-gate.mjs || return 1
  env -i HOME="$HOME" PATH="$PATH" PM2_HOME="$PM2_HOME" pm2 start deploy/telegram-pilot.ecosystem.config.cjs --only tala-eats-telegram
}
test "$(id -u)" != 0
test "$(node -p 'process.versions.node.split(".")[0]')" = 24
test "$(git rev-parse HEAD)" = "$BASE"
test -z "$(git status --porcelain --untracked-files=no)"
test -x modules/integration/node_modules/.bin/tsx
git fetch origin fix/rc2-private-tester-registration
test "$(git rev-parse FETCH_HEAD)" = "$REF"
git merge-base --is-ancestor "$BASE" "$REF"
# Exact reviewed diff: refuse unexpected files, dependency locks or SQL.
diff -u <(printf '%s\n'   docs/ops/rc2-private-tester-registration-hotfix.md   docs/security/rc1-generic-finding-review.json   modules/integration/adapters/telegram-contact-registration-lab.mjs   modules/integration/adapters/telegram-native-identity-runtime.mjs   scripts/telegram-bot-runtime.mjs   scripts/telegram-menu-digital-config.mjs   src/modules/telegram/customer-phone-proof.mjs   tests/telegram-customer-phone-proof.test.mjs | sort)   <(git diff --name-only "$BASE" "$REF" | sort)
# Confirm live CI metadata for this exact commit BEFORE stopping anything.
node --input-type=module - "$REF" <<'NODE'
const sha=process.argv[2],repo='AlanPalacios23/Tala-Eats-NewBackend';
const ids=[50356317043,50356316973,50356316945,50356316981,50356316964,50356316951];
try {
 const runs=await Promise.all(ids.map(async id=>{
  const r=await fetch('https://api.github.com/repos/'+repo+'/actions/runs/'+id,{headers:{Accept:'application/vnd.github+json','User-Agent':'tala-private-hotfix'},signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error('CI_LOOKUP_FAILED');
  return r.json();
 }));
 const pass=runs.filter(r=>r.head_sha===sha&&r.status==='completed'&&r.conclusion==='success').length;
 console.log('HOTFIX_CI_PASS='+pass+'/6');
 if(pass!==6)throw Error('CI_NOT_READY');
}catch(e){console.error('HOTFIX_BLOCKED_CI_NOT_VERIFIED');process.exitCode=1;}
NODE
# Verify the original source/config/evidence while it is still active.
env -i HOME="$HOME" PATH="$PATH" node --env-file="$CFG" scripts/telegram-menu-digital-start-gate.mjs
/usr/lib/postgresql/18/bin/pg_isready -h 127.0.0.1 -p 15465
# Backup only private runtime config/evidence; original DB backups remain untouched.
SNAP=$(mktemp -d "$DIR/hotfix-before.XXXXXX")
cp -a "$CFG" "$GO" "$SNAP/"
# Check current target and installed audit journal, read-only; no DDL.
env -i HOME="$HOME" PATH="$PATH" PM2_HOME="$PM2_HOME" node --env-file="$CFG" --input-type=module - "$BASE" "$SNAP" <<'NODE'
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const [base,snap]=process.argv.slice(2);
const {Pool}=createRequire(resolve('modules/integration/package.json'))('pg');
const names=['analytics','core','finance','integration','locations','notifications','payments','restaurants','security','users'];
const inventory=[];
let count=0;
try {
 const u=new URL(process.env.TELEGRAM_STATE_DB_URL);
 if(u.hostname!=='127.0.0.1'||u.port!=='15465'||u.username!=='tala_telegram_lab'||u.pathname!=='/tala_integration_v2_test')throw Error('TARGET');
 for(const n of names){
  const db='tala_'+n+'_v2_test';u.pathname='/'+db;
  const p=new Pool({connectionString:u.href,max:1,connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on'});
  try{
   const d=(await p.query("SELECT current_database() db, inet_server_addr()=inet '127.0.0.1' local, inet_server_port() port, current_setting('transaction_read_only') ro, current_setting('data_directory') dir, current_setting('server_version_num')::int version")).rows[0];
   if(d.db!==db||!d.local||d.port!==15465||d.ro!=='on'||d.dir!==join(process.env.HOME,'.local/share/tala-telegram-lab/data')||d.version<180000||d.version>=190000)throw Error('TARGET');
   const present=(await p.query("SELECT to_regclass('tala_upgrade_audit.applied_migrations') IS NOT NULL AS present")).rows[0].present;
   const rows=present?(await p.query('SELECT source FROM tala_upgrade_audit.applied_migrations')).rows:[];
   if(rows.some(r=>r.source!==base))throw Error('JOURNAL_SOURCE');
   count+=rows.length;inventory.push({db,local:true,readOnly:true,version:d.version,journalEntries:rows.length});
  }finally{await p.end();}
 }
 if(count!==31)throw Error('JOURNAL_COUNT');
 const apps=JSON.parse(execFileSync('pm2',['jlist'],{encoding:'utf8',maxBuffer:8*1024*1024}));
 const bot=apps.filter(x=>x.name==='tala-eats-telegram'),admin=apps.filter(x=>x.name==='tala-eats-admin-lab');
 if(bot.length!==1||bot[0].pm2_env.status!=='online'||admin.length!==1||admin[0].pm2_env.status!=='online')throw Error('PM2_SCOPE');
 const listeners=execFileSync('ss',['-H','-ltn'],{encoding:'utf8'}).split('\n').filter(Boolean).map(l=>l.trim().split(/\s+/)[3]);
 if(!listeners.includes('127.0.0.1:15465')||listeners.filter(x=>x.endsWith(':15465')).some(x=>x!=='127.0.0.1:15465'))throw Error('DB_LISTENER');
 writeFileSync(join(snap,'current.json'),JSON.stringify({inventory,journalEntries:count,botInstances:1,adminInstances:1,dbListener:'127.0.0.1:15465'}),{mode:0o600,flag:'wx'});
 console.log('EXISTING_DATABASES=10/10; MIGRATIONS_UNCHANGED=31');
}catch{console.error('HOTFIX_LOCAL_REVIEW_FAILED');process.exitCode=1;}
NODE
# Prepare config without changing the current active file or credentials.
node --input-type=module - "$CFG" "$SNAP" <<'NODE'
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
const [cfg,snap]=process.argv.slice(2),raw=readFileSync(cfg,'utf8'),old=parseEnv(raw);
const key='TALA_TELEGRAM_PRIVATE_REAL_CONTACT_APPROVAL';
if(Object.hasOwn(old,key))throw Error('CONTACT_APPROVAL_ALREADY_PRESENT');
const next=raw+'\n'+key+'=I_APPROVE_PRIVATE_TESTER_OWN_CONTACT_HMAC_ONLY\n';
const p=parseEnv(next);if(Object.keys(p).length!==Object.keys(old).length+1||Object.entries(old).some(([k,v])=>p[k]!==v))throw Error('UNEXPECTED_CONFIG_CHANGE');
writeFileSync(join(snap,'next.env'),next,{mode:0o600,flag:'wx'});
NODE
# From here only the bot is stopped. Admin source and process definition are unchanged.
rollback(){
 local rc=$?
 if [[ "$rc" != 0 ]]; then
  echo 'HOTFIX_FAILED; RESTORING_PREVIOUS_CODE_CONFIG'
  pm2 delete tala-eats-telegram >/dev/null 2>&1 || true
  git checkout --detach "$BASE" || true
  cp -a "$SNAP/pilot.env" "$CFG"
  if [[ -d "$GO" ]]; then mv "$GO" "$SNAP/failed-review-$(date +%s)"; fi
  cp -a "$SNAP/menu-digital-go" "$GO"
  startReviewedBot || echo 'ROLLBACK_START_REQUIRES_REVIEW'
 fi
}
trap rollback EXIT
pm2 delete tala-eats-telegram
git checkout --detach "$REF"
# Rebind exact previous historical evidence with provenance; update current checks.
# This is a new manual private approval only, not remote/commercial acceptance.
node --input-type=module - "$BASE" "$REF" "$DIR" "$SNAP" <<'NODE'
import {readFileSync,writeFileSync,mkdirSync,renameSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {inspectMenuDigitalConfig} from './scripts/telegram-menu-digital-config.mjs';
const [base,ref,dir,snap]=process.argv.slice(2),oldGo=join(snap,'menu-digital-go'),go=join(dir,'menu-digital-go'),next=readFileSync(join(snap,'next.env'));
const cfg=inspectMenuDigitalConfig(parseEnv(next.toString()));
if(!cfg.ready||cfg.commercialReady!==false||cfg.profile!=='food-menu-private-test')throw Error('HOTFIX_CONFIG_NOT_READY');
const hash=b=>createHash('sha256').update(b).digest('hex');
const prior=JSON.parse(readFileSync(join(oldGo,'review.json'),'utf8')),current=JSON.parse(readFileSync(join(snap,'current.json'),'utf8'));
if(prior.source!==base||prior.commercialReady!==false||prior.evidence.length!==8)throw Error('OLD_REVIEW');
const temp=join(snap,'next-review');mkdirSync(temp,{mode:0o700});
const evidence=prior.evidence.map(e=>{
 const bytes=readFileSync(join(oldGo,e.name+'.json'));
 if(hash(bytes)!==e.sha256)throw Error('OLD_EVIDENCE_CHANGED');
 const historical=JSON.parse(bytes.toString());
 const body={source:ref,commercialReady:false,priorSource:base,priorEvidenceSha256:e.sha256,priorEvidence:historical,scope:'registration-only update; historical evidence carried, not re-executed'};
 if(e.name==='ci')Object.assign(body,{conclusion:'success',verifiedFromGitHub:true,workflowRuns:[50356317043,50356316973,50356316945,50356316981,50356316964,50356316951]});
 if(e.name==='inventory')Object.assign(body,{databases:current.inventory,actualConfigReady:true});
 if(e.name==='migrations')Object.assign(body,{totalNew:0,remaining:0,existingJournalEntries:current.journalEntries,sqlDiff:0});
 if(e.name==='network-isolation')Object.assign(body,{dbListener:current.dbListener,publicCommercialHttp:false,livePayments:false,payouts:false,tunnelUnchanged:true});
 if(e.name==='pm2-single-instance')Object.assign(body,{dedicatedHome:true,priorBotInstances:current.botInstances,priorAdminInstances:current.adminInstances});
 const raw=JSON.stringify(body,null,2)+'\n';writeFileSync(join(temp,e.name+'.json'),raw,{mode:0o600,flag:'wx'});return {name:e.name,status:'REVIEWED_PASS',sha256:hash(raw)};
});
writeFileSync(join(temp,'review.json'),JSON.stringify({version:1,source:ref,profile:cfg.profile,configSha256:hash(next),commercialReady:false,approval:'I_APPROVE_REVIEWED_PRIVATE_FOOD_MENU_START_ONLY',reviewedAt:new Date().toISOString(),evidence},null,2)+'\n',{mode:0o600,flag:'wx'});
renameSync(go,join(snap,'previous-active-review'));renameSync(temp,go);
writeFileSync(join(dir,'.pilot-hotfix-'+process.pid),next,{mode:0o600,flag:'wx'});renameSync(join(dir,'.pilot-hotfix-'+process.pid),join(dir,'pilot.env'));
NODE
# Validate the exact changed contact proof locally, and reproduce the negative
# startup gate using the same TSX executable as PM2 (no real token/config).
node --test tests/telegram-customer-phone-proof.test.mjs
NEG=$(mktemp -d "$SNAP/negative-home.XXXXXX")
set +e
env -i HOME="$NEG" PATH="$PATH" TALA_TELEGRAM_NATIVE_FOOD_APPROVAL=requested \
  modules/integration/node_modules/.bin/tsx --no-experimental-strip-types scripts/telegram-bot-runtime.mjs >"$NEG/out" 2>"$NEG/err"
RC=$?
set -e
test "$RC" = 78
grep -q 'TELEGRAM_RUNTIME_STOPPED TELEGRAM_PRIVATE_START_REVIEW_REQUIRED' "$NEG/err"
! grep -q 'TELEGRAM_PRIVATE_PILOT=READY' "$NEG/out"
echo HOTFIX_NEGATIVE_START_CONTROL=PASS
startReviewedBot
sleep 30
node --input-type=module - <<'NODE'
import {execFileSync} from 'node:child_process';
const apps=JSON.parse(execFileSync('pm2',['jlist'],{encoding:'utf8',maxBuffer:8*1024*1024}));
for(const name of ['tala-eats-telegram','tala-eats-admin-lab']){
 const rows=apps.filter(x=>x.name===name);if(rows.length!==1||rows[0].pm2_env.status!=='online'||(name==='tala-eats-telegram'&&rows[0].pm2_env.restart_time!==0))throw Error('PM2_NOT_ONLINE');
}
NODE
trap - EXIT
pm2 list
echo RC2_REGISTRATION_HOTFIX=ONLINE
echo SERVER_REGISTRATION_ACCEPTANCE=PENDING
echo COMMERCIAL_READY=false
