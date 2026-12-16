import test from 'node:test';
import assert from 'node:assert/strict';
import {createNativeTableChat,tableChatIntent} from '../src/modules/telegram/native-table-chat.mjs';
test('reviewed table chat self-service confirmation keeps admission proof host-only',async()=>{
 const qr='t1_'+'a'.repeat(43),proof='1730000000000.'+'b'.repeat(64),operationId='11111111-1111-4111-8111-111111111111';
 let now=1000;const joins=[];
 const chat=createNativeTableChat({allowed:new Set(['12345','54321']),clock:()=>now,
 registration:{withCustomer:async(update,work)=>work('customer-'+update.message.from.id)},
 tables:{previewTable:async()=>({label:'Mesa LAB',sessionId:'visit-1',admissionProof:proof,admissionOperationId:operationId}),
 joinSession:async(token,input)=>{joins.push({token,...input});return {joined:true};}}});
 const update=(text,id=12345)=>({message:{text,from:{id,is_bot:false},chat:{id,type:'private'}}});
 const prompt=await chat.handle(update('/start '+qr));
 assert.match(prompt.text,/Confirma/);assert.ok(!JSON.stringify(prompt).includes(proof));
 const confirm=prompt.reply_markup.keyboard[0][0].text;
 await chat.handle(update(confirm,54321));assert.equal(joins.length,0);
 await chat.handle(update('Confirmar mesa ffffffff'.replace(/ffffffff$/,confirm.endsWith('ffffffff')?'00000000':'ffffffff')));assert.equal(joins.length,0);
 assert.match((await chat.handle(update(confirm))).text,/Ya estás en tu mesa/);
 assert.equal(joins[0].admissionProof,proof);assert.equal(joins[0].operationId,operationId);assert.equal(joins[0].confirmedSessionId,'visit-1');
 await chat.handle(update(confirm));assert.equal(joins.length,1);
 const next=await chat.handle(update('/start '+qr));now+=120001;
 await chat.handle(update(next.reply_markup.keyboard[0][0].text));assert.equal(joins.length,1);
 assert.equal(tableChatIntent('Código de mesa 0123456789abcdef'),null);
});
