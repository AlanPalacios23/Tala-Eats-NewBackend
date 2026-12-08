import test from 'node:test';
import assert from 'node:assert/strict';
import {compoundTurn,joinCompoundReplies} from '../src/modules/whatsapp/compound-turn.ts';
import {recoveryReply} from '../src/modules/whatsapp/conversation-recovery.ts';
import {navigateBot} from '../src/modules/whatsapp/bot-navigation.ts';
import {prepareContextReply} from '../src/modules/whatsapp/conversation.ts';
const m=text=>({text,sender:'5212345678901',providerId:'wamid.test',timestamp:'1796660000'});
test('compound reads resolve independent public questions but not mutations',()=>{
 const p=compoundTurn(m('Muéstrame mi carrito y dime cómo pago'),'customer','catalog');
 assert.equal(p[0].message.text,'carrito');assert.equal(p[1].topic,'payment_methods');
 assert.deepEqual(compoundTurn(m('Cuál es la tarifa de servicio y aceptan efectivo'),null,'home').map(x=>x.topic),['customer_fee','payment_methods']);
 assert.equal(compoundTurn(m('Vaciar carrito y dime cómo pago'),'customer','catalog'),null);
 assert.equal(compoundTurn(m('Muéstrame mi carrito y dime cómo pago'),'merchant','catalog'),null);
 assert.equal(compoundTurn(m('Quiero tacos y quiero hamburguesas'),'customer','catalog'),null);
 assert.equal(compoundTurn(m('Tengo alergia y dime cómo pago'),'customer','catalog'),null);
});
test('combine authoritative replies without rewriting facts',()=>{
 const r=joinCompoundReplies([{type:'buttons',body:'Total: $69.55',buttons:[{id:'food.nav_review',title:'Revisar pedido'}]},{type:'text',body:'Sin pagos reales.'}]);
 assert.equal(r.body,'Total: $69.55\n\nSin pagos reales.');assert.equal(r.buttons[0].id,'food.nav_review');
 assert.equal(joinCompoundReplies([{type:'text',body:'a'},{type:'location_request',body:'b'}]),null);
});
test('explicit return to customer retains cart path, no cross-role implicit writes',()=>{
 assert.equal(navigateBot('merchant',m('Volvamos a mi carrito'),true).message.text,'carrito');
 assert.equal(navigateBot('driver',m('Ahora quiero pedir comida'),true).space,'customer');
 assert.equal(navigateBot('driver',m('quiero tacos'),true).space,'driver');
 assert.match(recoveryReply('customer',['other','clarification'],true),/carrito sigue guardado/);
 assert.match(recoveryReply('merchant',['other','clarification'],false),/afiliar/);
});
test('combined public policy reply uses no cart mutation or external model',async()=>{
 const calls=[],db={query:async(sql,args)=>{
  calls.push(sql);
  if(sql.startsWith('SELECT pg_advisory'))return {rows:[]};
  if(sql.startsWith('SELECT topic'))return {rows:[]};
  if(sql.startsWith('SELECT selected_space'))return {rows:[]};
  if(sql.startsWith('INSERT INTO tala_whatsapp_v2.conversations'))return {rowCount:1};
  throw Error('unexpected '+sql);
 }};
 const r=await prepareContextReply(db,{inboxKey:Buffer.alloc(32,1),conversationalUx:true,advancedTurnsEnabled:true,foodCatalog:{}},'hash',m('Cuál es la tarifa de servicio y aceptan efectivo'));
 assert.match(r.body,/7%/);assert.match(r.body,/Stripe/);assert.equal(calls.length,4);
});

test('unresolved guest and professional turns are marked for adaptive recovery',()=>{
 assert.equal(navigateBot(null,m('eso no era lo que buscaba'),true).unresolved,true);
 assert.equal(navigateBot(null,m('hola'),true).unresolved,false);
 assert.equal(navigateBot('merchant',m('no era eso'),true).unresolved,true);
 assert.notEqual(recoveryReply('customer',['other','clarification'],true),recoveryReply('customer',['other','clarification','other'],true));
});
