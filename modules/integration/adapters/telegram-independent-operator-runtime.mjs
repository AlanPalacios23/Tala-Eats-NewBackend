// Private pilot only: host-reviewed, already issued sessions, never browser credentials.
import {open,lstat,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {createHash,createHmac} from 'node:crypto';
import {verifyInitData} from '../../../src/modules/telegram/miniapp-auth.mjs';
const deny=()=>{throw Error('TELEGRAM_INDEPENDENT_OPERATOR_DENIED');};
const hex=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export async function openReviewedFoodOperatorPort(env,config){
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||env.TALA_TELEGRAM_INDEPENDENT_FOOD_OPERATOR_APPROVAL!=='I_APPROVE_ISOLATED_INDEPENDENT_FOOD_OPERATOR_ONLY'||!hex.test(env.TELEGRAM_INDEPENDENT_OPERATOR_KEY??'')||!hex.test(env.TELEGRAM_INDEPENDENT_OPERATOR_MANIFEST_SHA256??''))deny();
 const directory=join(homedir(),'.config','tala-telegram'),file=join(directory,'food-operator-sessions.json'),uid=process.getuid?.();
 if(!uid)deny();
 const dir=await lstat(directory);if(!dir.isDirectory()||dir.isSymbolicLink()||dir.uid!==uid||(dir.mode&511)!==448||await realpath(directory)!==directory)deny();
 const fd=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 let data;
 try{
  const s=await fd.stat();if(!s.isFile()||s.uid!==uid||(s.mode&511)!==384||s.nlink!==1||s.size<1||s.size>32768)deny();
  const bytes=await fd.readFile(),after=await fd.stat();
  if(bytes.length!==s.size||s.mtimeMs!==after.mtimeMs||s.ctimeMs!==after.ctimeMs||createHash('sha256').update(bytes).digest('hex')!==env.TELEGRAM_INDEPENDENT_OPERATOR_MANIFEST_SHA256)deny();
  data=JSON.parse(bytes.toString('utf8'));
 }finally{await fd.close();}
 if(!Array.isArray(data)||data.length<1||data.length>20)deny();
 const entries=new Map(),tokens=new Set(),now=Date.now();
 for(const e of data){
  if(!e||typeof e!=='object'||!['merchant','driver'].includes(e.role)||typeof e.telegramId!=='string'||!config.allowed.has(e.telegramId)||entries.has(e.telegramId)||!hex.test(e.sessionToken??'')||!/^[A-Za-z0-9_-]{43}$/.test(e.m4SessionToken??'')||!Number.isSafeInteger(e.expiresAt)||e.expiresAt<=now||e.expiresAt>now+43200000||tokens.has(e.sessionToken)||tokens.has(e.m4SessionToken))deny();
  const fields=['telegramId','role','sessionToken','m4SessionToken','expiresAt',...(e.role==='merchant'?['storeId','branchId']:[])];
  if(Object.keys(e).length!==fields.length||Object.keys(e).some(k=>!fields.includes(k))||e.role==='merchant'&&(!uuid.test(e.storeId??'')||!uuid.test(e.branchId??'')))deny();
  tokens.add(e.sessionToken);tokens.add(e.m4SessionToken);entries.set(e.telegramId,Object.freeze(e));
 }
 const subjectKey=Buffer.from(env.TELEGRAM_INDEPENDENT_OPERATOR_KEY,'hex'),c={...config,subjectKey};
 const {readTelegramIndependentOperatorLab,runTelegramIndependentFoodOperatorLab}=await import('./telegram-operator-lab.ts');
 const resolve=(initData,role)=>{
  const user=verifyInitData(initData,{token:config.botToken,allowed:config.allowed}),e=entries.get(String(user.id));
  if(!e||e.role!==role||e.expiresAt<=Date.now())return deny();
  return {user,proof:{initData,role,sessionToken:e.sessionToken,m4SessionToken:e.m4SessionToken,...(role==='merchant'?{storeId:e.storeId,branchId:e.branchId}:{})}};
 };
 return Object.freeze({photoEnabled:Boolean(config.photoRoot&&env.TALA_TELEGRAM_MERCHANT_PHOTO_APPROVAL==='I_APPROVE_SYNTHETIC_MERCHANT_PHOTO_UI_ONLY'&&env.TALA_TELEGRAM_PHOTO_UPLOAD_APPROVAL==='I_APPROVE_SYNTHETIC_LOCAL_M6_PNG_UPLOAD_ONLY'&&env.TALA_TELEGRAM_MEDIA_APPROVAL==='I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY'),async authorize(initData,role){
  try{const {proof}=resolve(initData,role);await readTelegramIndependentOperatorLab(c,proof);return true;}catch{return false;}
 },async run(initData,payload){
  const {proof,user}=resolve(initData,payload.role);
  const {initData:ignored,role,deliveryTarget,...input}=payload;
  if(input.action==='delivery-advance')input.target=deliveryTarget;
  const digest=createHmac('sha256',subjectKey).update(JSON.stringify([String(user.id),role,Object.entries(input).sort(([a],[b])=>a.localeCompare(b))])).digest('hex');
  input.operationId=digest.slice(0,8)+'-'+digest.slice(8,12)+'-4'+digest.slice(13,16)+'-8'+digest.slice(17,20)+'-'+digest.slice(20,32);
  return runTelegramIndependentFoodOperatorLab(c,proof,input);
 }});
}
