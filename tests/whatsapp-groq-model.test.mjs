import test from 'node:test';
import assert from 'node:assert/strict';
import {createGroqReadModel} from '../src/modules/whatsapp/groq-model.ts';
test('Groq model is opt-in, fixed HTTPS endpoint, read-only and never receives sender or secrets',async()=>{
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED','TALA_WHATSAPP_GROQ_APPROVAL'],old=keys.map(k=>process.env[k]);
 const m={sender:'5212345678901',providerId:'wamid.demo',timestamp:'1796660000',text:'algo bien llenador para cenar'};
 let calls=0,result={kind:'search',query:'hamburguesa'};
 const model=createGroqReadModel('gsk_synthetic_key_not_real_12345',async(url,opts)=>{calls++;assert.equal(url,'https://api.groq.com/openai/v1/chat/completions');assert.equal(opts.redirect,'error');assert.ok(!opts.body.includes(m.sender));assert.ok(!opts.body.includes(m.providerId));assert.equal(JSON.parse(opts.body).model,'openai/gpt-oss-20b');assert.ok(!opts.body.includes('gsk_'));return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(result)}}]}));});
 try{
  delete process.env.TALA_WHATSAPP_GROQ_APPROVAL;assert.equal(await model(m,'home'),null);assert.equal(calls,0);
  keys.forEach((k,i)=>process.env[k]=['test','isolated-lab','false','I_APPROVE_GROQ_SYNTHETIC_TEST_TEXT_ONLY'][i]);
  assert.equal(await model(m,'catalog'),'buscar hamburguesa');
  assert.equal(await model({...m,text:'mi tarjeta 123456'},'home'),null);
  assert.equal(await model({...m,text:'Quiero dos órdenes'},'catalog'),null);
  assert.equal(await model({...m,kind:'button'},'home'),null);
  assert.equal(calls,1);result={kind:'charge',amount:100};assert.equal(await model(m,'home'),null);
 }finally{keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];});}
});

import {modelContext,validateContextSuggestion} from '../src/modules/whatsapp/conversation-context.ts';
test('semantic memory exposes only synthetic names and quantities, not refs, notes or identity',()=>{
 const ctx=modelContext('catalog','customer',{choices_active:true,cart_active:true,choices:[{name:'Tacos al pastor DEMO',ref:'secret-ref'}],lines:[{name:'Hamburguesa DEMO',quantity:2,note:'private address'}]});
 assert.deepEqual(ctx,{topic:'catalog',space:'customer',choices:['Tacos al pastor DEMO'],cart:[{name:'Hamburguesa DEMO',quantity:2}]});
 assert.deepEqual(validateContextSuggestion({kind:'proposal',index:1,quantity:2},ctx),{kind:'command',command:'quiero 2 del primero'});
 assert.equal(validateContextSuggestion({kind:'proposal',index:2,quantity:2},ctx),null);
 assert.equal(validateContextSuggestion({kind:'proposal',index:1,quantity:11},ctx),null);
 assert.equal(validateContextSuggestion({kind:'proposal',index:1,quantity:2}, {...ctx,space:'driver'}),null);
 assert.equal(validateContextSuggestion({kind:'charge',amount:100},ctx),null);
 assert.equal(validateContextSuggestion({kind:'social',style:'thanks',text:'free text'},ctx),null);
 assert.deepEqual(validateContextSuggestion({kind:'social',style:'thanks'},ctx),{kind:'social',style:'thanks'});
 assert.deepEqual(modelContext('catalog','customer',{choices_active:true,choices:[{name:'Tacos al pastor DEMO'},{name:'Personal data'}]}).choices,[]);
 assert.deepEqual(modelContext('catalog','customer',{choices_active:false,choices:[{name:'Tacos al pastor DEMO'}]}).choices,[]);
});
