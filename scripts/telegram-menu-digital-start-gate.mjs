/** Manual start gate for the private Menu Digital TEST profile.
 * Evidence is reviewed by the operator; this does not authenticate CI or Kali
 * remotely. Never create approvals or print private evidence contents.
 */
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {lstat,realpath,open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {homedir} from 'node:os';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseEnv} from 'node:util';
import {inspectMenuDigitalConfig,requiresReviewedPrivateStart} from './telegram-menu-digital-config.mjs';
const sha=/^[a-f0-9]{40}$/,hash=/^[a-f0-9]{64}$/;
export const REQUIRED_EVIDENCE=Object.freeze(['ci','inventory','migrations','backup-integrity','restore','merchant-scope','network-isolation','pm2-single-instance']);
const deny=()=>{throw Error('MENU_DIGITAL_START_GATE_DENIED');};
const hashBytes=b=>createHash('sha256').update(b).digest('hex');
export function assessStartEvidence(record,{source,configSha256,now=Date.now(),evidenceHashes,profile='menu-digital-private-test'}){
 if(!['menu-digital-private-test','food-menu-private-test'].includes(profile))deny();
 if(!record||record.version!==1||record.profile!==profile||record.source!==source||!sha.test(source??'')||record.configSha256!==configSha256||!hash.test(configSha256??'')||record.commercialReady!==false||record.approval!==(profile==='food-menu-private-test'?'I_APPROVE_REVIEWED_PRIVATE_FOOD_MENU_START_ONLY':'I_APPROVE_REVIEWED_PRIVATE_MENU_DIGITAL_START_ONLY'))deny();
 const reviewed=Date.parse(record.reviewedAt);
 if(!Number.isFinite(reviewed)||reviewed>now||now-reviewed>24*60*60*1000)deny();
 if(!Array.isArray(record.evidence)||record.evidence.length!==REQUIRED_EVIDENCE.length)deny();
 for(const name of REQUIRED_EVIDENCE){
  const matches=record.evidence.filter(x=>x?.name===name);
  if(matches.length!==1||matches[0].status!=='REVIEWED_PASS'||!hash.test(matches[0].sha256??'')||matches[0].sha256!==evidenceHashes?.[name])deny();
 }
 return {source,status:'PRIVATE_START_EVIDENCE_REVIEWED',commercialReady:false,remoteCertificationVerified:false,executed:false};
}
async function privateFile(path,uid,max){
 const s=await lstat(path);
 if(!s.isFile()||s.isSymbolicLink()||s.uid!==uid||(s.mode&0o777)!==0o600||s.nlink!==1||s.size<1||s.size>max||await realpath(path)!==path)deny();
 const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const before=await fd.stat();
  if(before.ino!==s.ino||before.dev!==s.dev||before.size!==s.size)deny();
  const b=await fd.readFile();const after=await fd.stat();
  if(b.length!==s.size||after.mtimeMs!==s.mtimeMs||after.ctimeMs!==s.ctimeMs)deny();
  return b;
 }finally{await fd.close();}
}
export async function verifyPrivateStart({directory,source,env,now=Date.now()}){
 const uid=process.getuid?.();
 if(!uid||!sha.test(source??''))deny();
 const dir=resolve(directory),reviewDir=join(dir,'menu-digital-go');
 for(const p of [dir,reviewDir]){
  const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==uid||(s.mode&0o777)!==0o700||await realpath(p)!==p)deny();
 }
 const config=await privateFile(join(dir,'pilot.env'),uid,128*1024),parsed=parseEnv(config.toString('utf8'));
 // Node env-file does not override inherited environment: reject differences.
 const reviewedConfig=inspectMenuDigitalConfig(parsed),currentConfig=inspectMenuDigitalConfig(env);
 if(!reviewedConfig.ready||!currentConfig.ready||reviewedConfig.profile!==currentConfig.profile||Object.entries(parsed).some(([k,v])=>env[k]!==v))deny();
 // No extra inherited feature flags or credential sources outside reviewed file.
 if(Object.keys(env).some(k=>/^(?:TALA_|TELEGRAM_|CORE_V2_|STRIPE_|DATABASE_URL$|PG(?:HOST|PORT|DATABASE|USER|PASSWORD|OPTIONS|SERVICE|PASSFILE))/.test(k)&&env[k]!==parsed[k]))deny();
 const evidenceHashes={};
 for(const name of REQUIRED_EVIDENCE)evidenceHashes[name]=hashBytes(await privateFile(join(reviewDir,name+'.json'),uid,4*1024*1024));
 const record=JSON.parse((await privateFile(join(reviewDir,'review.json'),uid,128*1024)).toString('utf8'));
 return assessStartEvidence(record,{source,configSha256:hashBytes(config),now,evidenceHashes,profile:reviewedConfig.profile});
}
// The PM2 wrapper is not a security boundary: check the reviewed source and
// configuration in the actual child on every initial start or restart.
const repositoryRoot=resolve(fileURLToPath(new URL('..',import.meta.url)));
export async function verifyReviewedRuntimeStart({env=process.env,directory=join(homedir(),'.config','tala-telegram'),root=repositoryRoot,now=Date.now()}={}){
 if(!requiresReviewedPrivateStart(env))return null;
 try{
  if(Number(process.versions.node.split('.')[0])!==24)deny();
  const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  if(git('rev-parse','--show-toplevel')!==await realpath(root)||git('status','--porcelain','--untracked-files=no'))deny();
  return await verifyPrivateStart({directory,source:git('rev-parse','HEAD'),env,now});
 }catch{throw Error('TELEGRAM_PRIVATE_START_REVIEW_REQUIRED');}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==2||Number(process.versions.node.split('.')[0])!==24)deny();
  const result=await verifyReviewedRuntimeStart();
  if(!result)deny();
  console.log(JSON.stringify(result));
 }catch{console.error('MENU_DIGITAL_START_GATE_DENIED');process.exitCode=1;}
}
