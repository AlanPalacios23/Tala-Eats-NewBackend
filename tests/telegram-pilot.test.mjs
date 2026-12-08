import test from 'node:test';
import assert from 'node:assert/strict';
import {parseUpdate,route,parseConfig,telegramApi} from '../src/modules/telegram/pilot.mjs';
const allowed=new Set(['123456789']);
const update={update_id:1,message:{chat:{id:123456789,type:'private'},from:{id:123456789},date:1700000000,text:'hola'}};
test('private tester only; rejects groups, mismatched and unauthorized identities',()=>{
 assert.equal(parseUpdate(update,allowed)?.text,'hola');
 assert.equal(parseUpdate({...update,message:{...update.message,chat:{id:123456789,type:'group'}}},allowed),null);
 assert.equal(parseUpdate(update,new Set(['987654321'])),null);
 assert.equal(parseUpdate({...update,message:{...update.message,from:{id:987654321}}},allowed),null);
});
test('callback allowlist; role and QR never grant privileges',()=>{
 const q={update_id:2,callback_query:{id:'cb',from:update.message.from,message:update.message,data:'role:merchant'}};
 assert.equal(parseUpdate(q,allowed)?.text,'role:merchant');
 assert.equal(parseUpdate({...q,callback_query:{...q.callback_query,data:'admin'}},allowed),null);
 const session={};route('/start restaurant_abc',session);assert.equal(session.source,'restaurant_abc');assert.equal(session.role,undefined);
 route('role:merchant',session);assert.equal(session.role,'merchant');assert.match(route('cuanto cobran de comision',session).text,/17%/);
});
test('existing food intents and service rules are reused without commercial claims',()=>{
 assert.match(route('se me antojan tacos').text,/catálogo/);
 assert.match(route('tarifa de servicio').text,/7%.*25/);
 assert.match(route('como pago').text,/desactivados/);
 assert.match(route('carrito').text,/no están habilitados/);
});
test('explicit approval, token and tester gate',()=>{
 const env={TALA_TELEGRAM_APPROVAL:'I_APPROVE_TELEGRAM_PRIVATE_PILOT_NO_COMMERCE',TELEGRAM_BOT_TOKEN:'123456:'+ 'x'.repeat(30),TELEGRAM_TESTER_IDS:'123456789'};
 assert.equal(parseConfig(env).allowed.size,1);
 assert.throws(()=>parseConfig({...env,TALA_TELEGRAM_APPROVAL:''}));
 assert.throws(()=>parseConfig({...env,TELEGRAM_TESTER_IDS:''}));
});
test('transport permits only pilot methods and sanitizes provider errors',async()=>{
 let calls=0;const api=telegramApi('fake',async(url,opts)=>{calls++;assert.equal(opts.redirect,'error');return new Response(JSON.stringify({ok:true,result:[]}));});
 await api('getUpdates');await assert.rejects(api('deleteWebhook'),/METHOD_DENIED/);assert.equal(calls,1);
 const bad=telegramApi('fake',async()=>new Response(JSON.stringify({ok:false,description:'private'}),{status:403}));
 await assert.rejects(bad('getMe'),/^Error: TELEGRAM_HTTP_403$/);
});

test('natural first message and roles without commands; menus only when useful',()=>{
 const s={};
 const greeting=route('¡Hola!',s);
 assert.match(greeting.text,/qué se te antoja/i);
 assert.ok(greeting.reply_markup);
 assert.equal(route('hola',s).reply_markup,undefined);
 assert.match(route('Hola, tengo un restaurante',s).text,/afiliación/);
 assert.equal(s.role,'merchant');
 const commission=route('cuanto cobran de comision',s);
 assert.match(commission.text,/17%/);
 assert.equal(commission.reply_markup,undefined);
 assert.match(route('quiero trabajar como repartidor',s).text,/requisitos/);
 assert.equal(s.role,'driver');
 assert.match(route('quiero pedir comida',s).text,/qué se te antoja/);
 assert.equal(s.role,'customer');
 assert.ok(route('cambiar perfil',s).reply_markup);
 assert.doesNotMatch(route('/unknown',s).text,/\/[a-z]+/i);
});
test('deep link is an internal entry event, first attribution is retained',()=>{
 const s={role:'driver'};
 route('/start campaign_one',s);
 route('/start campaign_two',s);
 assert.equal(s.source,'campaign_one');
 assert.equal(s.role,'driver');
 assert.match(route('buenas tardes',s).text,/entregas/);
});
