import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as uid} from 'node:crypto';
import pg from 'pg';
import {createCreceLoyaltyLab} from '../adapters/crece-loyalty-lab.js';
import {IntegrationError} from '../src/events.js';
const url=process.env.INTEGRATION_CI_URL??'';
const deny=(code:string)=>(e:unknown)=>e instanceof IntegrationError&&e.code===code;
test('Crece loyalty synthetic ledger: consent, accrual cap, FIFO, concurrent consumption, expiry',
 {skip:!url.includes('/tala_integration_v2_test'),timeout:60000},async()=>{
 const pool=new pg.Pool({connectionString:url,max:8});
 try{
  const lab=createCreceLoyaltyLab(pool),storeId=uid(),customerRef=uid(),draftId=uid(),owner=uid();
  const account={storeId,customerRef},join={...account,draftId,revision:1};
  await pool.query('INSERT INTO tala_integration_v2.crece_feature_drafts (id,store_id,owner_id,feature_id) VALUES($1,$2,$3,$4)',[draftId,storeId,owner,'fidelidad']);
  await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions (draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',
   [draftId,uid(),owner,JSON.stringify({pointsPer100Pesos:10,maxPoints:100,expiresDays:30})]);
  const enrolled=await lab.enroll(join);
  assert.equal((await lab.enroll(join)).replayed,true);
  const purchase={...account,orderRef:uid(),operationId:uid(),paidProductsMinor:60000};
  await assert.rejects(lab.accrue(purchase),deny('M11_CRECE_LOYALTY_CONSENT_REQUIRED'));
  const consent={...account,operationId:uid(),optedIn:true};
  await lab.setConsent(consent);
  const attempts=await Promise.all(Array.from({length:6},()=>lab.accrue(purchase)));
  assert.equal(attempts.filter(x=>!x.replayed).length,1);
  assert.ok(attempts.every(x=>x.points===60));
  const second={...purchase,operationId:uid(),orderRef:uid()};
  assert.equal((await lab.accrue(second)).points,40);
  assert.equal((await lab.readBalance(account)).points,100);
  await assert.rejects(lab.accrue({...purchase,paidProductsMinor:1}),deny('M11_CRECE_LOYALTY_OPERATION_CONFLICT'));
  // Explicit older expiring credit, already expired; must never count.
  await pool.query('INSERT INTO tala_integration_v2.crece_loyalty_lab_credits (id,account_id,order_ref,paid_products_minor,points,created_at,expires_at) VALUES($1,$2,$3,50000,50,'+
   "clock_timestamp()-interval '40 days',clock_timestamp()-interval '10 days')",[uid(),enrolled.accountId,uid()]);
  assert.equal((await lab.readBalance(account)).points,100);
  const spend={...account,operationId:uid(),points:70};
  const consumed=await lab.consume(spend);
  assert.equal(consumed.rewardIssued,false);
  assert.equal((await lab.consume(spend)).replayed,true);
  const allocated=await pool.query<{credit_id:string;points:number}>('SELECT credit_id,points FROM tala_integration_v2.crece_loyalty_lab_allocations WHERE consumption_id=$1',[spend.operationId]);
  assert.equal(allocated.rows.find(x=>x.credit_id===purchase.operationId)?.points,60);
  assert.equal(allocated.rows.find(x=>x.credit_id===second.operationId)?.points,10);
  const concurrent=await Promise.allSettled(Array.from({length:5},()=>lab.consume({...account,operationId:uid(),points:20})));
  assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await lab.readBalance(account)).points,10);
  await lab.setConsent({...account,operationId:uid(),optedIn:false});
  assert.equal((await lab.setConsent(consent)).optedIn,false);
  await assert.rejects(lab.consume({...account,operationId:uid(),points:1}),deny('M11_CRECE_LOYALTY_CONSENT_REQUIRED'));
  await assert.rejects(lab.accrue({...purchase,orderRef:uid(),operationId:uid()}),deny('M11_CRECE_LOYALTY_CONSENT_REQUIRED'));
  await assert.rejects(lab.readBalance({...account,customerRef:uid()}),deny('M11_CRECE_LOYALTY_ACCOUNT_NOT_FOUND'));
  await assert.rejects(pool.query('DELETE FROM tala_integration_v2.crece_loyalty_lab_credits WHERE id=$1',[purchase.operationId]));
 }finally{await pool.end();}
});
test('Crece loyalty LAB denies production before database access',()=>{
 const old=process.env.NODE_ENV;
 try{process.env.NODE_ENV='production';assert.throws(()=>createCreceLoyaltyLab({} as pg.Pool),deny('M11_CRECE_COMMERCIAL_DISABLED'));}
 finally{if(old===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=old;}
});
