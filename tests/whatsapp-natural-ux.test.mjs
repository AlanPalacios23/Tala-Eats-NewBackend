import test from 'node:test';
import assert from 'node:assert/strict';
import {navigateBot} from '../src/modules/whatsapp/bot-navigation.ts';
import {buildReplyPayload,foodButtonId} from '../src/modules/whatsapp/replies.ts';
import {foodCommand} from '../src/modules/whatsapp/food-catalog.ts';
const m=(text,kind)=>({sender:'5212345678901',providerId:'wamid.test',timestamp:'1796660000',text,...(kind?{kind}:{})});
test('guest starts food exploration without compulsory role selection',()=>{
 const r=navigateBot(null,m('Hola, quiero tacos'),true);
 assert.equal(r.space,'customer');assert.equal(r.message.text,'quiero tacos');
 assert.equal(navigateBot(null,m('food.catalog','button'),true).space,'customer');
 assert.equal(navigateBot(null,m('quiero afiliar mi restaurante'),true).space,'merchant');
 assert.equal(navigateBot(null,m('quiero ser repartidor'),true).space,'driver');
 assert.equal(navigateBot('driver',m('quiero tacos'),true).space,'driver');
});
test('opaque one-time action IDs validate and route without exposing typed codes',()=>{
 assert.ok(foodButtonId.test('food.accept_'+'a'.repeat(24)));
 assert.ok(foodButtonId.test('food.review_'+'b'.repeat(16)));
 assert.ok(!foodButtonId.test('food.accept_a'));
 assert.equal(foodCommand(m('food.review_'+'b'.repeat(16),'button'),'catalog').code,'b'.repeat(16));
 assert.equal(buildReplyPayload(m('').sender,{type:'buttons',body:'Confirmar',buttons:[{id:'food.accept_'+'a'.repeat(24),title:'Agregar'}]}).type,'interactive');
});

import {naturalFoodIntent} from '../src/modules/whatsapp/intelligence.ts';
import {parseCartProposal,prepareAiProposal} from '../src/modules/whatsapp/ai-proposals.ts';
import {registrationIntent} from '../src/modules/whatsapp/registration-interest.ts';
test('recorded WhatsApp conversation: hunger, tacos, quantity, cart and registration',async()=>{
 assert.deepEqual(naturalFoodIntent('Tengo hambre que me recomiendas ?'),{kind:'search',query:'comida'});
 assert.deepEqual(naturalFoodIntent('Quiero comer tacos'),{kind:'search',query:'tacos'});
 assert.deepEqual(naturalFoodIntent('Muéstrame mi carrito'),{kind:'cart'});
 assert.deepEqual(parseCartProposal('Quiero dos órdenes'),{quantity:2,index:null});
 assert.deepEqual(registrationIntent(m('Tengo un restaurante y quiero afiliarme')),{role:'merchant',accept:false});
 assert.deepEqual(registrationIntent(m('Quiero trabajar como repartidor')),{role:'driver',accept:false});
 for(const choices of [[],[{ref:'a',name:'Tacos',label:'Orden'},{ref:'b',name:'Quesadilla',label:'Orden'}]]){
  let queries=0;const db={query:async()=>{queries++;return {rows:[{choices,lines:[],choices_active:true,cart_active:true}]};}};
  const result=await prepareAiProposal(db,'sender',m('Quiero dos órdenes'),true);
  assert.equal(result.reply.type,'text');assert.equal(queries,1);
 }
 const calls=[],db={query:async(...args)=>{calls.push(args);return {rows:[{choices:[{ref:'a',name:'Tacos',label:'Orden'}],lines:[],choices_active:true,cart_active:true}]};}};
 const result=await prepareAiProposal(db,'sender',m('Quiero dos órdenes'),true);
 assert.equal(result.reply.type,'buttons');assert.match(result.reply.body,/2 × Tacos/);assert.equal(calls.length,2);assert.match(calls[1][0],/INSERT INTO tala_whatsapp_v2.ai_cart_proposals/);
});
