import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cwd=fileURLToPath(new URL('../',import.meta.url));
const script=fileURLToPath(new URL('../scripts/delivery-finance-certification-lab.ts',import.meta.url));
const order='8506bfe9-bdaf-4816-ba0c-2af1e9abab37';
const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_DISPATCH_STRIPE_TEST_ENABLED:'true',TALA_TELEGRAM_OFFLINE_PAYMENT_APPROVAL:'I_APPROVE_SYNTHETIC_OFFLINE_PAYMENT_CERTIFICATION_ONLY',TALA_TELEGRAM_FINANCE_APPROVAL:'I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY',TELEGRAM_DEMO_ACCOUNT_KEY:'a'.repeat(64),TELEGRAM_STATE_DB_URL:'postgresql://tala_telegram_lab:synthetic-only@127.0.0.1:15445/tala_integration_v2_test'};
function denied(args:string[],overrides:Record<string,string>,code:string){
 const r=spawnSync(process.execPath,['--import','tsx',script,...args],{cwd,env:{PATH:process.env.PATH??'',...env,...overrides},encoding:'utf8',timeout:20000});
 assert.equal(r.status,1,r.error?.message??r.stderr);
 assert.match(r.stdout,new RegExp('ERROR_CODE='+code+'\\b'));
 assert.match(r.stdout,/DATABASE_WRITES=0/);
 assert.match(r.stdout,/COMMERCIAL_READY=false/);
 assert.doesNotMatch(r.stdout,/synthetic-only|postgresql:\/\//);
}
test('delivery certification requires explicit scope and LAB approval before connections',()=>{
 denied([],{},'INVALID_MODE');
 denied(['--run',order],{},'RUN_NOT_APPROVED');
 denied(['--list'],{NODE_ENV:'production'},'LAB_GUARD');
 denied(['--list'],{CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'true'},'UNSAFE_CONFIG');
 denied(['--list'],{CORE_V2_WRITES_ENABLED:'true'},'UNSAFE_CONFIG');
 denied(['--list'],{},'LAB_ONLY');
 denied(['--list'],{TELEGRAM_STATE_DB_URL:'postgresql://tala_telegram_lab:synthetic-only@127.0.0.1:15465/tala_integration_v2_test?options=unsafe'},'LAB_ONLY');
});
