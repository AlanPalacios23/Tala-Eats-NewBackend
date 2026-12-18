import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {loadMigrationManifest,createHistoryTemplate,reviewMigrationHistory} from '../scripts/telegram-kali-migration-history.mjs';
const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const manifest=loadMigrationManifest(sha);
function fixture(){
 const h=createHistoryTemplate(manifest);
 for(const db of h.databases){db.state='REVIEWED_EXISTING';db.evidenceSha256='e'.repeat(64);db.applied=structuredClone(manifest.databases.find(g=>g.db===db.db).files);}
 return h;
}
test('migration evidence pins all candidate SQL with both hashes and does not authorize writes',()=>{
 assert.equal(manifest.databases.length,10);assert.equal(manifest.databases.reduce((n,g)=>n+g.files.length,0),132);
 const unknown=reviewMigrationHistory(manifest,createHistoryTemplate(manifest));assert.equal(unknown.status,'BLOCKED');assert.ok(unknown.databases.every(x=>x.pending.length===0));
 const complete=reviewMigrationHistory(manifest,fixture());assert.equal(complete.status,'HISTORY_PLAN_REVIEWED');assert.ok(complete.databases.every(x=>x.pending.length===0));assert.equal(complete.executionAuthorized,false);assert.equal(complete.requiresVerifiedRestore,true);
});
test('reviewed absence and a verified tail give exact missing files without reseeding',()=>{
 const h=fixture(),db=h.databases.find(g=>g.db==='tala_finance_v2_test'),integration=h.databases.find(g=>g.db==='tala_integration_v2_test');
 db.state='REVIEWED_ABSENT';db.applied=[];const tail=integration.applied.splice(-2);
 const result=reviewMigrationHistory(manifest,h);assert.equal(result.status,'HISTORY_PLAN_REVIEWED');assert.equal(result.databases.find(x=>x.db===db.db).createDatabase,true);assert.deepEqual(result.databases.find(x=>x.db===integration.db).pending,tail);
});
test('mismatched checksum, missing proof, duplicate entry, gap and unknown SQL are blocked',()=>{
 for(const mutate of [h=>h.databases[0].applied[0].sha256='0'.repeat(64),h=>h.databases[0].evidenceSha256=null,h=>h.databases[0].applied.push(h.databases[0].applied[0]),h=>h.databases.find(g=>g.db==='tala_integration_v2_test').applied.splice(1,1),h=>h.databases[0].applied[0].path='migrations/999_unreviewed.sql']){
  const h=fixture();mutate(h);const result=reviewMigrationHistory(manifest,h);assert.equal(result.status,'BLOCKED');assert.ok(result.databases.filter(x=>x.status==='BLOCKED').every(x=>x.pending.length===0));
 }
 const stale=fixture();stale.candidate='0'.repeat(40);assert.throws(()=>reviewMigrationHistory(manifest,stale),/DENIED/);
});
