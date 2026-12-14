import test from 'node:test';
import assert from 'node:assert/strict';
import {MENU_DIGITAL_FLAGS,MENU_DIGITAL_DATABASES,inspectMenuDigitalConfig} from '../scripts/telegram-menu-digital-config.mjs';
function fixture(){return {...MENU_DIGITAL_FLAGS,...Object.fromEntries(Object.entries(MENU_DIGITAL_DATABASES).map(([k,db])=>[k,'postgresql://tala_telegram_lab:fixture@127.0.0.1:15465/'+db])),TELEGRAM_MEDIA_ROOT:'/fixture/private-media',TELEGRAM_NATIVE_PHONE_KEY:'a'.repeat(64),TELEGRAM_NATIVE_M4_PEPPER:'b'.repeat(64),TELEGRAM_DINE_IN_QR_KEY:'c'.repeat(64),TELEGRAM_BOT_TOKEN:'123456:synthetic_fixture_token_1234',TELEGRAM_TESTER_IDS:'123456789',TELEGRAM_CONFIGURED_STRIPE_TEST_KEY:'sk_test_fixture_secret_123',TALA_DINE_IN_STRIPE_TEST_SIGNING_SECRET:'whsec_fixture_secret_1234',TELEGRAM_CHECKOUT_RETURN_ORIGIN:'https://example.test',TALA_DINE_IN_STRIPE_TEST_PORT:'18289',TALA_DINE_IN_STAFF_PORT:'18290'};}
test('complete menu digital profile passes format checks only and never exposes secret values',()=>{const env=fixture(),result=inspectMenuDigitalConfig(env);assert.equal(result.ready,true);assert.equal(result.commercialReady,false);for(const key of ['TELEGRAM_BOT_TOKEN','TELEGRAM_CONFIGURED_STRIPE_TEST_KEY','TALA_DINE_IN_STRIPE_TEST_SIGNING_SECRET','TELEGRAM_NATIVE_PHONE_KEY'])assert.ok(!JSON.stringify(result).includes(env[key]));});
test('every required flag is fail closed, including durable inbox and commercial disable flags',()=>{for(const key of Object.keys(MENU_DIGITAL_FLAGS)){const env=fixture();delete env[key];assert.equal(inspectMenuDigitalConfig(env).ready,false,key);}});
test('wrong database, invalid TEST key, forbidden production env, duplicate testers and port collision deny',()=>{for(const patch of [{TELEGRAM_STATE_DB_URL:'postgresql://tala_telegram_lab:fixture@127.0.0.1:15445/tala_integration_v2_test'},{TELEGRAM_CONFIGURED_STRIPE_TEST_KEY:'invalid'},{DATABASE_URL:'forbidden'},{TELEGRAM_TESTER_IDS:'123,123'},{TELEGRAM_MINIAPP_PORT:'18289'},{TALA_DINE_IN_STAFF_PORT:'18289'},{TALA_DINE_IN_STAFF_PORT:'15445'},{TALA_DINE_IN_STAFF_PORT:''},{TELEGRAM_CHECKOUT_RETURN_ORIGIN:'http://example.test'}])assert.equal(inspectMenuDigitalConfig({...fixture(),...patch}).ready,false);});

test('optional Mini App configuration uses the runtime default port and rejects malformed or protected ports',()=>{
 const url='https://example.test/telegram/';
 for(const patch of [
  {TELEGRAM_MINIAPP_URL:url,TALA_DINE_IN_STRIPE_TEST_PORT:'18288'},
  {TELEGRAM_MINIAPP_URL:url,TALA_DINE_IN_STAFF_PORT:'18288'},
  {TELEGRAM_MINIAPP_URL:url,TELEGRAM_MINIAPP_PORT:'18289'},
  {TELEGRAM_MINIAPP_URL:url,TELEGRAM_MINIAPP_PORT:'15465'},
  {TELEGRAM_MINIAPP_URL:url,TELEGRAM_MINIAPP_PORT:'NaN'},
  {TELEGRAM_MINIAPP_URL:url,TELEGRAM_MINIAPP_PORT:'65536'},
  {TELEGRAM_MINIAPP_URL:'http://example.test/telegram/'},
  {TELEGRAM_MINIAPP_PORT:'18288'}
 ])assert.equal(inspectMenuDigitalConfig({...fixture(),...patch}).ready,false,JSON.stringify(patch));
 for(const patch of [{},{TELEGRAM_MINIAPP_URL:url},{TELEGRAM_MINIAPP_URL:url,TELEGRAM_MINIAPP_PORT:'18300'}])assert.equal(inspectMenuDigitalConfig({...fixture(),...patch}).ready,true);
});
