import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalReadModel} from '../src/modules/whatsapp/local-model.ts';
test('local model is opt-in, fixed loopback, read-only and never receives sender or secrets',async()=>{
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED','TALA_WHATSAPP_LOCAL_AI_APPROVAL'],old=keys.map(k=>process.env[k]);
 const m={sender:'5212345678901',providerId:'wamid.demo',timestamp:'1796660000',text:'algo bien llenador para cenar'};
 let calls=0,result={kind:'search',query:'hamburguesa'};
 const model=createLocalReadModel('demo:1b',async(url,opts)=>{calls++;assert.equal(url,'http://127.0.0.1:11434/api/chat');assert.equal(opts.redirect,'error');assert.ok(!opts.body.includes(m.sender));assert.ok(!opts.body.includes(m.providerId));return {ok:true,text:async()=>JSON.stringify({message:{content:JSON.stringify(result)}})};});
 try{
  delete process.env.TALA_WHATSAPP_LOCAL_AI_APPROVAL;assert.equal(await model(m,'home'),null);assert.equal(calls,0);
  keys.forEach((k,i)=>process.env[k]=['test','isolated-lab','false','I_APPROVE_LOCAL_TEST_INFERENCE'][i]);
  assert.equal(await model(m,'catalog'),'buscar hamburguesa');
  assert.equal(await model({...m,text:'mi tarjeta 123456'},'home'),null);
  assert.equal(await model({...m,text:'Quiero dos órdenes'},'catalog'),null);
  assert.equal(await model({...m,kind:'button'},'home'),null);
  assert.equal(calls,1);result={kind:'charge',amount:100};assert.equal(await model(m,'home'),null);
 }finally{keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];});}
});
