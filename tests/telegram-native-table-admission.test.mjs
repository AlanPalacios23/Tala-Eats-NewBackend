import test from 'node:test';
import assert from 'node:assert/strict';
import {createNativeTableChat,tableChatIntent} from '../src/modules/telegram/native-table-chat.mjs';
test('reviewed table chat requires independent staff code rather than self-confirming QR',async()=>{
 const qr='t1_'+'a'.repeat(43),code='0123456789abcdef';
 let now=1000;const joins=[];
 const chat=createNativeTableChat({allowed:new Set(['12345','54321']),clock:()=>now,
 registration:{withCustomer:async(update,work)=>work('customer-'+update.message.from.id)},
 tables:{previewTable:async()=>({label:'Mesa LAB',sessionId:'visit-1',requiresAdmissionCode:true}),
 joinSession:async(token,input)=>{joins.push({token,...input});if(input.admissionCode!==code)throw Error('DINE_IN_ADMISSION_REQUIRED');return {joined:true};}}});
 const update=(text,id=12345)=>({message:{text,from:{id,is_bot:false},chat:{id,type:'private'}}});
 const prompt=await chat.handle(update('/start '+qr));
 assert.match(prompt.text,/Pide al personal/);assert.ok(!JSON.stringify(prompt).includes(code));
 await chat.handle(update('Confirmar mesa deadbeef'));assert.equal(joins.length,0);
 await chat.handle(update('Código de mesa '+code,54321));assert.equal(joins.length,0);
 await chat.handle(update('Código de mesa ffffffffffffffff'));assert.equal(joins.length,1);
 assert.match((await chat.handle(update('Código de mesa '+code))).text,/Ya estás en tu mesa/);
 assert.equal(joins[1].admissionCode,code);assert.equal(joins[1].confirmedSessionId,'visit-1');
 await chat.handle(update('Código de mesa '+code));assert.equal(joins.length,2);
 await chat.handle(update('/start '+qr));now+=120001;
 await chat.handle(update('Código de mesa '+code));assert.equal(joins.length,2);
 assert.equal(tableChatIntent('Código de mesa 1234'),null);
});
