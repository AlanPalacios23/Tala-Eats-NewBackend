import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readCreceAdminHostConfig} from '../src/crece-admin-host-config.js';
test('Crece admin host is opt-in, rejects unsafe configuration and preserves shared M9 identity',()=>{
 const signing=randomBytes(32).toString('hex'),pseudonym=randomBytes(32).toString('hex');
 const env:Record<string,string|undefined>={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_WRITES_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_ADMIN_VIEW_APPROVAL:'I_APPROVE_LOCAL_READ_ONLY_ADMIN_LAB',TALA_ADMIN_M4_APPROVAL:'I_APPROVE_M4_PRIVILEGED_SESSION_ONLY',TALA_CRECE_ADMIN_APPROVAL:'I_APPROVE_ISOLATED_CRECE_ADMIN_ONLY'};
 env.TELEGRAM_CRECE_M9_KEY_ID='crece01';
 env.TELEGRAM_CRECE_M9_SIGNING_KEY=signing;
 env.TELEGRAM_CRECE_M9_PSEUDONYM_KEY=pseudonym;
 assert.equal(readCreceAdminHostConfig({}),null);
 const configured=readCreceAdminHostConfig(env);
 assert.ok(configured);assert.equal(configured.grantKeyId,'crece01');
 assert.deepEqual(configured.keyring.crece01,Buffer.from(signing,'hex'));
 assert.deepEqual(configured.pseudonymKey,Buffer.from(pseudonym,'hex'));
 for(const invalid of [{NODE_ENV:'production'},{CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'true'},{CORE_V2_INTEGRATION_WRITES_ENABLED:'true'},{CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'true'},{CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'true'},{CORE_V2_CRECE_PRIVATE_HTTP_ENABLED:'true'},{TALA_CRECE_ADMIN_APPROVAL:'invalid'},{TALA_ADMIN_M4_APPROVAL:undefined},{TELEGRAM_CRECE_M9_KEY_ID:'X'},{TELEGRAM_CRECE_M9_SIGNING_KEY:undefined},{TELEGRAM_CRECE_M9_PSEUDONYM_KEY:signing}]){
  assert.throws(()=>readCreceAdminHostConfig({...env,...invalid}),/M11_CRECE_ADMIN_CONFIG_DENIED/);
 }
});
