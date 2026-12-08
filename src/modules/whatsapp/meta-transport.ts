/** Shared outbound boundary. Real Meta I/O only in explicitly approved test-number mode. */
import type {LabTransport} from './outbox.ts';
export function createMetaTestTransport(config:{phoneNumberId:string,graphVersion:string,recipient:string,token:string,expiresAt:number},fetcher:typeof fetch=fetch):LabTransport{
 const {phoneNumberId,graphVersion,recipient,token,expiresAt}=config;
 const gate=()=>process.env.NODE_ENV==='test'&&process.env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&process.env.TALA_WHATSAPP_SMOKE_APPROVAL==='I_APPROVE_TEST_NUMBER_ONLY_NO_COMMERCE'&&Date.now()<expiresAt;
 if(!gate()||!/^[0-9]{8,20}$/.test(phoneNumberId)||!/^v[1-9][0-9]?\.[0-9]$/.test(graphVersion)||!/^[1-9][0-9]{7,14}$/.test(recipient)||typeof token!=='string'||token.length<20||/\s/.test(token)||!Number.isFinite(expiresAt)||expiresAt>Date.now()+24*3600000)throw Error('META_TEST_TRANSPORT_DENIED');
 const endpoint='https://graph.facebook.com/'+graphVersion+'/'+phoneNumberId+'/messages';
 return async request=>{
  const body=request.body;
  if(!gate()||request.url!==endpoint||request.method!=='POST'||body.to!==recipient||body.messaging_product!=='whatsapp'||!['text','interactive'].includes(body.type))throw Error('META_TEST_REQUEST_DENIED');
  const r=await fetcher(endpoint,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000),redirect:'error'});
  const data=await r.json() as {messages?:{id?:unknown}[]};
  const providerId=data.messages?.[0]?.id;
  if(!r.ok||typeof providerId!=='string'||!/^wamid\.[A-Za-z0-9_+/=-]{1,240}$/.test(providerId))throw Error('META_TEST_SEND_UNVERIFIED');
  return {providerId};
 };
}
