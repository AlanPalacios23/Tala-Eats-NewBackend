/** Read-only, internal tracking bridge; requires both signed Telegram identity and current M4 session. */
import {readTelegramCustomerLinkLab} from './telegram-identity-lab.js';
import {resolveLinkedBuyer} from './catalog-checkout-lab.js';
import {issueLabDigitalPickupPin} from '../m1-extension/digital-pickup.js';
import {issueLinkedStripeTestDeliveryPin} from './stripe-test-dispatch-lab.js';
import {telegramDigitalDeliveryEnabled,requireVerifiedOrder} from './telegram-operator-lab.js';
import type {Pool} from 'pg';
import {readOrderTimeline,readBuyerReceipt} from '../../../src/modules/orders/orders-read.ts';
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

/** Existing receipt contract, no card or internal finance data. */
export async function readTelegramBuyerReceiptLab(config:Config,input:{initData:string;sessionToken:string;orderId:string}){
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_TRACKING_LINK_REQUIRED');
 const c=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const receipt=await readBuyerReceipt(config.ordersPool,buyer,validUuid(input.orderId));
 if(receipt.paymentMethod!=='stripe')throw Error('TELEGRAM_CARD_ONLY');
 return {...receipt,testOnly:true as const,commercialReady:false as const};
}
export async function issueTelegramDigitalPickupPinLab(config:Config&{restaurantsPool:Pool;paymentsPool:Pool},input:{initData:string;sessionToken:string;orderId:string}){
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_TRACKING_LINK_REQUIRED');
 const c=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const orderId=validUuid(input.orderId);
 await readOrderTimeline(config.ordersPool,buyer,'customer',orderId);
 await requireVerifiedOrder(config,orderId);
 return issueLabDigitalPickupPin(config.ordersPool,buyer,orderId);
}

/** Bounded own-order history for the private Telegram lab. */
export async function listTelegramBuyerReceiptsLab(config:Config,input:{initData:string;sessionToken:string}){
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_TRACKING_LINK_REQUIRED');
 const c=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const rows=await config.ordersPool.query<{id:string}>("SELECT id FROM tala_core_v2.orders WHERE buyer_id=$1::uuid AND payment_method='stripe' ORDER BY created_at DESC,id DESC LIMIT 10",[buyer]);
 const receipts=[];
 for(const row of rows.rows)receipts.push(await readTelegramBuyerReceiptLab(config,{...input,orderId:row.id}));
 return {orders:receipts,testOnly:true as const,commercialReady:false as const};
}

export async function issueTelegramDigitalDeliveryPinLab(config:Config&{restaurantsPool:Pool;paymentsPool:Pool},input:{initData:string;sessionToken:string;orderId:string}){
 if(!telegramDigitalDeliveryEnabled())throw Error('TELEGRAM_DIGITAL_DELIVERY_DISABLED');
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_TRACKING_LINK_REQUIRED');
 return issueLinkedStripeTestDeliveryPin(config,{sessionToken:input.sessionToken,orderId:validUuid(input.orderId)});
}
