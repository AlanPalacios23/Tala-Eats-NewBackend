import test from 'node:test';
import assert from 'node:assert/strict';
import {createGroqAssistant,groqEnabled} from '../src/modules/telegram/conversational.mjs';
import {nativeDiscoveryHint} from '../src/modules/telegram/native-discovery-intent.mjs';
const key='gsk_'+'x'.repeat(30);
const response=(value,patch={})=>({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(value),...patch}}]});
const mock=v=>async()=>new Response(JSON.stringify(v));
test('P1.5 actual Groq adapter contract: native projection sends synthetic prompt and returns only category',async()=>{
 let calls=0;
 const assistant=createGroqAssistant(key,async(url,opts)=>{
  calls++;assert.equal(url,'https://api.groq.com/openai/v1/chat/completions');assert.equal(opts.redirect,'error');assert.equal(opts.method,'POST');
  const body=JSON.parse(opts.body);assert.equal(body.model,'openai/gpt-oss-20b');assert.equal(body.messages.length,2);assert.equal(body.messages[1].content,'Recomiendame una categoria de comida para cenar');assert.equal(body.stream,false);
  assert.ok(!JSON.stringify(body).includes(key));
  return new Response(JSON.stringify(response({intent:'search',query:'tacos'})));
 });
 assert.equal(await nativeDiscoveryHint(assistant,'dinner'),'tacos');assert.equal(calls,1);
});
test('P1.5 provider envelope rejects multiple choices, non assistant, tools, refusal, truncation and non JSON content',async()=>{
 const good=response({intent:'search',query:'tacos'});
 for(const v of [{choices:[good.choices[0],good.choices[0]]},{choices:[]},{choices:[{...good.choices[0],finish_reason:'length'}]},response({intent:'search',query:'tacos'},{role:'user'}),response({intent:'search',query:'tacos'},{tool_calls:[{}]}),response({intent:'search',query:'tacos'},{tool_calls:{}}),response({intent:'search',query:'tacos'},{function_call:{}}),response({intent:'search',query:'tacos'},{refusal:'declined'}),response({intent:'search',query:'tacos'},{content:[]}),response({intent:'search',query:'tacos'},{content:'not JSON'}),response(null),response([{intent:'search',query:'tacos'}])]){
  assert.equal(await nativeDiscoveryHint(createGroqAssistant(key,mock(v))),null);
 }
});
test('P1.5 provider errors and oversized response degrade safely without exposing body',async()=>{
 for(const fetcher of [async()=>{throw Error('synthetic network error');},async()=>new Response('error',{status:429}),async()=>new Response('error',{status:503}),async()=>new Response('x'.repeat(17000)),async()=>new Response('{"choices":')]){
  assert.equal(await nativeDiscoveryHint(createGroqAssistant(key,fetcher),'breakfast'),null);
 }
});
test('P1.5 native suggestion rejects transaction, extra keys, unknown query and style',async()=>{
 for(const v of [{intent:'cart'},{intent:'account'},{intent:'orders'},{intent:'pay'},{intent:'search',query:'inventado'},{intent:'search',query:'tacos',price:1},{style:'clarify_food'}]){
  assert.equal(await nativeDiscoveryHint(createGroqAssistant(key,mock(response(v)))),null);
 }
 assert.equal(groqEnabled({TELEGRAM_GROQ_API_KEY:key}),false);
 assert.equal(groqEnabled({TELEGRAM_GROQ_API_KEY:key,TALA_TELEGRAM_GROQ_APPROVAL:'I_APPROVE_SYNTHETIC_TELEGRAM_TEXT_ONLY'}),true);
});
