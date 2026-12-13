import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileJournalResume} from '../scripts/telegram-migration-resume.mjs';
const source='a'.repeat(40),file=path=>({path,blob:'b'.repeat(40),sha256:'c'.repeat(64)});
const f1=file('migrations/001_first.sql'),f2=file('migrations/002_second.sql'),f3=file('migrations/003_third.sql'),f4=file('modules/finance/migrations/001_first.sql');
const manifest={source,databases:[{db:'tala_core_v2_test',files:[f1,f2,f3]},{db:'tala_finance_v2_test',files:[f4]}]};
const plan={candidate:source,status:'HISTORY_PLAN_REVIEWED',databases:[{db:'tala_core_v2_test',status:'REVIEWED_PLAN_ONLY',alreadyApplied:1,createDatabase:false,pending:[f2,f3]},{db:'tala_finance_v2_test',status:'REVIEWED_PLAN_ONLY',alreadyApplied:0,createDatabase:true,pending:[f4]}]};
const journal=(a=[],b=[])=>[{db:'tala_core_v2_test',rows:a.map(f=>({...f,source:f.source??source}))},{db:'tala_finance_v2_test',rows:b.map(f=>({...f,source:f.source??source}))}];
test('resume derives remaining steps from an exact prefix of durable commits',()=>{
 assert.equal(reconcileJournalResume(manifest,plan,journal()).remaining,3);
 const r=reconcileJournalResume(manifest,plan,journal([f2]));assert.equal(r.remaining,2);assert.deepEqual(r.databases[0].remaining,[f3]);assert.equal(r.executionAuthorized,false);
 const complete=reconcileJournalResume(manifest,plan,journal([f1,f2,f3],[f4]));assert.equal(complete.remaining,0);assert.equal(complete.databases[1].createDatabase,false);
});
test('resume refuses stale source, unknown or altered checksum, duplicate and out of order journals',()=>{
 for(const rows of [journal([f3]),journal([f2],[f4]),journal([f2,f2]),journal([{...f2,source:'d'.repeat(40)}]),journal([{...f2,sha256:'d'.repeat(64)}]),journal([file('migrations/999_unknown.sql')])])assert.throws(()=>reconcileJournalResume(manifest,plan,rows),/DENIED/);
});
