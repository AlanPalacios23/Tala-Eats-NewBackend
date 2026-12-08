/** Read-only, internal tracking bridge; requires both signed Telegram identity and current M4 session. */
import {readTelegramCustomerLinkLab} from './telegram-identity-lab.js';
import {resolveLinkedBuyer} from './catalog-checkout-lab.js';
import {readOrderTimeline} from '../../../src/modules/orders/orders-read.ts';
import {validUuid} from '../src/events.js';
type Config=Parameters<typeof readTelegramCustomerLinkLab>[0];
export async function readTelegramOrderTrackingLab(config:Config,input:{initData:string,sessionToken:string,orderId:string}){
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_TRACKING_LINK_REQUIRED');
 const c=await config.integrationPool.connect();
 let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const timeline=await readOrderTimeline(config.ordersPool,buyer,'customer',validUuid(input.orderId));
 // Never expose an address, GPS, handoff PIN or another user's record here.
 return Object.freeze({orderId:timeline.orderId,status:timeline.status,version:timeline.version,testOnly:true as const,commercialReady:false as const});
}
