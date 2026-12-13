import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Pool} from 'pg';
import {digitalPickupHeldEnabled,recordCompletedDigitalPickupHeldLab} from '../adapters/completed-digital-pickup-finance-lab.js';
const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_FINANCE_APPROVAL:'I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY',TALA_TELEGRAM_PICKUP_HELD_APPROVAL:'I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_HELD_ONLY'};
const blocked=['CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','CORE_V2_INTEGRATION_PAYOUTS_ENABLED','CORE_V2_WRITES_ENABLED','CORE_V2_INTEGRATION_WRITES_ENABLED','STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET','DATABASE_URL'];
const id='a1111111-1111-4111-8111-111111111111';
const host={authenticated:true,canRecordHeldFinance:true};
async function isolated(run:()=>Promise<void>){
 const keys=[...Object.keys(env),...blocked],before=keys.map(k=>[k,process.env[k]] as const);
 try{for(const k of blocked)delete process.env[k];Object.assign(process.env,env);await run();}
 finally{for(const [k,v] of before)if(v===undefined)delete process.env[k];else process.env[k]=v;}
}
test('pickup held denies missing approval, unsafe flags and untrusted host before DB access',async()=>isolated(async()=>{
 let calls=0;
 const p={query:async()=>{calls++;throw Error('unexpected database access');}} as unknown as Pool;
 const c={ordersPool:p,integrationPool:p,restaurantsPool:p,paymentsPool:p,financePool:p};
 assert.equal(digitalPickupHeldEnabled(),true);
 await assert.rejects(recordCompletedDigitalPickupHeldLab(c,{authenticated:true},id),/M11_PICKUP_HELD_DISABLED/);
 delete process.env.TALA_TELEGRAM_PICKUP_HELD_APPROVAL;
 await assert.rejects(recordCompletedDigitalPickupHeldLab(c,host,id),/M11_PICKUP_HELD_DISABLED/);
 process.env.TALA_TELEGRAM_PICKUP_HELD_APPROVAL=env.TALA_TELEGRAM_PICKUP_HELD_APPROVAL;
 for(const flag of blocked){
  process.env[flag]='true';
  await assert.rejects(recordCompletedDigitalPickupHeldLab(c,host,id),/M11_PICKUP_HELD_DISABLED/);
  delete process.env[flag];
 }
 assert.equal(calls,0);
}));
test('pickup held rejects non-local or wrong database before evidence or posting',async()=>isolated(async()=>{
 for(const row of [{db:'tala_core_v2',local:true},{db:'tala_core_v2_test',local:false}]){
  let calls=0;
  const p={query:async()=>{calls++;return {rows:[row]};}} as unknown as Pool;
  const c={ordersPool:p,integrationPool:p,restaurantsPool:p,paymentsPool:p,financePool:p};
  await assert.rejects(recordCompletedDigitalPickupHeldLab(c,host,id),/M11_LAB_ONLY/);
  assert.equal(calls,1);
 }
}));
