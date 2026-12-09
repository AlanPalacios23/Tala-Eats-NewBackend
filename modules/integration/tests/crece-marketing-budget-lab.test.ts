import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as uid} from 'node:crypto';
import pg from 'pg';
import {createCreceMarketingLab} from '../adapters/crece-marketing-budget-lab.js';
import {IntegrationError} from '../src/events.js';
const url=process.env.INTEGRATION_CI_URL??'';
const denied=(code:string)=>(e:unknown)=>e instanceof IntegrationError&&e.code===code;
test('marketing LAB central budget serializes cross-campaign requests, preserves simulated spend and releases holds',
 {skip:!url.includes('/tala_integration_v2_test'),timeout:60000},async()=>{
 const pool=new pg.Pool({connectionString:url,max:8});
 try{
  const lab=createCreceMarketingLab(pool),fundId=uid(),customerRef=uid();
  await lab.configureFund({fundId,budgetMinor:10000,storeCapMinor:7000,customerCapMinor:4000});
  async function campaign(storeId:string,budgetMinor:number){
   const draftId=uid(),owner=uid(),campaignId=uid();
   await pool.query('INSERT INTO tala_integration_v2.crece_feature_drafts (id,store_id,owner_id,feature_id) VALUES($1,$2,$3,$4)',[draftId,storeId,owner,'temporadas']);
   const day=(await pool.query<{day:string}>("SELECT ((clock_timestamp() AT TIME ZONE 'America/Mexico_City')::date)::text AS day")).rows[0]!.day;
   await pool.query('INSERT INTO tala_integration_v2.crece_feature_draft_versions (draft_id,operation_id,actor_id,revision,proposal) VALUES($1,$2,$3,1,$4)',
    [draftId,uid(),owner,JSON.stringify({title:'Campaña LAB',startsOn:day,endsOn:day,budgetMinor})]);
   await lab.configureCampaign({fundId,campaignId,storeId,draftId,revision:1});
   return {fundId,campaignId,storeId};
  }
  const a=await campaign(uid(),7000),b=await campaign(uid(),7000);
  const input={...a,customerRef,checkoutRef:uid(),operationId:uid(),subsidyMinor:3000};
  const first=await lab.reserve(input);
  assert.equal(first.status,'held');
  assert.equal((await lab.reserve(input)).replayed,true);
  await assert.rejects(lab.reserve({...b,customerRef,checkoutRef:uid(),operationId:uid(),subsidyMinor:2000}),denied('M11_CRECE_MARKETING_CUSTOMER_LIMIT'));
  const finish={...a,holdId:first.holdId,operationId:uid(),outcome:'simulated_spent' as const};
  assert.equal((await lab.finish(finish)).status,'simulated_spent');
  assert.equal((await lab.finish(finish)).replayed,true);
  await assert.rejects(lab.finish({...finish,operationId:uid(),outcome:'released'}),denied('M11_CRECE_MARKETING_OPERATION_CONFLICT'));
  const requests=Array.from({length:8},(_,i)=>({...(i%2===0?a:b),customerRef:uid(),checkoutRef:uid(),operationId:uid(),subsidyMinor:2000}));
  const result=await Promise.allSettled(requests.map(x=>lab.reserve(x)));
  assert.equal(result.filter(x=>x.status==='fulfilled').length,3);
  let summary=await lab.readBudget({...a,customerRef});
  assert.equal(summary.simulatedSpentMinor,'3000');
  assert.equal(summary.heldMinor,'6000');
  assert.equal(summary.remainingMinor,'1000');
  const ix=result.findIndex(x=>x.status==='fulfilled'),selected=requests[ix]!;
  await lab.finish({...selected,holdId:selected.operationId,operationId:uid(),outcome:'released'});
  summary=await lab.readBudget({...a,customerRef});
  assert.equal(summary.remainingMinor,'3000');
  assert.equal(summary.financialWrites,false);
  await assert.rejects(pool.query('DELETE FROM tala_integration_v2.crece_marketing_lab_holds WHERE id=$1',[first.holdId]));
 }finally{await pool.end();}
});
test('marketing LAB rejects production before database access',()=>{
 const original=process.env.NODE_ENV;
 try{process.env.NODE_ENV='production';assert.throws(()=>createCreceMarketingLab({} as pg.Pool),denied('M11_CRECE_COMMERCIAL_DISABLED'));}
 finally{if(original===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=original;}
});
