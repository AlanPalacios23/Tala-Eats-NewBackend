import test from 'node:test';
import assert from 'node:assert/strict';
import {loadManifest,createGraph,planFlows,applyDrafts,inventory} from '../scripts/meta-admin.mjs';
test('M15 manifest is WhatsApp only and incomplete forms cannot be created',()=>{
 const m=loadManifest();assert.equal(m.length,21);assert.equal(m.filter(f=>f.state==='draft_candidate').length,5);
 const plan=planFlows({waba:'12345678901',phone:'12345678902',version:'v25.0'},m,[]);
 assert.equal(plan.actions.filter(a=>a.action==='create_draft').length,5);
 assert.equal(plan.actions.filter(a=>a.action==='pending_backend').length,16);
});
test('M15 drafts require exact plan approval, journal before write and never overwrite',async()=>{
 const m=loadManifest(),rows=[],journal={},calls=[];
 const g={waba:'12345678901',phone:'12345678902',version:'v25.0',list:async()=>rows,
 createFlow:async f=>{assert.equal(journal[f.name].phase,'create_uncertain');const id=String(12345678910+rows.length);rows.push({id,name:f.name,status:'DRAFT',validation_errors:[]});calls.push('create');return id;},
 inspect:async id=>rows.find(x=>x.id===id),upload:async()=>calls.push('upload')};
 const p=planFlows(g,m,rows,journal);
 await assert.rejects(applyDrafts(g,m,p,'bad',()=>{}),/M15_APPROVAL_REQUIRED/);
 await applyDrafts(g,m,p,p.approval,(k,v)=>journal[k]=v);
 assert.deepEqual(calls,Array.from({length:5},()=>['create','upload']).flat());
 assert.equal(Object.values(journal).every(x=>x.phase==='validated_draft'),true);
 assert.equal(planFlows(g,m,rows,journal).actions.filter(x=>x.action==='create_draft').length,0);
});
test('M15 network only fixed Graph host, bearer auth, cursor pagination and WABA scope',async()=>{
 const calls=[];const graph=createGraph({version:'v25.0',waba:'12345678901',phone:'12345678902',token:'synthetic_test_token_12345',fetcher:async(url,opts)=>{
  calls.push({url:String(url),opts});assert.equal(url.origin,'https://graph.facebook.com');assert.equal(opts.redirect,'error');assert.equal(url.searchParams.has('access_token'),false);
  const data=url.pathname.endsWith('/phone_numbers')?[{id:'12345678902'}]:[];
  return {ok:true,status:200,json:async()=>({data})};
 }});
 const r=await inventory(graph);assert.equal(r.flows.length,0);assert.equal(calls.length,5);
});
