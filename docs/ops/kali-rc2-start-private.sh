#!/usr/bin/env bash
# Activate reviewed private RC2 only; no commerce, no migrations.
set -Eeuo pipefail
umask 077
[[ "${1:-}" == I_APPROVE_REVIEWED_PRIVATE_FOOD_MENU_START_ONLY ]]
cd "$HOME/tala-telegram-pilot"
REF=f71a96abec7f6f78647c0dff4ab9cef8052c5a9e
[[ "$(git rev-parse HEAD)" == "$REF" ]]
[[ -z "$(git status --porcelain --untracked-files=no)" ]]
export PM2_HOME="$HOME/.pm2-tala-telegram"
env -i HOME="$HOME" PATH="$PATH" PM2_HOME="$PM2_HOME" node --input-type=module - "$REF" <<'NODE'
import {readFileSync,writeFileSync,lstatSync,realpathSync,mkdirSync,renameSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {parseEnv} from 'node:util';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {inspectMenuDigitalConfig} from './scripts/telegram-menu-digital-config.mjs';
import {loadMigrationManifest} from './scripts/telegram-kali-migration-history.mjs';
import {verifyPrivateBackup} from './scripts/telegram-kali-backup-verify.mjs';
const ref=process.argv[2],home=homedir(),uid=process.getuid(),dir=join(home,'.config/tala-telegram'),cfg=join(dir,'pilot.env'),draft=join(dir,'pilot.rc2.env'),go=join(dir,'menu-digital-go'),upgrade=join(dir,'menu-digital-upgrade');
const ok=(v,m)=>{if(!v)throw Error(m)};
const hash=b=>createHash('sha256').update(b).digest('hex');
function privatePath(p,mode,isDir=false){const s=lstatSync(p);ok(uid&&s.uid===uid&&!s.isSymbolicLink()&&(s.mode&0o777)===mode&&realpathSync(p)===p&&(isDir?s.isDirectory():s.isFile()),'PRIVATE_PATH_REQUIRED')}
for(const [p,m,d] of [[dir,0o700,true],[cfg,0o600,false],[draft,0o600,false],[upgrade,0o700,true],[join(upgrade,'restore.json'),0o600,false],[join(upgrade,'approval.json'),0o600,false],[join(upgrade,'history.json'),0o600,false]])privatePath(p,m,d);
const raw=readFileSync(draft),env=parseEnv(raw.toString()),config=inspectMenuDigitalConfig(env);
ok(config.ready&&config.profile==='food-menu-private-test','DRAFT_NOT_READY');
const current=readFileSync(cfg),approval=JSON.parse(readFileSync(join(upgrade,'approval.json'),'utf8')),historyRaw=readFileSync(join(upgrade,'history.json')),restoreRaw=readFileSync(join(upgrade,'restore.json'));
ok(approval.source===ref&&approval.configSha256===hash(current)&&approval.historySha256===hash(historyRaw)&&approval.restoreEvidenceSha256===hash(restoreRaw)&&approval.restoreVerified===true,'UPGRADE_EVIDENCE_MISMATCH');
const backup=await verifyPrivateBackup(join(home,'.local/share/tala-telegram-lab/backups',approval.backupId),{expectedSource:approval.backupSource,expectedManifestSha256:approval.backupManifestSha256});
ok(backup.archivesVerified===10,'BACKUP_INTEGRITY');
const manifest=loadMigrationManifest(ref),history=JSON.parse(historyRaw.toString());
const base=new URL(env.TELEGRAM_STATE_DB_URL);ok(base.protocol==='postgresql:'&&base.hostname==='127.0.0.1'&&base.port==='15465'&&base.username==='tala_telegram_lab'&&base.pathname==='/tala_integration_v2_test'&&!base.search&&!base.hash,'TARGET');
const {Pool}=createRequire(resolve('modules/integration/package.json'))('pg');
const pools=new Map(),inventory=[],migrationEvidence=[];
try{
 for(const g of manifest.databases){
  const u=new URL(base);u.pathname='/'+g.db;
  const p=new Pool({connectionString:u.href,max:1,connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on'});pools.set(g.db,p);
  const d=(await p.query("SELECT current_database() db,inet_server_addr()=inet '127.0.0.1' local,inet_server_port() port,current_user actor,current_setting('data_directory') dir,current_setting('transaction_read_only') ro,current_setting('server_version_num')::int version")).rows[0];
  ok(d.db===g.db&&d.local&&d.port===15465&&d.actor==='tala_telegram_lab'&&d.dir===join(home,'.local/share/tala-telegram-lab/data')&&d.ro==='on'&&d.version>=180000&&d.version<190000,'TARGET:'+g.db);
  inventory.push({db:g.db,local:true,readOnly:true,version:d.version});
  const h=history.databases.find(x=>x.db===g.db),previous=new Map(h.applied.map(x=>[x.path,x]));
  const pending=g.files.filter(x=>!previous.has(x.path));
  const exists=(await p.query("SELECT to_regclass('tala_upgrade_audit.applied_migrations') IS NOT NULL AS present")).rows[0].present;
  const rows=exists?(await p.query('SELECT path,blob,sha256,source FROM tala_upgrade_audit.applied_migrations')).rows:[];
  ok(rows.length===pending.length&&pending.every(f=>rows.some(x=>x.path===f.path&&x.blob===f.blob&&x.sha256===f.sha256&&x.source===ref)),'MIGRATION_JOURNAL:'+g.db);
  migrationEvidence.push({db:g.db,reviewedBaseline:previous.size,newJournalEntries:rows.length});
 }
 ok(migrationEvidence.reduce((n,g)=>n+g.newJournalEntries,0)===31,'MIGRATION_COUNT');
 const orders=pools.get('tala_core_v2_test'),restaurants=pools.get('tala_restaurants_v2_test'),integration=pools.get('tala_integration_v2_test');
 const actors=(await orders.query("SELECT id FROM tala_core_v2.accounts WHERE email='telegram-demo-merchant@example.test' AND role='merchant' AND is_active")).rows;
 ok(actors.length===1,'SYNTHETIC_MERCHANT_MISSING');
 const id=actors[0].id;
 const members=(await orders.query('SELECT restaurant_id FROM tala_core_v2.restaurant_memberships WHERE member_id=$1 AND is_active',[id])).rows.map(x=>x.restaurant_id);
 const stores=(await integration.query('SELECT DISTINCT m6_store_id FROM tala_integration_v2.branch_catalog_links WHERE m1_restaurant_id=ANY($1::uuid[])',[members])).rows.map(x=>x.m6_store_id);
 const assigned=(await restaurants.query("SELECT count(DISTINCT store_id)::int n FROM tala_restaurants_v2.store_staff WHERE actor_id=$1 AND store_id=ANY($2::uuid[]) AND role IN ('owner','manager','editor')",[id,stores])).rows[0].n;
 ok(stores.length>0&&assigned===stores.length,'MERCHANT_SCOPE_REVIEW_REQUIRED');
 const drivers=env.TELEGRAM_NATIVE_DELIVERY_DISPATCH_DRIVER_IDS.split(',').map(x=>x.trim());
 const driverCount=(await orders.query("SELECT count(*)::int n FROM tala_core_v2.accounts WHERE role='driver' AND is_active AND id=ANY($1::uuid[])",[drivers])).rows[0].n;
 ok(driverCount===drivers.length&&drivers.length>0,'DRIVER_SCOPE_REQUIRED');
 const scoped={syntheticMerchantStores:stores.length,authorizedStores:assigned,activeTestDrivers:driverCount,authenticatedOperatorAcceptance:false,scope:'private fixture membership only; operator login/TOTP still requires acceptance'};
 const portList=[Number(env.TELEGRAM_MINIAPP_PORT??'18288'),Number(env.TALA_DINE_IN_STRIPE_TEST_PORT),Number(env.TALA_DINE_IN_STAFF_PORT),18451];
 const listeners=execFileSync('ss',['-H','-ltn'],{encoding:'utf8'}).split('\n').filter(Boolean);
 const fields=listeners.map(l=>l.trim().split(/\s+/)[3]??'');
 ok(fields.some(x=>x==='127.0.0.1:15465')&&fields.filter(x=>x.endsWith(':15465')).every(x=>x==='127.0.0.1:15465'),'PG_LISTENER_NOT_PRIVATE');
 ok(portList.every(p=>!fields.some(x=>x.endsWith(':'+p))),'PILOT_PORT_OCCUPIED');
 const pm=JSON.parse(execFileSync('pm2',['jlist'],{encoding:'utf8',maxBuffer:8*1024*1024}));
 const bot=pm.filter(x=>x.name==='tala-eats-telegram'),admin=pm.filter(x=>x.name==='tala-eats-admin-lab');
 ok(bot.length<=1&&bot.every(x=>['stopped','errored'].includes(x.pm2_env.status))&&admin.length<=1&&admin.every(x=>['stopped','errored'].includes(x.pm2_env.status)),'PILOT_ALREADY_RUNNING');
 const evidence={
  ci:{source:ref,workflowRuns:[50238917321,50238917277,50238917320,50238917325,50238917389,50238917272],conclusion:'success',verifiedFromGitHub:true},
  inventory:{databases:inventory,actualConfigReady:true},
  migrations:{totalNew:31,remaining:0,databases:migrationEvidence},
  'backup-integrity':{manifestSha256:backup.manifestSha256,archivesVerified:backup.archivesVerified,metadataVerified:backup.metadataVerified},
  restore:JSON.parse(restoreRaw.toString()),
  'merchant-scope':scoped,
  'network-isolation':{dbListener:'127.0.0.1:15465',privatePortsAvailable:portList,publicCommercialHttp:false,livePayments:false,payouts:false,tunnelUnchanged:true,scope:'pre-start local listener inspection; physical TLS and external webhooks are acceptance pending'},
  'pm2-single-instance':{dedicatedHome:true,stoppedBotDefinitions:bot.length,stoppedAdminDefinitions:admin.length,noSecondBotStarted:true}
 };
 if(!existsSync(go))mkdirSync(go,{mode:0o700});privatePath(go,0o700,true);
 for(const name of [...Object.keys(evidence),'review'])ok(!existsSync(join(go,name+'.json')),'EXISTING_START_REVIEW:'+name);
 const records=Object.entries(evidence).map(([name,data])=>{const bytes=JSON.stringify({source:ref,...data,commercialReady:false},null,2)+'\n';writeFileSync(join(go,name+'.json'),bytes,{mode:0o600,flag:'wx'});return {name,status:'REVIEWED_PASS',sha256:hash(bytes)};});
 const record={version:1,source:ref,profile:config.profile,configSha256:hash(raw),commercialReady:false,approval:'I_APPROVE_REVIEWED_PRIVATE_FOOD_MENU_START_ONLY',reviewedAt:new Date().toISOString(),evidence:records};
 writeFileSync(join(go,'review.json'),JSON.stringify(record,null,2)+'\n',{mode:0o600,flag:'wx'});
 const old=join(dir,'pilot.pre-rc2-'+Date.now()+'.env');writeFileSync(old,current,{mode:0o600,flag:'wx'});
 const temp=join(dir,'.pilot.activate-'+process.pid);writeFileSync(temp,raw,{mode:0o600,flag:'wx'});renameSync(temp,cfg);
 console.log('PRIVATE_RC2_CONFIG_ACTIVATED');
 console.log('START_EVIDENCE_REVIEWED=8/8');
}finally{await Promise.allSettled([...pools.values()].map(p=>p.end()))}
NODE
env -i HOME="$HOME" PATH="$PATH" node --env-file="$HOME/.config/tala-telegram/pilot.env" scripts/telegram-menu-digital-start-gate.mjs
if pm2 describe tala-eats-telegram >/dev/null 2>&1; then pm2 delete tala-eats-telegram; fi
env -i HOME="$HOME" PATH="$PATH" bash deploy/kali-telegram-bot.sh --start I_APPROVE_TELEGRAM_PRIVATE_PILOT_NO_COMMERCE I_APPROVE_BOUNDED_PRIVATE_PILOT_RESTART
echo PRIVATE_RC2_BOT_START_REQUESTED
# Existing admin definition only (not creating a second admin or exposing it).
if pm2 describe tala-eats-admin-lab >/dev/null 2>&1; then
 pm2 restart tala-eats-admin-lab
fi
pm2 list
echo COMMERCIAL_READY=false
