/** Best-effort read receipt and typing indicator. No text send and no retries. */
import type {InboundText} from './inbox.ts';
export type MetaPresence=(message:InboundText)=>Promise<boolean>;
export function createMetaPresence(config:{phoneNumberId:string,graphVersion:string,recipient:string,token:string,expiresAt:number,mode?:'test-number'|'official-private-pilot'},fetcher:typeof fetch=fetch):MetaPresence{
 if(!/^[0-9]{8,20}$/.test(config.phoneNumberId)||!/^v[1-9][0-9]?\.[0-9]$/.test(config.graphVersion)||!/^[1-9][0-9]{7,14}$/.test(config.recipient)||typeof config.token!=='string'||config.token.length<20||/\s/.test(config.token)||!Number.isFinite(config.expiresAt))throw Error('META_PRESENCE_CONFIG');
 const endpoint='https://graph.facebook.com/'+config.graphVersion+'/'+config.phoneNumberId+'/messages';
 return async m=>{
  const now=Date.now();
  if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_WHATSAPP_SMOKE_APPROVAL!==(config.mode==='official-private-pilot'?'I_APPROVE_OFFICIAL_NUMBER_PRIVATE_PILOT_NO_COMMERCE':'I_APPROVE_TEST_NUMBER_ONLY_NO_COMMERCE')||now>=config.expiresAt||m.sender!==config.recipient||!/^[0-9]{10}$/.test(m.timestamp)||now-Number(m.timestamp)*1000<0||now-Number(m.timestamp)*1000>120000||!/^wamid\.[A-Za-z0-9_+/=-]{1,240}$/.test(m.providerId))return false;
  try{
   const r=await fetcher(endpoint,{method:'POST',headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',status:'read',message_id:m.providerId,typing_indicator:{type:'text'}}),redirect:'error',signal:AbortSignal.timeout(1500)});
   if(!r.ok){await r.body?.cancel().catch(()=>{});return false;}
   const result:unknown=await r.json();
   return typeof result==='object'&&result!==null&&'success' in result&&result.success===true;
  }catch{return false;}
 };
}
