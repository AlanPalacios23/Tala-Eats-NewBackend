/** Real PM2 policy with a synthetic worker, disposable GitHub CI only. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,realpathSync} from 'node:fs';
import {join,resolve,sep} from 'node:path';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url);
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||!process.getuid?.()||!process.env.RUNNER_TEMP||process.argv.length!==3)throw Error('PM2_REHEARSAL_CI_ONLY');
const temp=realpathSync(process.env.RUNNER_TEMP),pm2=resolve(process.argv[2]);
if(!pm2.startsWith(temp+sep)||!realpathSync(pm2).startsWith(temp+sep))throw Error('PM2_REHEARSAL_PATH');
const root=mkdtempSync(join(temp,'tala-pm2-rehearsal-')),name='tala-pm2-synthetic',state=join(root,'events.jsonl'),fixture=join(root,'worker.cjs'),config=join(root,'ecosystem.config.cjs');
const env={PATH:process.env.PATH,HOME:root,PM2_HOME:join(root,'.pm2'),LANG:'C.UTF-8',NO_COLOR:'1',PM2_SILENT:'true'};
const run=(...args)=>execFileSync(pm2,args,{env,cwd:root,encoding:'utf8',timeout:20000,maxBuffer:1024*1024});
const policy=require('../deploy/telegram-pilot.ecosystem.config.cjs').apps[0];
assert.equal(policy.instances,1);assert.deepEqual(policy.stop_exit_codes,[0,78]);
writeFileSync(fixture,"const fs=require('node:fs'); const [state,mode]=process.argv.slice(2); const append=e=>fs.appendFileSync(state,JSON.stringify(e)+'\\n'); const prior=fs.existsSync(state)?fs.readFileSync(state,'utf8').trim().split('\\n').filter(Boolean).map(JSON.parse):[]; append({event:'start',pid:process.pid}); if(mode==='fatal')process.exit(78); if(mode==='normal')process.exit(0); if(mode==='recover'&&!prior.some(e=>e.event==='start'))process.exit(1); process.on('SIGINT',()=>{append({event:'drain',pid:process.pid});process.exit(0);}); setInterval(()=>{},1000);");
const events=()=>existsSync(state)?readFileSync(state,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse):[];
const starts=()=>events().filter(e=>e.event==='start');
const info=()=>{const rows=JSON.parse(run('jlist'));assert.equal(rows.length,1);assert.equal(rows[0].name,name);return rows[0].pm2_env;};
async function until(predicate,ms){const end=Date.now()+ms;while(Date.now()<end){if(predicate())return;await delay(250);}throw Error('PM2_REHEARSAL_TIMEOUT');}
function start(mode){if(existsSync(state))rmSync(state);writeFileSync(config,'module.exports='+JSON.stringify({apps:[{...policy,name,cwd:root,script:fixture,interpreter:process.execPath,args:[state,mode],out_file:join(root,'out.log'),error_file:join(root,'error.log')}]}));run('start',config,'--only',name);}
try{
 start('recover');
 await until(()=>starts().length>=2&&info().status==='online',20000);
 assert.equal(starts().length,2);assert.notEqual(starts()[0].pid,starts()[1].pid);
 await delay(policy.restart_delay+500);
 assert.equal(starts().length,2);assert.equal(info().status,'online');
 run('stop',name);assert.equal(info().status,'stopped');assert.equal(events().filter(e=>e.event==='drain').length,1);run('delete',name);
 for(const mode of ['fatal','normal']){
  start(mode);await until(()=>starts().length===1&&info().status==='stopped',15000);
  await delay(policy.restart_delay+500);assert.equal(starts().length,1);assert.equal(info().status,'stopped');run('delete',name);
 }
 console.log('PM2_PRIVATE_POLICY_RECOVERY_AND_FATAL_STOP_PASS');
}finally{try{run('kill');}finally{rmSync(root,{recursive:true,force:true});}}
