import test from 'node:test';
import assert from 'node:assert/strict';
import {registrationIntent,registrationInterest} from '../src/modules/whatsapp/registration-interest.ts';
const m=(text,kind)=>({sender:'5212345678901',providerId:'wamid.demo',timestamp:'1796660000',text,...(kind?{kind}:{})});
test('registration interest requires explicit button; only stores pending interest, never identity or role',async()=>{
 const calls=[],db={query:async(...args)=>{calls.push(args);return {rowCount:1};}};
 const offer=await registrationInterest(db,'a'.repeat(64),m('quiero afiliar mi restaurante'));
 assert.equal(offer.type,'buttons');assert.equal(calls.length,0);
 assert.deepEqual(registrationIntent(m('food.reg_interest_merchant','button')),{role:'merchant',accept:true});
 await registrationInterest(db,'a'.repeat(64),m('food.reg_interest_merchant','button'));
 assert.equal(calls.length,1);assert.match(calls[0][0],/registration_interest/);assert.deepEqual(calls[0][1],['a'.repeat(64),'merchant']);
 assert.equal(registrationIntent(m('food.reg_interest_merchant')),null);
});
