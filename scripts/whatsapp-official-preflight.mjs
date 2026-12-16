/** Read-only production discovery. No writes, PINs, OTPs or credentials in output. */
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const id=/^[0-9]{8,20}$/;
const fail=code=>{throw Error(code);};
const digits=s=>String(s??'').replace(/\D/g,'');
export function createOfficialReader({version,token,fetcher=fetch}){
 if(!/^v[1-9][0-9]?\.[0-9]$/.test(version??'')||typeof token!=='string'||token.length<20||/\s/.test(token))fail('OFFICIAL_CONFIG_INVALID');
 return async (object,edge,fields)=>{
  if(!id.test(object)||!['owned_whatsapp_business_accounts','phone_numbers','subscribed_apps'].includes(edge))fail('OFFICIAL_ENDPOINT_DENIED');
  const result=[],seen=new Set();let after;
  for(let i=0;i<30;i++){
   const url=new URL('https://graph.facebook.com/'+version+'/'+object+'/'+edge);
   url.searchParams.set('fields',fields);url.searchParams.set('limit','100');if(after)url.searchParams.set('after',after);
   let r,d;try{r=await fetcher(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)});d=await r.json();}catch{fail('OFFICIAL_NETWORK_UNVERIFIED');}
   if(!r.ok||d.error)fail('OFFICIAL_GRAPH_'+r.status+'_CODE_'+(Number.isSafeInteger(d.error?.code)?d.error.code:'UNKNOWN'));
   if(!Array.isArray(d.data))fail('OFFICIAL_RESPONSE_INVALID');
   result.push(...d.data);
   if(!d.paging?.next)return result;
   after=d.paging?.cursors?.after;if(typeof after!=='string'||!after||after.length>4096||seen.has(after))fail('OFFICIAL_PAGING_INVALID');seen.add(after);
  }
  fail('OFFICIAL_PAGING_LIMIT');
 };
}
export async function inspectOfficial({read,businessId,wabaId,appId,expectedPhone,testPhoneId}){
 if(!id.test(appId)||!id.test(testPhoneId)||(!id.test(wabaId??'')&&!id.test(businessId??''))||!/^52[0-9]{10}$/.test(expectedPhone??''))fail('OFFICIAL_TARGET_REQUIRED');
 const accounts=wabaId?[{id:wabaId}]:await read(businessId,'owned_whatsapp_business_accounts','id');
 const matches=[],issues=[];
 for(const account of accounts){
  if(!id.test(account.id))fail('OFFICIAL_ACCOUNT_INVALID');
  let phones;try{phones=await read(account.id,'phone_numbers','id,display_phone_number,verified_name,code_verification_status');}catch(e){issues.push({wabaId:account.id,error:e.message});continue;}
  for(const p of phones){
   if(p.id===testPhoneId||!id.test(p.id)||digits(p.display_phone_number)!==expectedPhone)continue;
   matches.push({wabaId:account.id,phoneId:p.id,displayName:String(p.verified_name??'').slice(0,100),verification:String(p.code_verification_status??'UNKNOWN')});
  }
 }
 if(matches.length!==1||issues.length)return {ready:false,reason:issues.length?'INVENTORY_INCOMPLETE':matches.length?'AMBIGUOUS_NUMBER':'NUMBER_NOT_FOUND',matches,issues,commercialEnabled:false};
 const target=matches[0];
 let apps;try{apps=await read(target.wabaId,'subscribed_apps','id');}catch(e){return {ready:false,reason:'SUBSCRIPTION_UNVERIFIED',target,error:e.message,commercialEnabled:false};}
 const subscribed=apps.some(a=>(a.whatsapp_business_api_data?.id??a.id)===appId);
 return {ready:target.verification==='VERIFIED'&&subscribed,target,subscribed,commercialEnabled:false,productionRuntimeReady:false};
}
async function main(){
 const e=process.env;
 const report=await inspectOfficial({read:createOfficialReader({version:e.META_GRAPH_VERSION,token:e.META_ACCESS_TOKEN}),businessId:e.TALA_META_BUSINESS_ID,wabaId:e.TALA_OFFICIAL_WABA_ID,appId:e.TALA_META_APP_ID,expectedPhone:e.TALA_OFFICIAL_DISPLAY_PHONE,testPhoneId:e.META_PHONE_NUMBER_ID});
 console.log(JSON.stringify(report,null,2));if(!report.ready)process.exitCode=2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(/^OFFICIAL_[A-Z0-9_]+$/.test(e.message)?e.message:'OFFICIAL_PREFLIGHT_FAILED');process.exitCode=1;});
