import test from 'node:test';import assert from 'node:assert/strict';
import {MENU_DIGITAL_FLAGS,MENU_DIGITAL_DATABASES} from '../scripts/telegram-menu-digital-config.mjs';
import {probeMenuDigitalNetwork} from '../scripts/telegram-menu-digital-network-preflight.mjs';
const env={...MENU_DIGITAL_FLAGS,...Object.fromEntries(Object.entries(MENU_DIGITAL_DATABASES).map(([k,db])=>[k,'postgresql://tala_telegram_lab:fixture@127.0.0.1:15465/'+db])),TELEGRAM_MEDIA_ROOT:'/fixture/private-media',TELEGRAM_NATIVE_PHONE_KEY:'a'.repeat(64),TELEGRAM_NATIVE_M4_PEPPER:'b'.repeat(64),TELEGRAM_DINE_IN_QR_KEY:'c'.repeat(64),TELEGRAM_BOT_TOKEN:'123456:synthetic_fixture_token_1234',TELEGRAM_TESTER_IDS:'123456789',TELEGRAM_CONFIGURED_STRIPE_TEST_KEY:'sk_test_fixture_secret_123',TALA_DINE_IN_STRIPE_TEST_SIGNING_SECRET:'whsec_fixture_secret_1234',TELEGRAM_CHECKOUT_RETURN_ORIGIN:'https://example.test',TALA_DINE_IN_STRIPE_TEST_PORT:'18289',TALA_DINE_IN_STAFF_PORT:'18290'};
function response(url,opts){
 const u=new URL(url);
 assert.equal(opts.redirect,'manual');assert.equal(opts.headers.Authorization,undefined);assert.equal(opts.headers['stripe-signature'],undefined);
 if(u.port==='18290')return u.pathname==='/mesa/personal'?new Response('Cocina y mesas'):u.pathname==='/mesa/personal.js'?new Response('script'):new Response(null,{status:404});
 if(u.pathname==='/checkout/resultado')return new Response('El estado aparecerá en Telegram después de verificar el pago.');
 if(u.pathname==='/checkout/cancelado')return new Response('Saliste de Stripe.');
 if(u.pathname==='/stripe/test/mesa'){assert.equal(opts.method,'POST');assert.equal(opts.body,'');return new Response(null,{status:400});}
 return new Response(null,{status:404});
}
test('private network checks are noncommercial, no signed event, and require local and public isolation',async()=>{
 const result=await probeMenuDigitalNetwork(env,response);assert.equal(result.status,'NETWORK_PROBE_PASS');assert.equal(result.checks.length,17);assert.equal(result.commercialReady,false);assert.equal(result.signedStripeTestVerified,false);
});
test('public staff exposure, redirects, unsigned webhook accepted or false positive return block',async()=>{
 for(const [path,status,body] of [['/mesa/personal',200,'panel'],['/mesa/personal.js',302,null],['/stripe/test/mesa',200,'ok'],['/checkout/resultado',200,'wrong page']]){
  const result=await probeMenuDigitalNetwork(env,(url,opts)=>new URL(url).hostname==='example.test'&&new URL(url).pathname===path?new Response(body,{status}):response(url,opts));
  assert.equal(result.status,'NETWORK_PROBE_BLOCKED',path);
 }
 await assert.rejects(probeMenuDigitalNetwork({...env,CORE_V2_WRITES_ENABLED:'true'},()=>{throw Error('must not fetch');}),/DENIED/);
});
