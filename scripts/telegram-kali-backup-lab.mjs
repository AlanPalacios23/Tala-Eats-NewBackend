/** Explicit maintenance-only backup. Never restores, drops, seeds, migrates,
 * stops processes or publishes secrets. Archive inspection is not restore proof.
 */
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {homedir} from 'node:os';
import {lstat,realpath,mkdir,mkdtemp,copyFile,chmod,writeFile} from 'node:fs/promises';
import {constants,createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const fail=()=>{console.error('TELEGRAM_LAB_BACKUP_DENIED_OR_FAILED');process.exitCode=1;};
const names=['tala_core_v2_test','tala_restaurants_v2_test','tala_users_v2_test','tala_integration_v2_test','tala_payments_v2_test','tala_finance_v2_test','tala_locations_v2_test','tala_notifications_v2_test','tala_security_v2_test','tala_analytics_v2_test'];
const uid=process.getuid?.();
const approved=process.argv.length===3&&process.argv[2]==='I_APPROVE_QUIESCED_PRIVATE_TELEGRAM_LAB_BACKUP_ONLY';
if(!approved||!uid||process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||['CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED','CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED'].some(k=>process.env[k]==='true')||process.env.DATABASE_URL||process.env.STRIPE_SECRET_KEY||process.env.STRIPE_WEBHOOK_SECRET){
 fail();
}else{
 process.umask(0o077);
 let pool,folder;
 try{
  const home=homedir(),lab=join(home,'.local/share/tala-telegram-lab'),cfg=join(home,'.config/tala-telegram/pilot.env');
  for(const [p,type,mode] of [[lab,'dir',0o700],[resolve(cfg,'..'),'dir',0o700],[cfg,'file',0o600]]){
   const s=await lstat(p);
   if(s.isSymbolicLink()||s.uid!==uid||(s.mode&0o777)!==mode||await realpath(p)!==p||(type==='dir'?!s.isDirectory():!s.isFile()))throw Error('PATH');
  }
  const raw=new URL(process.env.TELEGRAM_STATE_DB_URL??'');
  if(raw.protocol!=='postgresql:'||raw.hostname!=='127.0.0.1'||raw.port!=='15465'||raw.pathname!=='/tala_integration_v2_test'||raw.username!=='tala_telegram_lab'||!raw.password||raw.search||raw.hash)throw Error('TARGET');
  const {Pool}=createRequire(resolve('modules/integration/package.json'))('pg');
  pool=new Pool({connectionString:raw.href,max:1,connectionTimeoutMillis:3000,statement_timeout:5000,options:'-c default_transaction_read_only=on'});pool.on('error',()=>{});
  const d=(await pool.query("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local,current_setting('transaction_read_only') AS ro,current_setting('server_version_num')::int AS version")).rows[0];
  if(d?.db!=='tala_integration_v2_test'||d.local!==true||d.ro!=='on'||d.version<180000||d.version>=190000)throw Error('TARGET');
  const dbs=(await pool.query('SELECT datname FROM pg_database WHERE datname=ANY($1::text[]) AND datallowconn ORDER BY datname',[names])).rows.map(x=>x.datname);
  if(!names.slice(0,5).every(x=>dbs.includes(x)))throw Error('BASE_MISSING');
  async function quiescent(){
   const r=await pool.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=ANY($1::text[]) AND pid<>pg_backend_pid() AND backend_type='client backend'",[dbs]);
   if(r.rows[0]?.n!==0)throw Error('NOT_QUIESCENT');
  }
  await quiescent();
  const git=spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']});
  const sha=git.stdout?.trim();if(git.status!==0||!(/^[a-f0-9]{40}$/.test(sha??'')))throw Error('SOURCE');
  const base=join(lab,'backups');await mkdir(base,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const bs=await lstat(base);if(!bs.isDirectory()||bs.uid!==uid||(bs.mode&0o777)!==0o700||await realpath(base)!==base)throw Error('PATH');
  folder=await mkdtemp(join(base,'predeploy-'));
  await copyFile(cfg,join(folder,'pilot.env'),constants.COPYFILE_EXCL);
  await chmod(join(folder,'pilot.env'),0o600);
  const env={PATH:'/usr/bin:/bin',HOME:home,LANG:'C.UTF-8',PGHOST:'127.0.0.1',PGPORT:'15465',PGUSER:'tala_telegram_lab',PGPASSWORD:decodeURIComponent(raw.password),PGCONNECT_TIMEOUT:'5'};
  const archives=[];
  for(const db of dbs){
   await quiescent();
   const archive=join(folder,db+'.dump');
   const dump=spawnSync('/usr/lib/postgresql/18/bin/pg_dump',['--format=custom','--no-password','--file',archive,'--dbname',db],{env,stdio:'ignore',timeout:300000});
   if(dump.status!==0)throw Error('DUMP');
   await chmod(archive,0o600);
   const check=spawnSync('/usr/lib/postgresql/18/bin/pg_restore',['--list',archive],{env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},stdio:'ignore',timeout:30000});
   if(check.status!==0)throw Error('ARCHIVE');
   const hash=createHash('sha256');for await(const part of createReadStream(archive))hash.update(part);
   archives.push({db,file:db+'.dump',sha256:hash.digest('hex')});
   await quiescent();
  }
  await writeFile(join(folder,'manifest.json'),JSON.stringify({source:sha,createdAt:new Date().toISOString(),archives,archiveListVerified:true,restoreVerified:false,commercialReady:false},null,2),{mode:0o600,flag:'wx'});
  console.log('TELEGRAM_LAB_BACKUP_ARCHIVES='+archives.length);
  console.log('TELEGRAM_LAB_BACKUP_ID='+folder.split('/').at(-1));
  console.log('TELEGRAM_LAB_RESTORE_VERIFIED=false');
 }catch{fail();if(folder)console.error('TELEGRAM_LAB_PARTIAL_BACKUP_RETAINED');}finally{await pool?.end().catch(()=>{});}
}
