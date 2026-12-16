import test from 'node:test';
import assert from 'node:assert/strict';
import {runLabTickLoop} from '../src/lab-tick-loop.js';
test('worker loop is default-deny, bounded and drains in-flight work on shutdown',async()=>{
 const flags={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY'};
 const old=Object.fromEntries(Object.keys(flags).map(k=>[k,process.env[k]]));
 Object.assign(process.env,flags);
 try{
  const controller=new AbortController();let calls=0;
  const options={intervalMs:5000,signal:controller.signal,tick:async()=>{calls++;controller.abort();await Promise.resolve();}};
  delete process.env.TALA_WORKER_LOOP_APPROVAL;
  await assert.rejects(runLabTickLoop(options),/LOOP_DISABLED/);
  assert.equal(calls,0);
  process.env.TALA_WORKER_LOOP_APPROVAL=flags.TALA_WORKER_LOOP_APPROVAL;
  await assert.rejects(runLabTickLoop({...options,intervalMs:100}),/CONFIG_INVALID/);
  assert.deepEqual(await runLabTickLoop(options),{ticks:1,failures:0,stopped:true});
  assert.equal(calls,1);
  assert.deepEqual(await runLabTickLoop(options),{ticks:0,failures:0,stopped:true});
  const failed=new AbortController();let signalled=0;
  assert.deepEqual(await runLabTickLoop({intervalMs:5000,signal:failed.signal,tick:async()=>{failed.abort();throw Error('private');},onFailure:()=>{signalled++;}}),{ticks:0,failures:1,stopped:true});
  assert.equal(signalled,1);
 }finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
