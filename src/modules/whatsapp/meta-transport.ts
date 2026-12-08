/** Shared outbound boundary. Real Meta I/O only in explicitly approved test-number mode. */
import type {LabTransport} from './outbox.ts';
export function createMetaTestTransport(config:{phoneNumberId:string,graphVersion:string,recipient:string,token:string,expiresAt:number,mode?:'test-number'|'official-private-pilot',diagnostic?:(event:string)=>void},fetcher:typeof fetch=fetch):LabTransport{
 const {phoneNumberId,graphVersion,recipient,token,expiresAt}=config;
 const gate=()=>process.env.NODE_ENV==='test'&&process.env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&process.env.TALA_WHATSAPP_SMOKE_APPROVAL===(config.mode==='official-private-pilot'?'I_APPROVE_OFFICIAL_NUMBER_PRIVATE_PILOT_NO_COMMERCE':'I_APPROVE_TEST_NUMBER_ONLY_NO_COMMERCE')&&Date.now()<expiresAt;
 if(!gate()||!/^[0-9]{8,20}$/.test(phoneNumberId)||!/^v[1-9][0-9]?\.[0-9]$/.test(graphVersion)||!/^[1-9][0-9]{7,14}$/.test(recipient)||typeof token!=='string'||token.length<20||/\s/.test(token)||!Number.isFinite(expiresAt)||expiresAt>Date.now()+24*3600000)throw Error('META_TEST_TRANSPORT_DENIED');
 // Meta's Mexican test recipient list uses E.164 (52 + ten digits),
 // while inbound wa_id may use 521 + ten digits. Preserve exact identity gate.
 const sendTo=/^521[0-9]{10}$/.test(recipient)?'52'+recipient.slice(3):recipient;
 const safeCode=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=999999999?String(v):'UNKNOWN';
 const endpoint='https://graph.facebook.com/'+graphVersion+'/'+phoneNumberId+'/messages';
 return async request=>{
  const body=request.body;
  if(!gate()||request.url!==endpoint||request.method!=='POST'||body.to!==recipient||body.messaging_product!=='whatsapp'||!['text','interactive'].includes(body.type))throw Error('META_TEST_REQUEST_DENIED');
  const r=await fetcher(endpoint,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({...body,to:sendTo}),signal:AbortSignal.timeout(8000),redirect:'error'});
  const data=await r.json() as {messages?:{id?:unknown}[],error?:{code?:unknown,error_subcode?:unknown}};
  if(!r.ok)config.diagnostic?.('META_SEND_HTTP_'+safeCode(r.status)+'_CODE_'+safeCode(data?.error?.code)+'_SUBCODE_'+safeCode(data?.error?.error_subcode));
  const providerId=data.messages?.[0]?.id;
  if(!r.ok||typeof providerId!=='string'||!/^wamid\.[A-Za-z0-9_+/=-]{1,240}$/.test(providerId))throw Error('META_TEST_SEND_UNVERIFIED');
  return {providerId};
 };
}
