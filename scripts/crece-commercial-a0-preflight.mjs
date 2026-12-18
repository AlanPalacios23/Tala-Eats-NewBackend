/** A0 static admission only. No connections, process changes, or credential output. */
import {existsSync,lstatSync,openSync,fstatSync,readFileSync,closeSync,constants} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {parseEnv} from 'node:util';
const BASELINE='c35077e686bbb5f0f8ad8ded2e5013f4d848366c';
const dbs={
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
const uuidHex=/^[a-f0-9]{40}$/;
function dbOk(value,name){
 try{
  const url=new URL(value);
  return url.protocol==='postgresql:'&&url.hostname==='127.0.0.1'&&Number(url.port)>0&&Number(url.port)<=65535&&Boolean(url.username)&&Boolean(url.password)&&url.pathname==='/'+name&&!url.search&&!url.hash;
 }catch{return false;}
}
function httpsMiniapp(value){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&u.pathname==='/telegram/'&&/^[a-z0-9.-]+$/i.test(u.hostname)&&u.hostname.includes('.')&&u.hostname!=='127.0.0.1';}catch{return false;}
}
export function inspectA0({env={},facts={}}={}){
 const checks={};
 const check=(key,ok)=>{checks[key]=ok?'PASS':'BLOCKED';};
 check('candidate',uuidHex.test(facts.expectedSha??'')&&facts.head===facts.expectedSha&&facts.descendsFromBaseline===true);
 check('cleanSource',facts.cleanSource===true&&facts.rootEnvAbsent===true);
 check('kali',facts.kali===true);
 check('node24',facts.nodeMajor===24);
 check('privateConfig',facts.privateConfig===true);
 check('isolatedFlags',env.NODE_ENV==='test'&&env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED==='false'&&env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED==='false');
 check('ownerApproval',env.TALA_TELEGRAM_CRECE_OWNER_APPROVAL==='I_APPROVE_ISOLATED_TELEGRAM_CRECE_OWNER_ONLY'&&env.TALA_TELEGRAM_INDEPENDENT_OPERATOR_LOGIN_APPROVAL==='I_APPROVE_ISOLATED_EXISTING_OPERATOR_LOGIN_ONLY'&&env.TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL==='I_APPROVE_ISOLATED_INDEPENDENT_FOOD_OPERATOR_ONLY');
 check('miniappUrlShape',httpsMiniapp(env.TELEGRAM_MINIAPP_URL));
 check('testersConfigured',typeof env.TELEGRAM_TESTER_IDS==='string'&&/^[1-9][0-9]{0,15}(?:,[1-9][0-9]{0,15})*$/.test(env.TELEGRAM_TESTER_IDS));
 check('m9KeyShape',/^[a-zA-Z0-9_-]{1,32}$/.test(env.TELEGRAM_CRECE_M9_KEY_ID??'')&&/^[a-f0-9]{64}$/.test(env.TELEGRAM_CRECE_M9_SIGNING_KEY??'')&&/^[a-f0-9]{64}$/.test(env.TELEGRAM_CRECE_M9_PSEUDONYM_KEY??'')&&env.TELEGRAM_CRECE_M9_SIGNING_KEY!==env.TELEGRAM_CRECE_M9_PSEUDONYM_KEY);
 check('stripeTestKeyShape',typeof env.TELEGRAM_CONFIGURED_STRIPE_TEST_KEY==='string'&&env.TELEGRAM_CONFIGURED_STRIPE_TEST_KEY.startsWith('sk_'+'test_')&&env.TELEGRAM_CONFIGURED_STRIPE_TEST_KEY.length>=24);
 for(const [key,name] of Object.entries(dbs))check(name,dbOk(env[key],name));
 const staticReady=Object.values(checks).every(v=>v==='PASS');
 return {schemaVersion:1,stage:'A0',scope:'static-local-only',candidate:uuidHex.test(facts.head??'')?facts.head:null,checks,staticReady,admission:'BLOCKED',commercialActivation:false,unverified:['running-process-environment','database-identity-and-isolation','backup-restore-on-disposable-target','reviewed-operator-roster','telegram-device-and-origin','stripe-test-provider-and-webhook','approved-agreement','operator-and-release-approval']};
}
export function readPrivateConfig(path,uid=process.getuid?.()){
 const parent=lstatSync(dirname(path)),file=lstatSync(path);
 if(!parent.isDirectory()||parent.isSymbolicLink()||parent.uid!==uid||(parent.mode&0o777)!==0o700||!file.isFile()||file.isSymbolicLink()||file.uid!==uid||(file.mode&0o777)!==0o600||file.size>131072)throw Error('PRIVATE_CONFIG_DENIED');
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const stat=fstatSync(fd);
  if(stat.dev!==file.dev||stat.ino!==file.ino||stat.uid!==uid||(stat.mode&0o777)!==0o600||stat.size>131072)throw Error('PRIVATE_CONFIG_DENIED');
  const raw=readFileSync(fd,'utf8');
  // Restrict the supported format to generated single-line assignments.
  const seen=new Set();
  for(const line of raw.split(/\r?\n/)){
   if(!line.trim()||line.trimStart().startsWith('#'))continue;
   const m=/^([A-Za-z_][A-Za-z0-9_]*)=[^\r\n]*$/.exec(line);
   if(!m||seen.has(m[1]))throw Error('CONFIG_FORMAT_DENIED');
   seen.add(m[1]);
  }
  return parseEnv(raw);
 }finally{closeSync(fd);}
}
function main(){
 const args=process.argv.slice(2);
 if(args.length!==4||args[0]!=='--candidate'||!uuidHex.test(args[1])||args[2]!=='--config'||!args[3]){console.log(JSON.stringify({stage:'A0',admission:'BLOCKED',error:'ARGUMENTS_REQUIRED',commercialActivation:false}));process.exitCode=2;return;}
 const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
 const git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
 const facts={expectedSha:args[1],nodeMajor:Number(process.versions.node.split('.')[0]),privateConfig:false};
 let env={};
 try{facts.head=git('rev-parse','HEAD');facts.cleanSource=git('status','--porcelain','--untracked-files=normal')==='';facts.rootEnvAbsent=!existsSync(resolve(root,'.env'));git('merge-base','--is-ancestor',BASELINE,'HEAD');facts.descendsFromBaseline=true;}catch{}
 try{facts.kali=/^ID=(?:"kali"|kali)$/m.test(readFileSync('/etc/os-release','utf8'));}catch{}
 try{env={...readPrivateConfig(resolve(args[3])),...process.env};facts.privateConfig=true;}catch{}
 const report=inspectA0({env,facts});
 console.log(JSON.stringify(report,null,2));process.exitCode=report.staticReady?0:2;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main();
