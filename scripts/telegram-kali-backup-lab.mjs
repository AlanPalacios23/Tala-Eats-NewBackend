/** Explicit maintenance-only backup. Never restores, drops, seeds, migrates,
 * stops processes or publishes secrets. Archive inspection is not restore proof.
 */
import {createRequire} from 'node:module';
import {resolve,join,isAbsolute,dirname,sep} from 'node:path';
import {homedir} from 'node:os';
import {lstat,realpath,mkdir,mkdtemp,copyFile,chmod,writeFile,open} from 'node:fs/promises';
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
  // Roles are cluster-wide; pg_dump does not preserve their definitions.
  // Capture the known LAB role and membership metadata, never password hashes.
  const roles=(await pool.query("SELECT rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolreplication,rolbypassrls FROM pg_roles WHERE rolname='tala_users_v2_runtime'")).rows;
  if(roles.length!==1||roles[0].rolsuper||!roles[0].rolinherit||roles[0].rolcreaterole||roles[0].rolcreatedb||roles[0].rolcanlogin||roles[0].rolreplication||roles[0].rolbypassrls)throw Error('ROLE_REVIEW_REQUIRED');
  const memberships=(await pool.query("SELECT count(*)::int AS n FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid OR r.oid=m.member WHERE r.rolname='tala_users_v2_runtime'")).rows[0]?.n;
  if(memberships!==0)throw Error('ROLE_MEMBERSHIP_REVIEW_REQUIRED');
  await writeFile(join(folder,'lab-role.json'),JSON.stringify({roles,membershipCount:memberships,restoreAutomatically:false},null,2),{mode:0o600,flag:'wx'});
  // Snapshot media metadata through the same local TEST cluster. No broad
  // directory traversal, no external requests, no symlinks or unbounded bytes.
  const mediaUrl=new URL(raw);mediaUrl.pathname='/tala_restaurants_v2_test';
  const mediaPool=new Pool({connectionString:mediaUrl.href,max:1,connectionTimeoutMillis:3000,statement_timeout:5000,options:'-c default_transaction_read_only=on'});mediaPool.on('error',()=>{});
  let photoRows;
  try{
   const m=(await mediaPool.query("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local,current_setting('transaction_read_only') AS ro")).rows[0];
   if(m?.db!=='tala_restaurants_v2_test'||m.local!==true||m.ro!=='on')throw Error('MEDIA_DB');
   photoRows=(await mediaPool.query("SELECT object_key,content_sha256,content_type,status,store_id,product_id FROM tala_restaurants_v2.product_photos ORDER BY object_key LIMIT 10001")).rows;
  }finally{await mediaPool.end();}
  if(photoRows.length>10000)throw Error('MEDIA_REVIEW_REQUIRED');
  await quiescent();
  const mediaRoot=process.env.TELEGRAM_MEDIA_ROOT,media=[];
  if(mediaRoot){
   if(!isAbsolute(mediaRoot)||mediaRoot==='/'||mediaRoot.length>400||await realpath(mediaRoot)!==mediaRoot)throw Error('MEDIA_ROOT');
   const s=await lstat(mediaRoot);
   if(!s.isDirectory()||s.uid!==uid||(s.mode&0o077)!==0)throw Error('MEDIA_ROOT');
  }else if(photoRows.some(p=>p.status==='ready'))throw Error('MEDIA_ROOT_MISSING');
  for(const p of photoRows){
   if(!/^m6\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(png|jpeg|webp)$/.test(p.object_key)||!p.object_key.startsWith('m6/'+p.store_id+'/'+p.product_id+'/')||!/^[a-f0-9]{64}$/.test(p.content_sha256)||({png:'image/png',jpeg:'image/jpeg',webp:'image/webp'})[p.object_key.split('.').at(-1)]!==p.content_type)throw Error('MEDIA_KEY_REVIEW_REQUIRED');
   let bytes;
   if(mediaRoot){
    const src=resolve(mediaRoot,p.object_key);
    if(!src.startsWith(mediaRoot+sep))throw Error('MEDIA_PATH');
    try{
     if(await realpath(src)!==src)throw Error('MEDIA_PATH');
     const fd=await open(src,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
     try{
      const stat=await fd.stat();
      if(!stat.isFile()||stat.uid!==uid||(stat.mode&0o077)!==0||stat.size<12||stat.size>131072)throw Error('MEDIA_FILE');
      bytes=Buffer.alloc(stat.size);
      const read=await fd.read(bytes,0,bytes.length,0);
      if(read.bytesRead!==bytes.length||(await fd.stat()).size!==bytes.length||createHash('sha256').update(bytes).digest('hex')!==p.content_sha256)throw Error('MEDIA_HASH');
     }finally{await fd.close();}
    }catch(e){if(e?.code!=='ENOENT'||p.status==='ready')throw e;}
   }
   if(!bytes){if(p.status==='ready')throw Error('MEDIA_READY_MISSING');media.push({objectKey:p.object_key,status:p.status,backedUp:false});continue;}
   const dest=join(folder,'media',p.object_key);
   await mkdir(dirname(dest),{recursive:true,mode:0o700});
   await writeFile(dest,bytes,{mode:0o600,flag:'wx'});
   media.push({objectKey:p.object_key,status:p.status,backedUp:true,sha256:p.content_sha256,bytes:bytes.length});
  }
  await quiescent();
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
  const metadata=[];
  for(const file of ['pilot.env','lab-role.json']){
   const hash=createHash('sha256');for await(const part of createReadStream(join(folder,file)))hash.update(part);
   metadata.push({file,sha256:hash.digest('hex')});
  }
  await writeFile(join(folder,'manifest.json'),JSON.stringify({version:2,source:sha,createdAt:new Date().toISOString(),archives,media,metadata,labRoleMetadata:'lab-role.json',archiveListVerified:true,restoreVerified:false,commercialReady:false},null,2),{mode:0o600,flag:'wx'});
  console.log('TELEGRAM_LAB_BACKUP_ARCHIVES='+archives.length);
  console.log('TELEGRAM_LAB_BACKUP_ID='+folder.split('/').at(-1));
  console.log('TELEGRAM_LAB_BACKUP_MEDIA='+media.filter(x=>x.backedUp).length);
  console.log('TELEGRAM_LAB_RESTORE_VERIFIED=false');
 }catch{fail();if(folder)console.error('TELEGRAM_LAB_PARTIAL_BACKUP_RETAINED');}finally{await pool?.end().catch(()=>{});}
}
