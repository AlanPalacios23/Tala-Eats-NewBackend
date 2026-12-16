/** Render a trusted fixture event. No automatic send, credentials or recipient discovery. */
import {deliveryStatusText} from './delivery-status.ts';
import {graphMessageRequest,serviceWindowOpen} from './replies.ts';
export function deliveryNotificationLab(input:{fixtureId:string,version:number,status:string,synthetic:true}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||input.synthetic!==true)throw Error('M14_LAB_ONLY');
 if(!/^[a-f0-9-]{36}$/i.test(input.fixtureId)||!Number.isSafeInteger(input.version)||input.version<1)throw Error('M14_EVENT_INVALID');
 return {key:'m14:'+input.fixtureId+':'+input.version,text:'TALA EATS — prueba: '+deliveryStatusText(input.status)+'.',synthetic:true as const};
}
export function whatsappDeliveryNoticeLab(input:Parameters<typeof deliveryNotificationLab>[0],host:{phoneNumberId:string,graphVersion:string,to:string,lastInboundTimestamp:string}){
 const notice=deliveryNotificationLab(input);
 if(!serviceWindowOpen(host.lastInboundTimestamp))return {state:'template_required' as const,key:notice.key,executable:false as const};
 return {state:'prepared' as const,key:notice.key,request:graphMessageRequest(host.phoneNumberId,host.graphVersion,host.to,{type:'text',body:notice.text}),executable:false as const};
}
export function telegramDeliveryNoticeLab(input:Parameters<typeof deliveryNotificationLab>[0],host:{chatId:string,approved:true}){
 const notice=deliveryNotificationLab(input);
 if(host.approved!==true||!/^(-?[1-9][0-9]{4,15})$/.test(host.chatId))throw Error('M14_TELEGRAM_DENIED');
 return {key:notice.key,method:'sendMessage' as const,body:{chat_id:host.chatId,text:notice.text},executable:false as const};
}
