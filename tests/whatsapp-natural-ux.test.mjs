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
