import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as uid} from 'node:crypto';
import pg from 'pg';
import {createCreceCouponReservationLab} from '../adapters/crece-coupon-reservation-lab.js';
import {IntegrationError} from '../src/events.js';
const url=process.env.INTEGRATION_CI_URL??'';
const deny=(code:string)=>(e:unknown)=>e instanceof IntegrationError&&e.code===code;
test('Crece coupon LAB: persistent pinned rules, atomic concurrent holds, retry and release',
 {skip:!url.includes('/tala_integration_v2_test'),timeout:60000},async()=>{
 const pool=new pg.Pool({connectionString:url,max:8});
 const storeId=uid(),draftId=uid(),owner=uid();
 try{
  const lab=createCreceCouponReservationLab(pool);
  await pool.query('INSERT INTO tala_integration_v2.crece_feature_drafts '+
   "(id,store_id,owner_id,feature_id) VALUES($1,$2,$3,'cupones')",[draftId,storeId,owner]);
  await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions '+
   '(draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',
   [draftId,uid(),owner,JSON.stringify({code:'LAB10',percentBps:1000,maxUses:2,expiresOn:'2099-01-01'})]);
  const rule=await lab.registerRule({storeId,draftId,revision:1});
  assert.equal(rule.published,false);
  assert.equal((await lab.registerRule({storeId,draftId,revision:1})).replayed,true);
  await assert.rejects(lab.registerRule({storeId:uid(),draftId,revision:1}),deny('M11_CRECE_COUPON_RULE_CONFLICT'));
  const inputs=Array.from({length:8},()=>({storeId,ruleId:rule.ruleId,checkoutRef:uid(),operationId:uid()}));
  const results=await Promise.allSettled(inputs.map(input=>lab.reserve(input)));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,2);
  assert.ok(results.filter(x=>x.status==='rejected').every(x=>x.status==='rejected'&&
   deny('M11_CRECE_COUPON_LIMIT_REACHED')(x.reason)));
  const i=results.findIndex(x=>x.status==='fulfilled');
  const first=await lab.reserve(inputs[i]!);
  assert.equal(first.replayed,true);
  assert.equal(first.status,'held');
  assert.equal(first.redeemed,false);
  await assert.rejects(lab.reserve({...inputs[i]!,checkoutRef:uid()}),deny('M11_CRECE_COUPON_OPERATION_CONFLICT'));
  await assert.rejects(lab.reserve({...inputs[i]!,storeId:uid()}),deny('M11_CRECE_COUPON_RULE_NOT_FOUND'));
  const release={storeId,ruleId:rule.ruleId,holdId:first.holdId,operationId:uid()};
  assert.equal((await lab.release(release)).status,'released');
  assert.equal((await lab.release(release)).replayed,true);
  assert.equal((await lab.reserve(inputs[i]!)).status,'released');
  const retry=await lab.reserve(inputs[results.findIndex(x=>x.status==='rejected')]!);
  assert.equal(retry.status,'held');
  assert.equal(retry.commercialReady,false);
  await assert.rejects(pool.query('DELETE FROM tala_integration_v2.crece_coupon_lab_holds WHERE id=$1',[first.holdId]));
  // Insert an already expired synthetic hold with a consistent 15-minute lifetime.
  await pool.query('INSERT INTO tala_integration_v2.crece_coupon_lab_holds '+
   '(rule_id,checkout_ref,operation_id,created_at,expires_at) VALUES($1,$2,$3,'+
   "clock_timestamp()-interval '30 minutes',clock_timestamp()-interval '16 minutes')",
   [rule.ruleId,uid(),uid()]);
  const count=await pool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.crece_coupon_lab_holds WHERE rule_id=$1',[rule.ruleId]);
  assert.equal(count.rows[0]?.n,4);
  await assert.rejects(lab.reserve({storeId,ruleId:rule.ruleId,checkoutRef:uid(),operationId:uid()}),
   deny('M11_CRECE_COUPON_LIMIT_REACHED'));
 }finally{await pool.end();}
});
test('Crece coupon LAB factory fails closed in production',()=>{
 const original=process.env.NODE_ENV;
 try{
  process.env.NODE_ENV='production';
  assert.throws(()=>createCreceCouponReservationLab({} as pg.Pool),deny('M11_CRECE_COMMERCIAL_DISABLED'));
 }finally{if(original===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=original;}
});
