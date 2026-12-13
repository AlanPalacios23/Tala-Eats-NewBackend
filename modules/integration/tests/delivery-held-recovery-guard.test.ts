import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cwd=fileURLToPath(new URL('../',import.meta.url));
const script=fileURLToPath(new URL('../scripts/delivery-held-recovery-lab.ts',import.meta.url));
const synthetic={
 NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_DISPATCH_STRIPE_TEST_ENABLED:'true',
 TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL:'I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY',
 TALA_TELEGRAM_FINANCE_APPROVAL:'I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY',
 TELEGRAM_DEMO_ACCOUNT_KEY:'a'.repeat(64),
 TELEGRAM_STATE_DB_URL:'postgresql://tala_telegram_lab:synthetic-only@127.0.0.1:15445/tala_integration_v2_test'
};
function denied(args:string[],overrides:Record<string,string>,reason:string){
 const result=spawnSync(process.execPath,['--import','tsx',script,...args],{
  cwd,env:{PATH:process.env.PATH??'',...synthetic,...overrides},encoding:'utf8',timeout:20000
 });
 assert.equal(result.status,1,result.error?.message??result.stderr);
 assert.match(result.stdout,new RegExp('ERROR_CODE='+reason+'\\b'));
 assert.match(result.stdout,/DATABASE_WRITES=0/);
 assert.match(result.stdout,/COMMERCIAL_READY=false/);
 assert.doesNotMatch(result.stdout,/synthetic-only|postgresql:\/\//);
}
test('delivery recovery rejects production, live and payout flags before database access',()=>{
 denied([], {NODE_ENV:'production'},'LAB_GUARD');
 denied([], {CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'true'},'UNSAFE_CONFIG');
 denied([], {CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'true'},'UNSAFE_CONFIG');
});
test('delivery recovery rejects unapproved apply, unknown mode, non-LAB port and URL options',()=>{
 denied(['--apply'],{},'APPLY_NOT_APPROVED');
 denied(['--other'],{},'INVALID_MODE');
 denied(['--preview'],{},'LAB_ONLY');
 denied(['--preview'],{TELEGRAM_STATE_DB_URL:'postgresql://tala_telegram_lab:synthetic-only@127.0.0.1:15465/tala_integration_v2_test?options=unsafe'},'LAB_ONLY');
});
