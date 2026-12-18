import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectA0,readPrivateConfig} from '../scripts/crece-commercial-a0-preflight.mjs';

function fixture(){
 const sha='a'.repeat(40);
 const facts={expectedSha:sha,head:sha,descendsFromBaseline:true,cleanSource:true,rootEnvAbsent:true,kali:true,nodeMajor:24,privateConfig:true};
 const env={
  NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',
  CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',
  CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',
  CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',
  TALA_TELEGRAM_CRECE_OWNER_APPROVAL:'I_APPROVE_ISOLATED_TELEGRAM_CRECE_OWNER_ONLY',
  TALA_TELEGRAM_INDEPENDENT_OPERATOR_LOGIN_APPROVAL:'I_APPROVE_ISOLATED_EXISTING_OPERATOR_LOGIN_ONLY',
  TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL:'I_APPROVE_ISOLATED_INDEPENDENT_FOOD_OPERATOR_ONLY',
  TELEGRAM_MINIAPP_URL:'https://example.test/telegram/',
  TELEGRAM_TESTER_IDS:'123,456',
  TELEGRAM_CRECE_M9_KEY_ID:'fixture',
  TELEGRAM_CRECE_M9_SIGNING_KEY:'a'.repeat(64),
  TELEGRAM_CRECE_M9_PSEUDONYM_KEY:'b'.repeat(64),
  TELEGRAM_CONFIGURED_STRIPE_TEST_KEY:['sk','test','fixture-only'].join('_')+'0'.repeat(16)
 };
 const names={
  TELEGRAM_STATE_DB_URL:'tala_integration_v2_test',
  TELEGRAM_DEMO_USERS_DB_URL:'tala_users_v2_test',
  TELEGRAM_ORDERS_QUOTE_DB_URL:'tala_core_v2_test',
  TELEGRAM_CATALOG_DB_URL:'tala_restaurants_v2_test',
  TELEGRAM_NATIVE_FOOD_LOCATIONS_DB_URL:'tala_locations_v2_test',
  TELEGRAM_DEMO_PAYMENTS_DB_URL:'tala_payments_v2_test',
  TELEGRAM_DEMO_FINANCE_DB_URL:'tala_finance_v2_test',
  TELEGRAM_CRECE_M9_DB_URL:'tala_security_v2_test',
  TELEGRAM_NATIVE_DELIVERY_NOTIFICATIONS_DB_URL:'tala_notifications_v2_test',
  TELEGRAM_NATIVE_DELIVERY_ANALYTICS_DB_URL:'tala_analytics_v2_test'
 };
 for(const [key,name] of Object.entries(names))env[key]='postgresql://fixture:fake-value@127.0.0.1:15435/'+name;
 return {env,facts};
}
test('Crece A0 static evidence never grants commercial or operational admission',()=>{
 const input=fixture(),result=inspectA0(input);
 assert.equal(result.staticReady,true);
 assert.equal(result.admission,'BLOCKED');
 assert.equal(result.commercialActivation,false);
 assert.equal(Object.keys(result.checks).length,21);
 assert.ok(result.unverified.includes('backup-restore-on-disposable-target'));
 assert.ok(result.unverified.includes('approved-agreement'));
 const serialized=JSON.stringify(result);
 for(const value of ['fake-value',input.env.TELEGRAM_CRECE_M9_SIGNING_KEY,input.env.TELEGRAM_CONFIGURED_STRIPE_TEST_KEY,input.env.TELEGRAM_TESTER_IDS])assert.ok(!serialized.includes(value));
});
test('Crece A0 fails closed on missing, live or nonlocal configuration',()=>{
 for(const [key,value,check] of [
  ['CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED','true','isolatedFlags'],
  ['CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED',undefined,'isolatedFlags'],
  ['CORE_V2_INTEGRATION_PAYOUTS_ENABLED','true','isolatedFlags'],
  ['TELEGRAM_STATE_DB_URL','postgresql://u:p@10.0.0.1:5432/tala_integration_v2_test','tala_integration_v2_test'],
  ['TELEGRAM_STATE_DB_URL','postgresql://u:p@127.0.0.1:5432/tala_integration_v2_live','tala_integration_v2_test'],
  ['TELEGRAM_STATE_DB_URL','postgresql://u:p@127.0.0.1:5432/tala_integration_v2_test?sslmode=disable','tala_integration_v2_test'],
  ['TELEGRAM_CRECE_M9_PSEUDONYM_KEY','a'.repeat(64),'m9KeyShape'],
  ['TELEGRAM_CONFIGURED_STRIPE_TEST_KEY',['sk','live','invalid-fixture'].join('_'),'stripeTestKeyShape'],
  ['TELEGRAM_MINIAPP_URL','https://example.test/telegram/?x=1','miniappUrlShape'],
  ['TELEGRAM_TESTER_IDS','123,*','testersConfigured'],
  ['TALA_TELEGRAM_CRECE_OWNER_APPROVAL',undefined,'ownerApproval']
 ]){
  const input=fixture();input.env[key]=value;
  const report=inspectA0(input);
  assert.equal(report.checks[check],'BLOCKED',key);
  assert.equal(report.staticReady,false,key);
  assert.equal(report.admission,'BLOCKED',key);
 }
});
test('Crece A0 candidate, source, OS and permissions are mandatory',()=>{
 for(const [key,value,check] of [
  ['head','b'.repeat(40),'candidate'],['descendsFromBaseline',false,'candidate'],
  ['cleanSource',false,'cleanSource'],['rootEnvAbsent',false,'cleanSource'],
  ['kali',false,'kali'],['nodeMajor',22,'node24'],['privateConfig',false,'privateConfig']
 ]){
  const input=fixture();input.facts[key]=value;
  assert.equal(inspectA0(input).checks[check],'BLOCKED');
 }
 assert.equal(inspectA0().staticReady,false);
});
test('Crece A0 reads only private regular configuration and rejects duplicate keys',()=>{
 const root=mkdtempSync(join(tmpdir(),'crece-a0-'));
 try{
  const dir=join(root,'private');mkdirSync(dir,{mode:0o700});
  const path=join(dir,'pilot.env');writeFileSync(path,'NODE_ENV=test\n# comment\nOTHER=fixture\n',{mode:0o600});
  assert.equal(readPrivateConfig(path).NODE_ENV,'test');
  chmodSync(path,0o644);assert.throws(()=>readPrivateConfig(path),/PRIVATE_CONFIG_DENIED/);
  chmodSync(path,0o600);
  const link=join(dir,'link.env');symlinkSync(path,link);
  assert.throws(()=>readPrivateConfig(link),/PRIVATE_CONFIG_DENIED/);
  writeFileSync(path,'NODE_ENV=test\nNODE_ENV=production\n');
  assert.throws(()=>readPrivateConfig(path),/CONFIG_FORMAT_DENIED/);
  writeFileSync(path,'NODE_ENV=test\n');
  chmodSync(dir,0o755);assert.throws(()=>readPrivateConfig(path),/PRIVATE_CONFIG_DENIED/);
 }finally{rmSync(root,{recursive:true,force:true});}
});
