import test from 'node:test';import assert from 'node:assert/strict';
import {executeReviewedUpgrade,inspectReviewedUpgrade,inspectConnectableDatabases} from '../scripts/telegram-reviewed-upgrade.mjs';
const source='a'.repeat(40),f={path:'migrations/001_test.sql',blob:'b'.repeat(40),sha256:'c'.repeat(64)},db='tala_core_v2_test';
const manifest={source,databases:[{db,files:[f]}]},plan={candidate:source,status:'HISTORY_PLAN_REVIEWED',databases:[{db,status:'REVIEWED_PLAN_ONLY',alreadyApplied:0,createDatabase:true,pending:[f]}]};
test('guarded upgrade records only missing steps and stops on ambiguous creation',async()=>{
 let exists=false,rows=[],calls=[];
 const ops={inspect:async()=>[{db,exists,rows:[...rows]}],assertQuiescent:async()=>{},createDatabase:async()=>{calls.push('create');exists=true;},apply:async()=>{calls.push('apply');rows.push({...f,source});}};
 assert.equal((await executeReviewedUpgrade(manifest,plan,ops)).applied,1);assert.deepEqual(calls,['create','apply']);
 assert.equal((await executeReviewedUpgrade(manifest,plan,ops)).applied,0);assert.deepEqual(calls,['create','apply']);
 rows=[];await assert.rejects(executeReviewedUpgrade(manifest,plan,ops),/DENIED/);
});
test('quiescence failure prevents any writes',async()=>{
 let writes=0;await assert.rejects(executeReviewedUpgrade(manifest,plan,{inspect:async()=>[{db,exists:false,rows:[]}],assertQuiescent:async()=>{throw Error('BUSY');},createDatabase:async()=>writes++,apply:async()=>writes++}),/BUSY/);assert.equal(writes,0);
});

test('inspection and execution both reject unexpected existing or missing databases',()=>{
 assert.throws(()=>inspectReviewedUpgrade(manifest,plan,[{db,exists:true,rows:[]}]),/DENIED/);
 const prior={...plan,databases:[{...plan.databases[0],createDatabase:false}]};
 assert.throws(()=>inspectReviewedUpgrade(manifest,prior,[{db,exists:false,rows:[]}]),/DENIED/);
});

test('inventory never treats a database with connections disabled as absent',()=>{
 const other='tala_users_v2_test',names=[db,other];
 assert.deepEqual([...inspectConnectableDatabases(names,[{datname:db,datallowconn:true}])],[db]);
 assert.deepEqual([...inspectConnectableDatabases(names,[])],[]);
 for(const rows of [
  [{datname:db,datallowconn:true},{datname:other,datallowconn:false}],
  [{datname:db,datallowconn:false}],
  [{datname:db}],
  [{datname:'unknown',datallowconn:true}],
  [{datname:db,datallowconn:true},{datname:db,datallowconn:true}]
 ])assert.throws(()=>inspectConnectableDatabases(names,rows),/DENIED/);
});
