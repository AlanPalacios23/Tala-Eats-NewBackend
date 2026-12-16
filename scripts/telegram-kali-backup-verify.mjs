/** Local read-only backup integrity verification. No restore or network.
 * Does not print archive paths, DB contents, environment or credentials.
 * Integrity is relative to the manifest; keep its hash independently.
 */
import {lstat,realpath,open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join,dirname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const names=['tala_core_v2_test','tala_restaurants_v2_test','tala_users_v2_test','tala_integration_v2_test','tala_payments_v2_test','tala_finance_v2_test','tala_locations_v2_test','tala_notifications_v2_test','tala_security_v2_test','tala_analytics_v2_test'];
const digest=/^[a-f0-9]{64}$/,sha=/^[a-f0-9]{40}$/;
const deny=()=>{throw Error('BACKUP_INTEGRITY_DENIED');};
export async function verifyPrivateBackup(folder,{expectedSource,expectedManifestSha256}={}){
 const uid=process.getuid?.(),root=resolve(folder);
 if(!uid||!sha.test(expectedSource??'')||!digest.test(expectedManifestSha256??''))deny();
 async function directory(p){const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==uid||(s.mode&0o777)!==0o700||await realpath(p)!==p)deny();}
 await directory(root);
 async function read(relative,{limit,returnBytes=false,expectedSize}={}){
  const p=join(root,relative);if(!p.startsWith(root+sep)||await realpath(p)!==p)deny();
  for(let dir=dirname(p);dir!==root;dir=dirname(dir)){if(!dir.startsWith(root+sep))deny();await directory(dir);}
  const before=await lstat(p);
  const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs&&a.mode===b.mode&&a.uid===b.uid&&a.nlink===b.nlink;
  if(!before.isFile()||before.isSymbolicLink())deny();
  const fd=await open(p,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
   const s=await fd.stat();if(!same(before,s)||!s.isFile()||s.uid!==uid||(s.mode&0o777)!==0o600||s.nlink!==1||s.size<1||(limit!==undefined&&s.size>limit)||(expectedSize!==undefined&&s.size!==expectedSize))deny();
   const hash=createHash('sha256'),chunks=[];let count=0;
   for await(const chunk of fd.createReadStream({autoClose:false})){hash.update(chunk);count+=chunk.length;if(returnBytes)chunks.push(chunk);if(count>s.size)deny();}
   const after=await fd.stat(),named=await lstat(p);
   if(count!==s.size||!same(s,after)||!same(after,named)||await realpath(p)!==p)deny();
   return {sha256:hash.digest('hex'),...(returnBytes?{bytes:Buffer.concat(chunks)}:{})};
  }finally{await fd.close();}
 }
 const raw=await read('manifest.json',{limit:4*1024*1024,returnBytes:true});
 if(raw.sha256!==expectedManifestSha256)deny();
 const m=JSON.parse(raw.bytes.toString('utf8'));
 if(m.version!==2||m.source!==expectedSource||m.commercialReady!==false||m.restoreVerified!==false||m.archiveListVerified!==true||m.labRoleMetadata!=='lab-role.json'||!Array.isArray(m.archives)||m.archives.length<5||m.archives.length>10||!Array.isArray(m.metadata)||m.metadata.length!==2||!Array.isArray(m.media)||m.media.length>10000)deny();
 const archives=new Set(),files=new Set(),media=new Set();
 for(const a of m.archives){
  if(!names.includes(a.db)||a.file!==a.db+'.dump'||archives.has(a.db)||!digest.test(a.sha256??''))deny();
  archives.add(a.db);if((await read(a.file)).sha256!==a.sha256)deny();
 }
 if(!names.slice(0,5).every(db=>archives.has(db)))deny();
 for(const a of m.metadata){
  if(!['pilot.env','lab-role.json'].includes(a.file)||files.has(a.file)||!digest.test(a.sha256??''))deny();
  files.add(a.file);if((await read(a.file,{limit:1024*1024})).sha256!==a.sha256)deny();
 }
 let mediaVerified=0;
 for(const a of m.media){
  if(!/^m6\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(png|jpeg|webp)$/.test(a.objectKey??'')||media.has(a.objectKey)||typeof a.backedUp!=='boolean')deny();
  media.add(a.objectKey);
  if(!a.backedUp){if(a.status==='ready')deny();continue;}
  if(!digest.test(a.sha256??'')||!Number.isSafeInteger(a.bytes)||a.bytes<12||a.bytes>131072)deny();
  if((await read('media/'+a.objectKey,{limit:131072,expectedSize:a.bytes})).sha256!==a.sha256)deny();mediaVerified++;
 }
 return {source:m.source,manifestSha256:raw.sha256,archivesVerified:archives.size,archiveDatabases:[...archives].sort(),metadataVerified:files.size,mediaVerified,integrityVerified:true,restoreVerified:false,commercialReady:false,executionAuthorized:false};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [folder,expectedSource,expectedManifestSha256,...extra]=process.argv.slice(2);if(!folder||extra.length)deny();
  console.log(JSON.stringify(await verifyPrivateBackup(folder,{expectedSource,expectedManifestSha256}),null,2));
 }catch{console.error('BACKUP_INTEGRITY_DENIED');process.exitCode=1;}
}
