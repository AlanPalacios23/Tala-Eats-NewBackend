/** Read-only bridge to existing M1/M4/M8. This is not a payment executor.
 * Do not issue a Checkout Session until M8 has a shared durable method lock,
 * reservation expiry handling and verified Checkout webhook reconciliation. */
import type {Pool} from 'pg';
import {prepareOwnedCheckoutPlanLab} from './owned-checkout-plan-lab.js';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {type CatalogLabConfig} from './catalog-checkout-lab.js';
import {connectAllocationLab,type ConnectAccount} from '../../../src/modules/whatsapp/stripe-checkout-contract.ts';
import type {WhatsAppLabConfig} from '../../../src/modules/whatsapp/db.ts';
import {whatsappTx} from '../../../src/modules/whatsapp/db.ts';
type Config=CatalogLabConfig&{whatsapp:WhatsAppLabConfig,paymentsPool:Pool,returnOrigin:string};
async function check(pool:Pool,name:string){
 const r=await pool.query<{name:string,local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(r.rows[0]?.name!==name||r.rows[0]?.local!==true)throw Error('M13_LAB_DB_ONLY');
}
export async function prepareAuthenticatedCheckoutPlanLab(config:Config,input:{sessionToken:string,orderId:string,paymentId:string,senderHash:string}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M13_STRIPE_LAB_ONLY');
 if(!/^[a-f0-9]{64}$/.test(input.senderHash))throw Error('M13_LINK_REQUIRED');
 await Promise.all([check(config.ordersPool,'tala_core_v2_test'),check(config.usersPool,'tala_users_v2_test'),check(config.integrationPool,'tala_integration_v2_test'),check(config.paymentsPool,'tala_payments_v2_test')]);
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 const linked=await whatsappTx(config.whatsapp,async c=>(await c.query('SELECT 1 FROM tala_whatsapp_v2.customer_links WHERE sender_hash=$1 AND m4_customer_id=$2::uuid AND revoked_at IS NULL',[input.senderHash,actor.userId])).rowCount===1);
 if(!linked)throw Error('M13_LINK_REQUIRED');
 return prepareOwnedCheckoutPlanLab(config,input);
}

export function previewConnectForCheckoutLab(plan:Awaited<ReturnType<typeof prepareAuthenticatedCheckoutPlanLab>>,merchant:ConnectAccount){
 return connectAllocationLab(plan.snapshot,merchant);
}
