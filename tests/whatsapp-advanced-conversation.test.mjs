import test from 'node:test';
import assert from 'node:assert/strict';
import {validEvents,eventFor,recordSemanticEvent} from '../src/modules/whatsapp/semantic-memory.ts';
import {modelContext} from '../src/modules/whatsapp/conversation-context.ts';
import {createMetaPresence} from '../src/modules/whatsapp/meta-presence.ts';
import {resilientGroqFetch} from '../src/modules/whatsapp/groq-resilience.ts';
test('semantic history bounded to reviewed enums and latest eight events',async()=>{
 let events=['private address','discovery',...Array(8).fill('cart')];
 const db={query:async(sql,args)=>{assert.equal(args[0],'sender');if(sql.startsWith('SELECT'))return {rows:[{events}]};events=JSON.parse(args[1]);return {rowCount:1};}};
 await recordSemanticEvent(db,'sender','support');assert.equal(events.length,8);assert.equal(events.at(-1),'support');
 assert.deepEqual(validEvents(['private name','cart']),['cart']);
 assert.deepEqual(modelContext('catalog','customer',{},['cart','private data']).recent,['cart']);
 assert.equal(eventFor('batch_propose',false,false,false,false,false),'selection');
});
test('typing request scoped to verified pilot recipient and fresh message; failures nonfatal',async()=>{
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED','TALA_WHATSAPP_SMOKE_APPROVAL'],old=keys.map(k=>process.env[k]);
 const m={sender:'5212345678901',providerId:'wamid.test',timestamp:String(Math.floor(Date.now()/1000)),text:'private message'};
 let calls=0,ok=true;
 const p=createMetaPresence({phoneNumberId:'12345678901',graphVersion:'v25.0',recipient:m.sender,token:'synthetic_token_123456789',expiresAt:Date.now()+60000},async(url,o)=>{
  calls++;assert.equal(url,'https://graph.facebook.com/v25.0/12345678901/messages');assert.equal(o.redirect,'error');
  assert.deepEqual(JSON.parse(o.body),{messaging_product:'whatsapp',status:'read',message_id:m.providerId,typing_indicator:{type:'text'}});return new Response(JSON.stringify({success:ok}));
 });
 try{delete process.env.TALA_WHATSAPP_SMOKE_APPROVAL;assert.equal(await p(m),false);keys.forEach((k,i)=>process.env[k]=['test','isolated-lab','false','I_APPROVE_TEST_NUMBER_ONLY_NO_COMMERCE'][i]);assert.equal(await p({...m,sender:'5210000000000'}),false);assert.equal(await p({...m,timestamp:'1000000000'}),false);assert.equal(await p(m),true);ok=false;assert.equal(await p(m),false);assert.equal(calls,2);}
 finally{keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];});}
});
test('provider cooldown on rate limits avoids repeated requests and recovers',async()=>{
 let now=0,calls=0,status=429;const f=resilientGroqFetch(async()=>{calls++;return new Response('{}',{status});},()=>now,30000);
 assert.equal((await f('https://api.groq.com')).status,429);await assert.rejects(f('https://api.groq.com'),/GROQ_COOLDOWN/);assert.equal(calls,1);
 now=30001;status=200;assert.equal((await f('https://api.groq.com')).status,200);assert.equal(calls,2);
});
