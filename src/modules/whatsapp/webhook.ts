/** M12 LAB1: signed Meta ingress, no outgoing messages or commerce authority. */
import {foodButtonId} from './replies.ts';
import {createHmac,timingSafeEqual} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {persistInbound,type InboxConfig,type InboundText} from './inbox.ts';

import {parseNativeOrder,type NativeOrder} from './native-order.ts';

import {parseModifierFlowResponse,type ModifierFlowResult} from './flow-reply.ts';
import {parseDeliveryPoint,type DeliveryPoint} from './delivery-quote.ts';
export const WHATSAPP_PATH='/api/v1/webhooks/whatsapp';
const MAX_BYTES=256*1024;
const digits=/^[0-9]{8,20}$/;
const phone=/^[1-9][0-9]{7,14}$/;
export type WebhookDiagnostic='POST_RECEIVED'|'SIGNATURE_INVALID'|'SIGNATURE_VALID'|'OBJECT_MISMATCH'|'WABA_MISMATCH'|'PHONE_MISMATCH'|'NO_INBOUND_MESSAGES'|'SENDER_NOT_ALLOWED'|'SENDER_MX_PREFIX_VARIANT'|'INBOUND_ACCEPTED'|'INBOX_PERSISTED'|'REQUEST_REJECTED'|'INBOX_ERROR';
function mxAlternate(s:string):string|null {
 if(/^52[0-9]{10}$/.test(s))return '521'+s.slice(2);
 if(/^521[0-9]{10}$/.test(s))return '52'+s.slice(3);
 return null;
}
export type WebhookConfig=InboxConfig&{
 appSecret:string,verifyToken:string,wabaId:string,phoneNumberId:string,
 allowedSenders:readonly string[],locationLabEnabled?:boolean,diagnostic?:(event:WebhookDiagnostic)=>void
};
class WebhookError extends Error{
 readonly status:number;
 constructor(status:number){super('M12_WEBHOOK_REJECTED');this.status=status;}
}
const deny=(status=400):never=>{throw new WebhookError(status);};
function obj(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))return deny();
 return value as Record<string,unknown>;
}
function array(value:unknown,max:number):unknown[]{
 if(!Array.isArray(value)||value.length>max)return deny();
 return value;
}
function equal(a:string,b:string){
 const x=Buffer.from(a),y=Buffer.from(b);
 return x.length===y.length&&timingSafeEqual(x,y);
}
export function signatureValid(raw:Buffer,signature:unknown,secret:string){
 return typeof signature==='string'&&/^sha256=[0-9a-f]{64}$/.test(signature)&&
  equal(signature,'sha256='+createHmac('sha256',secret).update(raw).digest('hex'));
}
export function parseInbound(raw:Buffer,config:Pick<WebhookConfig,'wabaId'|'phoneNumberId'|'allowedSenders'|'locationLabEnabled'|'diagnostic'>):InboundText[]{
 if(raw.length>MAX_BYTES)return deny(413);
 let decoded:unknown;
 try{decoded=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}
 catch{return deny();}
 const root=obj(decoded);
 if(root.object!=='whatsapp_business_account'){config.diagnostic?.('OBJECT_MISMATCH');return deny();}
 const result:InboundText[]=[];
 for(const item of array(root.entry,20)){
  const entry=obj(item);
  if(entry.id!==config.wabaId){config.diagnostic?.('WABA_MISMATCH');return deny(403);}
  for(const item of array(entry.changes,50)){
   const change=obj(item);
   if(change.field!=='messages')continue;
   const value=obj(change.value);
   if(value.messaging_product!=='whatsapp'||obj(value.metadata).phone_number_id!==config.phoneNumberId)
    {config.diagnostic?.('PHONE_MISMATCH');return deny(403);}
   if(value.messages===undefined){config.diagnostic?.('NO_INBOUND_MESSAGES');continue;} // status notifications are not inbound texts
   for(const item of array(value.messages,100)){
    const msg=obj(item);
    if(typeof msg.from!=='string'||!phone.test(msg.from))return deny();
    if(!config.allowedSenders.includes(msg.from)){
     config.diagnostic?.(config.allowedSenders.some(s=>mxAlternate(s)===msg.from)?'SENDER_MX_PREFIX_VARIANT':'SENDER_NOT_ALLOWED');
     continue;
    }
    let text:unknown,kind:'button'|'order'|'flow'|'location'|undefined,order:NativeOrder|undefined,flow:ModifierFlowResult|undefined,location:DeliveryPoint|undefined;
    if(msg.type==='text')text=obj(msg.text).body;
    else if(msg.type==='interactive'){
     const interactive=obj(msg.interactive);
     if(interactive.type==='nfm_reply'){
      try{flow=parseModifierFlowResponse(obj(interactive.nfm_reply).response_json);}catch{return deny();}
      kind='flow';text='modifier_flow';
     }else{
      if(interactive.type!=='button_reply')continue;
      text=obj(interactive.button_reply).id;
      if(typeof text!=='string'||!foodButtonId.test(text))continue;
      kind='button';
     }
    }else if(msg.type==='order'){
     try{order=parseNativeOrder(msg.order);}catch{return deny();}
     kind='order';text='native_cart';
    }else if(msg.type==='location'&&config.locationLabEnabled===true){
     try{location=parseDeliveryPoint(msg.location);}catch{return deny();}
     kind='location';text='delivery_location';
    }else continue; // media, lists and status handling are future work
    if(typeof msg.id!=='string'||!/^wamid\.[A-Za-z0-9_+/=-]{1,240}$/.test(msg.id)||
       typeof msg.timestamp!=='string'||!/^[0-9]{10}$/.test(msg.timestamp)||
       typeof text!=='string'||text.length<1||text.length>4096||text.includes('\0'))return deny();
    config.diagnostic?.('INBOUND_ACCEPTED');
    result.push({providerId:msg.id,sender:msg.from,timestamp:msg.timestamp,text,...(kind?{kind}:{}),...(order?{order}:{}),...(flow?{flow}:{}),...(location?{location}:{})});
    if(result.length>100)return deny();
   }
  }
 }
 return result;
}
function send(res:ServerResponse,status:number,body:string){
 res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff'});
 res.end(body);
}
async function body(req:IncomingMessage){
 const chunks:Buffer[]=[];let length=0;
 for await(const chunk of req){
  const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
  length+=bytes.length;
  if(length>MAX_BYTES)throw new WebhookError(413);
  chunks.push(bytes);
 }
 return Buffer.concat(chunks);
}
/** Explicit lab factory. Not mounted into the existing read-only PM2 gateway. */
export function createWhatsAppLabHandler(config:WebhookConfig){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||
    config.appSecret.length<16||config.verifyToken.length<32||
    !digits.test(config.wabaId)||!digits.test(config.phoneNumberId)||
    !Buffer.isBuffer(config.inboxKey)||config.inboxKey.length!==32||
    config.allowedSenders.length<1||config.allowedSenders.length>20||
    !config.allowedSenders.every(x=>phone.test(x)))throw Error('M12_LAB_CONFIG_DENIED');
 const settings={...config,allowedSenders:Object.freeze([...config.allowedSenders]),
  inboxKey:Buffer.from(config.inboxKey)};
 return async(req:IncomingMessage,res:ServerResponse)=>{
  try{
   if(req.socket.remoteAddress!=='127.0.0.1'||req.socket.localAddress!=='127.0.0.1')return send(res,403,'Forbidden');
   if(!req.url||req.url.length>2048||!req.url.startsWith('/')||req.url.startsWith('//'))return send(res,400,'Bad request');
   const url=new URL(req.url,'http://127.0.0.1');
   if(url.pathname!==WHATSAPP_PATH)return send(res,404,'Not found');
   if(req.method==='GET'){
    const params=url.searchParams;
    const mode=params.getAll('hub.mode'),token=params.getAll('hub.verify_token'),challenge=params.getAll('hub.challenge');
    if(mode.length!==1||mode[0]!=='subscribe'||token.length!==1||
       !equal(token[0]!,settings.verifyToken)||challenge.length!==1||!/^[0-9]{1,100}$/.test(challenge[0]!))
     return send(res,403,'Forbidden');
    return send(res,200,challenge[0]!);
   }
   if(req.method!=='POST')return send(res,405,'Method not allowed');
   settings.diagnostic?.('POST_RECEIVED');
   if(url.search||!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')||
      (req.headers['content-encoding']!==undefined&&req.headers['content-encoding']!=='identity'))
    return send(res,415,'Unsupported media type');
   const raw=await body(req);
   if(!signatureValid(raw,req.headers['x-hub-signature-256'],settings.appSecret)){settings.diagnostic?.('SIGNATURE_INVALID');return send(res,403,'Forbidden');}
   settings.diagnostic?.('SIGNATURE_VALID');
   const messages=parseInbound(raw,settings);
   if(messages.length){await persistInbound(settings,messages);settings.diagnostic?.('INBOX_PERSISTED');}
   return send(res,200,'EVENT_RECEIVED');
  }catch(error){
   settings.diagnostic?.(error instanceof WebhookError?'REQUEST_REJECTED':'INBOX_ERROR');
   if(!res.headersSent&&!res.destroyed)
    send(res,error instanceof WebhookError?error.status:503,'Request rejected');
  }
 };
}
