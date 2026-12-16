import test from 'node:test';
import assert from 'node:assert/strict';
import {REQUIRED_EVIDENCE,assessStartEvidence,verifyReviewedRuntimeStart} from '../scripts/telegram-menu-digital-start-gate.mjs';
import {requiresReviewedPrivateStart} from '../scripts/telegram-menu-digital-config.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const source='a'.repeat(40),configSha256='b'.repeat(64),now=Date.parse('2026-12-13T18:00:00Z');
const evidenceHashes=Object.fromEntries(REQUIRED_EVIDENCE.map(k=>[k,'c'.repeat(64)]));
const options={source,configSha256,now,evidenceHashes};
const fixture=()=>({version:1,profile:'menu-digital-private-test',source,configSha256,reviewedAt:new Date(now-1000).toISOString(),commercialReady:false,approval:'I_APPROVE_REVIEWED_PRIVATE_MENU_DIGITAL_START_ONLY',evidence:REQUIRED_EVIDENCE.map(name=>({name,status:'REVIEWED_PASS',sha256:evidenceHashes[name]}))});
test('manual private start requires exact SHA, reviewed configuration and eight hashed evidence files',()=>{
 const result=assessStartEvidence(fixture(),options);assert.equal(result.status,'PRIVATE_START_EVIDENCE_REVIEWED');assert.equal(result.commercialReady,false);assert.equal(result.remoteCertificationVerified,false);assert.equal(result.executed,false);
 for(const mutate of [r=>r.source='0'.repeat(40),r=>r.configSha256='0'.repeat(64),r=>r.reviewedAt=new Date(now-86400001).toISOString(),r=>r.reviewedAt=new Date(now+1).toISOString(),r=>r.commercialReady=true,r=>r.approval='',r=>r.evidence.pop(),r=>r.evidence[0].status='PENDING',r=>r.evidence[0].sha256='0'.repeat(64),r=>r.evidence[0].name=r.evidence[1].name]){
  const r=fixture();mutate(r);assert.throws(()=>assessStartEvidence(r,options),/DENIED/);
 }
 assert.throws(()=>assessStartEvidence(fixture(),{...options,evidenceHashes:{...evidenceHashes,restore:'0'.repeat(64)}}),/DENIED/);
});

test('Food and Menu cannot reuse a menu-only reviewed start approval',()=>{
 const combined={...options,profile:'food-menu-private-test'};
 assert.throws(()=>assessStartEvidence(fixture(),combined),/DENIED/);
 const record={...fixture(),profile:'food-menu-private-test',approval:'I_APPROVE_REVIEWED_PRIVATE_FOOD_MENU_START_ONLY'};
 assert.equal(assessStartEvidence(record,combined).status,'PRIVATE_START_EVIDENCE_REVIEWED');
 assert.throws(()=>assessStartEvidence(record,options),/DENIED/);
 assert.throws(()=>assessStartEvidence({...record,approval:fixture().approval},combined),/DENIED/);
});


test('runtime rechecks reviewed profile before network and treats denied restart as fatal',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'tala-start-review-'));
 try{
  assert.equal(await verifyReviewedRuntimeStart({env:{},directory}),null);
  for(const flag of ['TALA_TELEGRAM_CONFIGURED_CHECKOUT_APPROVAL','TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL','TALA_TELEGRAM_NATIVE_FOOD_APPROVAL','TALA_HOSTED_NATIVE_DELIVERY_LINK_APPROVAL','TELEGRAM_INDEPENDENT_OPERATOR_KEY','TELEGRAM_INDEPENDENT_OPERATOR_MANIFEST_SHA256','TELEGRAM_INDEPENDENT_OPERATOR_TOTP_KEY','TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL','TALA_TELEGRAM_INDEPENDENT_OPERATOR_LOGIN_APPROVAL','TALA_TELEGRAM_INDEPENDENT_OPERATOR_ENROLL_APPROVAL']){
   const env={[flag]:'requested'};
   assert.equal(requiresReviewedPrivateStart(env),true);
   await assert.rejects(verifyReviewedRuntimeStart({env,directory}),/TELEGRAM_PRIVATE_START_REVIEW_REQUIRED/);
  }
  // Direct process launch with no bot token or reviewed config: the gate must
  // stop it before parseConfig and before any network operation.
  const child=spawnSync(process.execPath,['scripts/telegram-bot-runtime.mjs'],{cwd:new URL('..',import.meta.url),env:{PATH:process.env.PATH,HOME:directory,TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:'requested'},encoding:'utf8',timeout:10000});
  assert.ifError(child.error);assert.equal(child.status,78,child.stderr);
  assert.match(child.stderr,/TELEGRAM_RUNTIME_STOPPED TELEGRAM_PRIVATE_START_REVIEW_REQUIRED/);
  assert.doesNotMatch(child.stdout,/TELEGRAM_PRIVATE_PILOT=READY/);
 }finally{await rm(directory,{recursive:true,force:true});}
});
