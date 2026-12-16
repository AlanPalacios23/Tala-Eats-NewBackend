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

test('shared Food + Menu profile requires complete reviewed isolated configuration and redacts secrets',async()=>{
 const {FOOD_MENU_FLAGS,FOOD_MENU_DATABASES}=await import('../scripts/telegram-menu-digital-config.mjs');
 const base=fixture(),env={...base,...FOOD_MENU_FLAGS,...Object.fromEntries(Object.entries(FOOD_MENU_DATABASES).map(([k,db])=>[k,'postgresql://tala_telegram_lab:fixture@127.0.0.1:15465/'+db])),TELEGRAM_NATIVE_FOOD_REVIEW_KEY:'d'.repeat(64),TELEGRAM_NATIVE_FOOD_LOCATION_KEY:'e'.repeat(64),TELEGRAM_NATIVE_FOOD_DELIVERY_REVIEW_KEY:'f'.repeat(64),TELEGRAM_NATIVE_DELIVERY_ANALYTICS_ORDERS_KEY:'1'.repeat(64),TELEGRAM_NATIVE_DELIVERY_ANALYTICS_LOGISTICS_KEY:'2'.repeat(64),TELEGRAM_NATIVE_DELIVERY_ANALYTICS_PAYMENTS_KEY:'3'.repeat(64),TELEGRAM_NATIVE_DELIVERY_ANALYTICS_KID:'lab-key',TELEGRAM_NATIVE_DELIVERY_DISPATCH_DRIVER_IDS:'11111111-1111-4111-8111-111111111111',TELEGRAM_NATIVE_FOOD_TARIFF_VERSION:'distance-lab-fixture',TELEGRAM_NATIVE_FOOD_TARIFF_BASE_MINOR:'2000',TELEGRAM_NATIVE_FOOD_TARIFF_PER_KM_MINOR:'500',TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS:'5000'};
 // Independent contract from the host and existing checkout/recovery adapters.
 const pickupPrerequisites={
  "TALA_TELEGRAM_CUSTOM_EVIDENCE_APPROVAL": "I_APPROVE_SYNTHETIC_CUSTOM_REVIEW_EVIDENCE_ONLY",
  "TALA_TELEGRAM_CUSTOM_CHECKOUT_APPROVAL": "I_APPROVE_SYNTHETIC_CUSTOM_CHECKOUT_REVIEW_ONLY",
  "TALA_TELEGRAM_CUSTOM_ORDER_APPROVAL": "I_APPROVE_SYNTHETIC_CUSTOM_PENDING_ORDER_ONLY",
  "TALA_HOSTED_CUSTOM_WINDOW_RECOVERY_APPROVAL": "I_APPROVE_ISOLATED_HOSTED_CUSTOM_WINDOW_RECOVERY_ONLY",
  "TALA_HOSTED_CUSTOM_COMMITTED_RECOVERY_APPROVAL": "I_APPROVE_ISOLATED_HOSTED_CUSTOM_COMMITTED_RECOVERY_ONLY",
  "TALA_TELEGRAM_NATIVE_FOOD_COMMITTED_RECOVERY_APPROVAL": "I_APPROVE_ISOLATED_NATIVE_FOOD_COMMITTED_RECOVERY_ONLY",
  "TALA_FOOD_PICKUP_LOCAL_MAINTENANCE_APPROVAL": "I_APPROVE_ISOLATED_FOOD_PICKUP_LOCAL_MAINTENANCE_ONLY",
  "TALA_HOSTED_CUSTOM_PREORDER_EXPIRY_APPROVAL": "I_APPROVE_ISOLATED_HOSTED_CUSTOM_PREORDER_EXPIRY_ONLY",
  "TALA_TELEGRAM_CUSTOM_UNPAID_CANCEL_APPROVAL": "I_APPROVE_SYNTHETIC_UNISSUED_CUSTOM_CANCEL_ONLY",
  "TALA_TELEGRAM_NATIVE_FOOD_NONISSUANCE_APPROVAL": "I_APPROVE_ISOLATED_NATIVE_FOOD_NONISSUANCE_ONLY"
};
 for(const [key,expected] of Object.entries(pickupPrerequisites)){
  assert.equal(FOOD_MENU_FLAGS[key],expected,key);
  for(const value of [undefined,'incorrect-approval']){
   const candidate={...env};if(value===undefined)delete candidate[key];else candidate[key]=value;
   const check=inspectMenuDigitalConfig(candidate);assert.equal(check.ready,false,key);
   assert.equal(check.checks.find(x=>x.key===key)?.status,value===undefined?'MISSING':'INVALID',key);
  }
  assert.ok(!Object.hasOwn(MENU_DIGITAL_FLAGS,key),key);
 }
 const result=inspectMenuDigitalConfig(env);assert.equal(result.profile,'food-menu-private-test');assert.equal(result.ready,true,JSON.stringify(result.checks.filter(x=>x.status!=='MATCH')));assert.equal(result.commercialReady,false);
 for(const key of [...Object.keys(FOOD_MENU_FLAGS),...Object.keys(FOOD_MENU_DATABASES)]){const partial={...env};delete partial[key];assert.equal(inspectMenuDigitalConfig(partial).ready,false,key);}
 for(const patch of [{TELEGRAM_NATIVE_FOOD_LOCATIONS_DB_URL:'postgresql://tala_telegram_lab:fixture@127.0.0.1:15445/tala_locations_v2_test'},{TELEGRAM_NATIVE_DELIVERY_ANALYTICS_PAYMENTS_KEY:env.TELEGRAM_NATIVE_DELIVERY_ANALYTICS_ORDERS_KEY},{TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS:'999999'},{TELEGRAM_NATIVE_DELIVERY_DISPATCH_DRIVER_IDS:'invalid'},{CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'true'}])assert.equal(inspectMenuDigitalConfig({...env,...patch}).ready,false);
 for(const key of ['TELEGRAM_NATIVE_FOOD_REVIEW_KEY','TELEGRAM_NATIVE_DELIVERY_ANALYTICS_PAYMENTS_KEY','TELEGRAM_NATIVE_FOOD_LOCATIONS_DB_URL'])assert.ok(!JSON.stringify(result).includes(env[key]));
 assert.equal(inspectMenuDigitalConfig({...base,TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:FOOD_MENU_FLAGS.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL}).ready,false);
 assert.equal(inspectMenuDigitalConfig(base).ready,true);
});

 test('any isolated operator configuration selects the shared reviewed profile and fails closed',async()=>{
 const {isFoodMenuProfile,requiresReviewedPrivateStart}=await import('../scripts/telegram-menu-digital-config.mjs');
 const keys=['TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL','TALA_TELEGRAM_INDEPENDENT_OPERATOR_LOGIN_APPROVAL','TALA_TELEGRAM_INDEPENDENT_OPERATOR_ENROLL_APPROVAL','TELEGRAM_INDEPENDENT_OPERATOR_TOTP_KEY','TELEGRAM_INDEPENDENT_OPERATOR_KEY','TELEGRAM_INDEPENDENT_OPERATOR_MANIFEST_SHA256'];
 for(const key of keys){
  const value='a'.repeat(64),isolated={[key]:value};
  assert.equal(isFoodMenuProfile(isolated),true,key);
  assert.equal(requiresReviewedPrivateStart(isolated),true,key);
  const report=inspectMenuDigitalConfig({...fixture(),...isolated});
  assert.equal(report.profile,'food-menu-private-test',key);
  assert.equal(report.ready,false,key);
  assert.equal(report.commercialReady,false,key);
  assert.ok(!JSON.stringify(report).includes(value),key);
 }
 assert.equal(isFoodMenuProfile(fixture()),false);
 assert.equal(inspectMenuDigitalConfig(fixture()).ready,true);
 });
