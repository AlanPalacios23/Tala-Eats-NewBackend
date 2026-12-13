/** Offline migration review. No database connections, DDL, seed or PM2.
 * A reviewed history is operator evidence, NOT proof of the live database.
 * Compare both Git blob and SHA-256; unknown histories always block.
 */
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const sha=/^[a-f0-9]{40}$/,digest=/^[a-f0-9]{64}$/;
const names=['tala_core_v2_test','tala_restaurants_v2_test','tala_users_v2_test','tala_payments_v2_test','tala_finance_v2_test','tala_locations_v2_test','tala_notifications_v2_test','tala_security_v2_test','tala_analytics_v2_test','tala_integration_v2_test'];
const fail=()=>{throw Error('MIGRATION_HISTORY_REVIEW_DENIED');};
const plain=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
const validPath=p=>typeof p==='string'&&/^(?:[a-z0-9_-]+\/)+[0-9]{3}_[a-z0-9_]+\.sql$/.test(p);
const git=(...args)=>execFileSync('git',args,{stdio:['ignore','pipe','pipe'],maxBuffer:8*1024*1024});
export function loadMigrationManifest(source){
 if(!sha.test(source??'')||git('rev-parse','--verify',source+'^{commit}').toString().trim()!==source)fail();
 const plan=JSON.parse(execFileSync(process.execPath,['scripts/telegram-kali-deployment-plan.mjs','--manifest',source],{encoding:'utf8',maxBuffer:8*1024*1024}));
 return {source,databases:plan.databases.map(({db,files})=>({db,files:files.map(f=>({...f,sha256:createHash('sha256').update(git('show',source+':'+f.path)).digest('hex')}))}))};
}
function validateManifest(manifest){
 if(!plain(manifest)||!sha.test(manifest.source??'')||!Array.isArray(manifest.databases)||manifest.databases.length!==names.length)fail();
 const seenDb=new Set(),seenPath=new Set();
 for(const g of manifest.databases){
  if(!names.includes(g.db)||seenDb.has(g.db)||!Array.isArray(g.files)||!g.files.length)fail();
  seenDb.add(g.db);
  for(const f of g.files){
   if(!plain(f)||!validPath(f.path)||!sha.test(f.blob??'')||!digest.test(f.sha256??'')||seenPath.has(f.path))fail();
   seenPath.add(f.path);
  }
 }
}
export function createHistoryTemplate(manifest){
 validateManifest(manifest);
 return {version:1,candidate:manifest.source,target:'PG18_LOOPBACK_15465_TEST_ONLY',databases:manifest.databases.map(g=>({db:g.db,state:'UNREVIEWED',evidenceSha256:null,applied:[]}))};
}
export function reviewMigrationHistory(manifest,history){
 validateManifest(manifest);
 if(!plain(history)||history.version!==1||history.candidate!==manifest.source||history.target!=='PG18_LOOPBACK_15465_TEST_ONLY'||!Array.isArray(history.databases)||history.databases.length!==names.length)fail();
 const seen=new Set(),out=[];
 for(const g of manifest.databases){
  const matches=history.databases.filter(x=>plain(x)&&x.db===g.db);
  if(matches.length!==1)fail();
  const h=matches[0];seen.add(h.db);
  if(!['UNREVIEWED','REVIEWED_EXISTING','REVIEWED_ABSENT'].includes(h.state)||!Array.isArray(h.applied)||h.applied.length>g.files.length)fail();
  const issues=[],applied=new Map(),expected=new Map(g.files.map(f=>[f.path,f]));
  if(h.state==='UNREVIEWED')issues.push('HISTORY_UNVERIFIED');
  else if(!digest.test(h.evidenceSha256??''))issues.push('REVIEW_EVIDENCE_MISSING');
  if(h.state!=='REVIEWED_EXISTING'&&h.applied.length)issues.push('INCONSISTENT_HISTORY');
  if(h.state==='REVIEWED_EXISTING'&&!h.applied.length)issues.push('EMPTY_EXISTING_HISTORY_REQUIRES_REVIEW');
  for(const f of h.applied){
   if(!plain(f)||!validPath(f.path)||!sha.test(f.blob??'')||!digest.test(f.sha256??''))fail();
   if(applied.has(f.path)){issues.push('DUPLICATE_HISTORY_ENTRY');continue;}
   applied.set(f.path,f);
   const canonical=expected.get(f.path);
   if(!canonical)issues.push('UNKNOWN_MIGRATION');
   else if(canonical.blob!==f.blob||canonical.sha256!==f.sha256)issues.push('HISTORICAL_CHECKSUM_MISMATCH');
  }
  // Each migration directory is an independent ordered stream (root,
  // extension, retained channel). A gap within a stream is never inferred.
  const gap=new Set();
  for(const f of g.files){
   const stream=f.path.slice(0,f.path.lastIndexOf('/'));
   if(!applied.has(f.path))gap.add(stream);
   else if(gap.has(stream))issues.push('NONCONTIGUOUS_MIGRATION_STREAM');
  }
  const blocked=issues.length>0;
  out.push({db:g.db,state:h.state,status:blocked?'BLOCKED':'REVIEWED_PLAN_ONLY',issues:[...new Set(issues)],createDatabase:!blocked&&h.state==='REVIEWED_ABSENT',alreadyApplied:blocked?null:applied.size,pending:blocked?[]:g.files.filter(f=>!applied.has(f.path))});
 }
 if(seen.size!==names.length)fail();
 const blocked=out.some(x=>x.status==='BLOCKED');
 return {candidate:manifest.source,status:blocked?'BLOCKED':'HISTORY_PLAN_REVIEWED',commercialReady:false,executionAuthorized:false,executed:false,requiresLiveInventory:true,requiresVerifiedRestore:true,databases:out};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [mode,source,path,...extra]=process.argv.slice(2);
  if(extra.length||!['--manifest','--template','--review'].includes(mode)||((mode==='--review')!==Boolean(path)))fail();
  const manifest=loadMigrationManifest(source);
  let result;
  if(mode==='--manifest')result=manifest;
  else if(mode==='--template')result=createHistoryTemplate(manifest);
  else {
   if(!statSync(path).isFile()||statSync(path).size>1024*1024)fail();
   result=reviewMigrationHistory(manifest,JSON.parse(readFileSync(path,'utf8')));
   if(result.status==='BLOCKED')process.exitCode=1;
  }
  console.log(JSON.stringify(result,null,2));
 }catch{console.error('MIGRATION_HISTORY_REVIEW_DENIED');process.exitCode=2;}
}
