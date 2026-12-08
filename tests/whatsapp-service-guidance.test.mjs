import test from 'node:test';
import assert from 'node:assert/strict';
import {serviceTopic,serviceReply} from '../src/modules/whatsapp/service-guidance.ts';
import {prepareContextReply} from '../src/modules/whatsapp/conversation.ts';
const m=text=>({text,sender:'5212345678901',providerId:'wamid.test',timestamp:'1796660000'});
test('grounded policy and support questions work in all spaces',()=>{
 for(const [text,space,topic] of [
 ['¿Cuánto cobran de comisión a mi restaurante?',null,'merchant_fee'],
 ['¿Cuánto me cobran?','merchant','merchant_fee'],
 ['¿Qué necesito para afiliar mi negocio?',null,'merchant_setup'],
 ['¿Cómo puedo ser repartidor?',null,'driver_setup'],
 ['¿Cuánto ganaría?','driver','driver_earnings'],
 ['¿Cuál es la tarifa de servicio?',null,'customer_fee'],
 ['¿Aceptan efectivo?',null,'payment_methods'],
 ['Mi pedido no llega','customer','late_order'],
 ['Me enviaron un pedido incompleto','customer','wrong_order'],
 ['Me cobraron dos veces',null,'refund'],
 ['Quiero hablar con una persona',null,'human_help'],
 ['Soy alérgico a la cebolla',null,'food_safety'],
 ['No me entiendes',null,'frustration']
 ])assert.equal(serviceTopic(m(text),space),topic,text);
 assert.equal(serviceTopic(m('Quiero dos tacos')),null);
 assert.equal(serviceTopic({...m('reembolso'),kind:'button'}),null);
 assert.match(serviceReply('merchant_fee').body,/17%/);
 assert.match(serviceReply('customer_fee').body,/7%.*25/);
 assert.match(serviceReply('human_help').body,/no tengo un canal humano conectado/);
 assert.match(serviceReply('refund').body,/no realiza pagos ni reembolsos reales/);
});
test('guidance precedes model and navigation, retains topic, performs no operational mutations',async()=>{
 const calls=[],db={query:async(sql,args)=>{
  calls.push(sql);
  if(sql.startsWith('SELECT pg_advisory'))return {rows:[]};
  if(sql.startsWith('SELECT topic'))return {rows:[{topic:'catalog',last_provider_second:'1796659999',last_message_hash:'old',active:true}]};
  if(sql.startsWith('INSERT INTO tala_whatsapp_v2.conversations')){assert.equal(args[1],'catalog');return {rowCount:1};}
  throw Error('unexpected query '+sql);
 }};
 const reply=await prepareContextReply(db,{inboxKey:Buffer.alloc(32,1),serviceGuidanceEnabled:true,conversationalUx:true,botNavigationEnabled:true},'new',m('Mi pedido no llega'),{priorHash:'old',suggestion:{kind:'command',command:'buscar tacos'}});
 assert.match(reply.body,/esperar tu comida/);assert.equal(calls.length,3);
});
