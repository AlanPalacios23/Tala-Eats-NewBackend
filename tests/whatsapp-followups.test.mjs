import test from 'node:test';
import assert from 'node:assert/strict';
import {interpretFollowup} from '../src/modules/whatsapp/followups.ts';
import {prepareAiProposal} from '../src/modules/whatsapp/ai-proposals.ts';
const names=['Tacos al pastor DEMO','Hamburguesa DEMO'];
const m=text=>({text,sender:'5212345678901',providerId:'wamid.fixture',timestamp:'1796660000'});
test('natural quantities, choices and corrections without commands',()=>{
 assert.deepEqual(interpretFollowup('Dos porfa',names),{kind:'quantity',quantity:2,correction:false});
 assert.deepEqual(interpretFollowup('Mejor tres',names),{kind:'quantity',quantity:3,correction:true});
 assert.deepEqual(interpretFollowup('Los tacos',names),{kind:'choice',index:0,quantity:null});
 assert.deepEqual(interpretFollowup('Dos órdenes de tacos',names),{kind:'choice',index:0,quantity:2});
 assert.deepEqual(interpretFollowup('La segunda',names),{kind:'choice',index:1,quantity:null});
 assert.equal(interpretFollowup('tacos',['Tacos al pastor DEMO','Tacos de asada DEMO']),null);
 assert.equal(interpretFollowup('paga 2',names),null);
});
test('multi-turn pending proposal can be corrected or rejected without changing cart',async()=>{
 const choices=names.map((name,i)=>({name,label:'Orden',ref:i?'bbbbbbbb':'aaaaaaaa'})),lines=[];
 let pending=null,proofs=[],writes=0;
 const db={query:async(sql,args)=>{
  if(sql.includes('SELECT choices,lines'))return {rows:[{choices,lines,choices_active:true,cart_active:true}]};
  if(sql.startsWith('SELECT line_ref'))return {rows:pending?[{line_ref:pending}]:[]};
  if(sql.startsWith('INSERT INTO tala_whatsapp_v2.ai_cart_proposals')){pending=args[3];proofs.push(args[1]);writes++;return {rowCount:1};}
  if(sql.startsWith('UPDATE tala_whatsapp_v2.ai_cart_proposals')){const count=pending?1:0;pending=null;return {rowCount:count,rows:[]};}
  throw Error('unexpected query '+sql);
 }};
 const first=await prepareAiProposal(db,'sender',m('Los tacos'),true);assert.match(first.reply.body,/1 × Tacos/);
 const second=await prepareAiProposal(db,'sender',m('Dos porfa'),true);assert.match(second.reply.body,/2 × Tacos/);
 const third=await prepareAiProposal(db,'sender',m('Mejor tres'),true);assert.match(third.reply.body,/3 × Tacos/);
 assert.equal(new Set(proofs).size,3);assert.equal(writes,3);assert.deepEqual(lines,[]);
 const declined=await prepareAiProposal(db,'sender',m('Mejor no'),true);assert.match(declined.reply.body,/carrito sigue igual/);
 assert.equal(pending,null);assert.deepEqual(lines,[]);
 const ambiguous=await prepareAiProposal(db,'sender',m('Dos porfa'),true);assert.match(ambiguous.reply.body,/cuál de las opciones/);assert.equal(writes,3);
});
