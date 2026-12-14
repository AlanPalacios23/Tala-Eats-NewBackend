import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,chmod,writeFile,rm,symlink,mkdir,link} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {verifyPrivateBackup} from '../scripts/telegram-kali-backup-verify.mjs';
const hash=value=>createHash('sha256').update(value).digest('hex');
const source='a'.repeat(40);
test('backup verification checks private metadata, all required archives, media and independent manifest hash; never certifies restore',async()=>{
 const root=await mkdtemp(join(tmpdir(),'tala-backup-fixture-'));await chmod(root,0o700);
 const write=async(file,content)=>{await writeFile(join(root,file),content,{mode:0o600});return hash(content);};
 try{
  const archives=[];
  for(const domain of ['core','restaurants','users','integration','payments']){const db='tala_'+domain+'_v2_test',file=db+'.dump';archives.push({db,file,sha256:await write(file,'archive-fixture-'+domain)});}
  const metadata=[{file:'pilot.env',sha256:await write('pilot.env','SYNTHETIC_PRIVATE_FIXTURE=not-a-key')},{file:'lab-role.json',sha256:await write('lab-role.json','{}')}];
  const id='11111111-1111-4111-8111-111111111111',objectKey='m6/'+id+'/'+id+'/'+id+'.png',mediaFile='media/'+objectKey;
  await mkdir(join(root,'media','m6',id,id),{recursive:true,mode:0o700});const bytes=Buffer.alloc(24,1);
  const media=[{objectKey,status:'ready',backedUp:true,bytes:bytes.length,sha256:await write(mediaFile,bytes)}];
  const m={version:2,source,archives,metadata,media,labRoleMetadata:'lab-role.json',archiveListVerified:true,restoreVerified:false,commercialReady:false};
  const expectedManifestSha256=await write('manifest.json',JSON.stringify(m)),options={expectedSource:source,expectedManifestSha256};
  const report=await verifyPrivateBackup(root,options);assert.equal(report.archivesVerified,5);assert.equal(report.metadataVerified,2);assert.equal(report.mediaVerified,1);assert.equal(report.restoreVerified,false);assert.equal(report.executionAuthorized,false);assert.ok(!JSON.stringify(report).includes('SYNTHETIC_PRIVATE_FIXTURE'));
  await assert.rejects(verifyPrivateBackup(root,{...options,expectedManifestSha256:'b'.repeat(64)}));
  await write('pilot.env','changed');await assert.rejects(verifyPrivateBackup(root,options));await write('pilot.env','SYNTHETIC_PRIVATE_FIXTURE=not-a-key');
  await chmod(join(root,archives[0].file),0o644);await assert.rejects(verifyPrivateBackup(root,options));await chmod(join(root,archives[0].file),0o600);
  // A matching manifest does not excuse missing, changed or aliased archives.
  const archive=archives[0],archivePath=join(root,archive.file),archiveBytes='archive-fixture-core';
  await write(archive.file,'tampered archive');await assert.rejects(verifyPrivateBackup(root,options));await write(archive.file,archiveBytes);
  await rm(archivePath);await assert.rejects(verifyPrivateBackup(root,options));await write(archive.file,archiveBytes);
  const alias=join(root,'archive-alias');await link(archivePath,alias);await assert.rejects(verifyPrivateBackup(root,options));await rm(alias);
  await write('lab-role.json','{"changed":true}');await assert.rejects(verifyPrivateBackup(root,options));await write('lab-role.json','{}');
  for(const bad of [{...m,archives:[...archives.slice(1),archives[1]]},{...m,archives:archives.slice(1)},{...m,media:[{...media[0],backedUp:false}]}]){
   const badHash=await write('manifest.json',JSON.stringify(bad));
   await assert.rejects(verifyPrivateBackup(root,{...options,expectedManifestSha256:badHash}));
  }
  await write('manifest.json',JSON.stringify(m));
  assert.equal((await verifyPrivateBackup(root,options)).integrityVerified,true);
  await rm(join(root,mediaFile));await symlink(join(root,'pilot.env'),join(root,mediaFile));await assert.rejects(verifyPrivateBackup(root,options));
 }finally{await rm(root,{recursive:true,force:true});}
});
