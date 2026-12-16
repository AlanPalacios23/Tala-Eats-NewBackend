import test from 'node:test';
import assert from 'node:assert/strict';
import {navigateBot,botHome} from '../src/modules/whatsapp/bot-navigation.ts';
import {buildReplyPayload} from '../src/modules/whatsapp/replies.ts';
const m=(text,kind)=>({sender:'5212345678901',providerId:'wamid.demo',timestamp:'1796660000',text,...(kind?{kind}:{})});
test('WhatsApp bot: role menu and all button payloads are valid',()=>{
 for(const role of [null,'customer','merchant','driver'])assert.equal(buildReplyPayload(m('').sender,botHome(role)).interactive.action.buttons.length,3);
 assert.equal(navigateBot(null,m('hola')).space,null);
 const selected=navigateBot(null,m('food.nav_customer','button'));
 assert.equal(selected.space,'customer');
 assert.equal(navigateBot('customer',m('food.nav_cart','button')).message.text,'carrito');
 assert.equal(navigateBot('customer',m('food.nav_delivery','button')).message.text,'entrega a domicilio');
 assert.equal(navigateBot('customer',m('quiero tacos')).message.text,'quiero tacos');
});
test('WhatsApp bot: selected space does not authorize financial or order operations',()=>{
 for(const role of ['merchant','driver']){
  assert.ok('reply' in navigateBot(role,m('confirmar carrito 1234567890123456')));
  assert.ok('reply' in navigateBot(role,m('food.catalog','button')));
  assert.ok('reply' in navigateBot(role,m('food.nav_finance','button')));
  assert.equal(navigateBot(role,m('cambiar perfil')).space,null);
 }
 assert.equal(navigateBot(null,m('food.nav_finance','button')).space,null);
 assert.equal(navigateBot('driver',m('soy cliente')).space,'customer');
});
