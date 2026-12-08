/** Telegram hosted checkout PLAN only. Never creates a Session, PI or order. */
import {readTelegramCustomerLinkLab} from './telegram-identity-lab.js';
import {prepareOwnedCheckoutPlanLab,type CheckoutPlanLabConfig} from './owned-checkout-plan-lab.js';
type IdentityConfig=Parameters<typeof readTelegramCustomerLinkLab>[0];
type Config=CheckoutPlanLabConfig&IdentityConfig;
export async function prepareTelegramCheckoutPlanLab(config:Config,input:{initData:string,sessionToken:string,orderId:string,paymentId:string}){
 if(process.env.TALA_TELEGRAM_CHECKOUT_PLAN_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_CHECKOUT_PLAN_ONLY')throw Error('TELEGRAM_CHECKOUT_PLAN_DISABLED');
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked||link.paymentAuthorized!==false)throw Error('TELEGRAM_CHECKOUT_LINK_REQUIRED');
 const plan=await prepareOwnedCheckoutPlanLab(config,input);
 // The host may inspect the plan, but never send the request under this contract.
 return Object.freeze({...plan,executable:false as const,commercialReady:false as const,testOnly:true as const});
}
