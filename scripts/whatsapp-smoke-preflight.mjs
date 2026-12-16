/** Read-only Meta account check and local handshake check. No messages sent. */
import {readPilotConfig,verifyOfficialPilot} from './whatsapp-official-pilot.mjs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
// Only bounded numeric metadata is logged; never print Graph error messages,
 // request URLs, token, response payloads, or arbitrary provider strings.
const safeNumber=v=>Number.isSafeInteger(v)&&v>=0&&v<=999999999?String(v):'UNKNOWN';
export function metaDenialCode(response,data){
 return 'SMOKE_META_READ_DENIED_HTTP_'+safeNumber(response.status)+'_CODE_'+safeNumber(data?.error?.code)+'_SUBCODE_'+safeNumber(data?.error?.error_subcode);
}
const digits=s=>typeof s==='string'?s.replace(/[\s()+-]/g,''):'';
export async function verifyMetaSmokeAccount(cfg,expectedDisplay,transport=fetch){
 if(!/^[1-9][0-9]{7,14}$/.test(expectedDisplay??''))throw Error('SMOKE_TEST_DISPLAY_REQUIRED');
 const url=new URL('https://graph.facebook.com/'+cfg.graphVersion+'/'+cfg.wabaId+'/phone_numbers');
 url.searchParams.set('fields','id,display_phone_number');
 url.searchParams.set('limit','100');
 for(let page=0;page<20;page++){
  let response,data;
  try{response=await transport(url,{headers:{Authorization:'Bearer '+cfg.token},redirect:'error',signal:AbortSignal.timeout(12000)});data=await response.json();}
  catch{throw Error('SMOKE_META_READ_FAILED');}
  if(!response.ok||!Array.isArray(data?.data)||data?.error)throw Error(metaDenialCode(response,data));
  const match=data.data.find(x=>x.id===cfg.phoneNumberId);
  if(match){
   if(digits(match.display_phone_number)!==expectedDisplay)throw Error('SMOKE_PHONE_DISPLAY_MISMATCH');
   if(expectedDisplay===cfg.tester)throw Error('SMOKE_TESTER_EQUALS_BUSINESS');
   return true;
  }
  if(!data.paging?.next)break;
  const after=data.paging?.cursors?.after;
  if(typeof after!=='string'||!after||after.length>4096||url.searchParams.get('after')===after)throw Error('SMOKE_META_PAGING_INVALID');
  url.searchParams.set('after',after);
 }
 throw Error('SMOKE_PHONE_NOT_IN_WABA');
}
async function main(){
 const cfg=readPilotConfig();
 const mode=process.argv[2];
 if(mode==='meta'){
  if(cfg.mode==='official-private-pilot'){await verifyOfficialPilot(cfg);console.log('OFFICIAL_PHONE_VERIFIED_AND_SUBSCRIBED=PASS');}
  else await verifyMetaSmokeAccount(cfg,process.env.META_TEST_DISPLAY_PHONE);
  console.log('SMOKE_META_PHONE_MEMBERSHIP_AND_DISPLAY=PASS');
  console.log('SMOKE_TEST_NUMBER_CONFIRMATION=OPERATOR_REQUIRED');
 }else if(mode==='local'){
  const u=new URL('http://127.0.0.1:'+cfg.port+'/api/v1/webhooks/whatsapp');
  u.searchParams.set('hub.mode','subscribe');u.searchParams.set('hub.verify_token',cfg.verifyToken);u.searchParams.set('hub.challenge','481726');
  const good=await fetch(u,{signal:AbortSignal.timeout(3000),redirect:'error'});
  if(good.status!==200||await good.text()!=='481726')throw Error('SMOKE_LOCAL_HANDSHAKE_FAILED');
  u.searchParams.set('hub.verify_token','invalid');
  const bad=await fetch(u,{signal:AbortSignal.timeout(3000),redirect:'error'});
  if(bad.status!==403)throw Error('SMOKE_LOCAL_NEGATIVE_HANDSHAKE_FAILED');
  console.log('SMOKE_LOCAL_HANDSHAKE=PASS');
 }else if(mode==='verify-token'){
  if(!process.stdout.isTTY)throw Error('SMOKE_PRIVATE_TTY_REQUIRED');
  console.log(cfg.verifyToken);
 }else throw Error('SMOKE_MODE_INVALID');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(/^SMOKE_[A-Z0-9_]+$/.test(e.message)?e.message:'SMOKE_PREFLIGHT_FAILED');process.exitCode=1;});
