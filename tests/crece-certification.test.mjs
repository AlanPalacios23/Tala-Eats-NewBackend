import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {validateCreceCertification,REQUIRED_IDS} from '../scripts/verify-crece-certification.mjs';
const load=async f=>JSON.parse(await readFile(new URL('../release/'+f,import.meta.url),'utf8'));
const manifest=await load('crece-commercial-certification.json'),core=await load('core-v2-rc3-gates.json');
test('all 27 commercial acceptance criteria accounted for, none certified by LAB',()=>{
 const v=validateCreceCertification(manifest,core);
 assert.equal(v.verified,0);assert.equal(v.total,27);assert.equal(v.decision,'NO_GO');
 assert.deepEqual(v.pending.map(x=>x.id),REQUIRED_IDS);
 assert.equal(v.pending.filter(x=>x.kind==='assisted').length,7);
 assert.equal(v.pending.filter(x=>x.kind==='advanced').length,8);
});
test('reject missing duplicate altered criteria, invalid dependencies and invented certificates',()=>{
 for(const mutate of [
  x=>x.benefits.pop(),x=>x.benefits[1].id=x.benefits[0].id,
  x=>x.benefits[0].kind='advanced',x=>x.benefits[0].acceptance='',
  x=>x.benefits[0].gates=['G9'],x=>x.benefits[0].status='passed',
  x=>x.benefits[9].commercialEvidence=['https://github.com/example/repo/actions/runs/1'],
  x=>x.commercialActivation=true,x=>x.approval={approved:true}
 ]){
  const x=structuredClone(manifest);mutate(x);
  assert.throws(()=>validateCreceCertification(x,core),/CRECE_CERTIFICATION_INVALID/);
 }
});
test('commercial activation command fails even when NO_GO register is valid',()=>{
 const run=spawnSync(process.execPath,['scripts/verify-crece-certification.mjs','--require-commercial'],{encoding:'utf8'});
 assert.equal(run.status,1);
 assert.equal(JSON.parse(run.stdout).decision,'NO_GO');
});
