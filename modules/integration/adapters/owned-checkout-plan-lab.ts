/** Read-only bridge to existing M1/M4/M8. This is not a payment executor.
 * Do not issue a Checkout Session until M8 has a shared durable method lock,
 * reservation expiry handling and verified Checkout webhook reconciliation. */
import type {Pool} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {readM8TestPayment} from './m8-test-boundary.js';
import {resolveLinkedBuyer,type CatalogLabConfig} from './catalog-checkout-lab.js';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';
import {hostedCheckoutLabRequest,type CheckoutSnapshot} from '../../../src/modules/whatsapp/stripe-checkout-contract.ts';
export type CheckoutPlanLabConfig=CatalogLabConfig&{paymentsPool:Pool,returnOrigin:string};
async function check(pool:Pool,name:string){
 const r=await pool.query<{name:string,local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(r.rows[0]?.name!==name||r.rows[0]?.local!==true)throw Error('M13_LAB_DB_ONLY');
}
/** Internal shared M1/M4/M8 read contract. Channel wrapper must verify its own binding before calling. */
export async function prepareOwnedCheckoutPlanLab(config:CheckoutPlanLabConfig,input:{sessionToken:string,orderId:string,paymentId:string}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M13_STRIPE_LAB_ONLY');
 await Promise.all([check(config.ordersPool,'tala_core_v2_test'),check(config.usersPool,'tala_users_v2_test'),check(config.integrationPool,'tala_integration_v2_test'),check(config.paymentsPool,'tala_payments_v2_test'),check(config.restaurantsPool,'tala_restaurants_v2_test')]);
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 const c=await config.integrationPool.connect();let buyer:string;
 try{buyer=await resolveLinkedBuyer(config,input.sessionToken,c);}finally{c.release();}
 const found=await config.ordersPool.query<{id:string,buyer_id:string,fulfillment:'pickup'|'delivery',status:string,payment_status:string,payment_method:string,total_minor:string,price_snapshot:Record<string,unknown>}>('SELECT id,buyer_id,fulfillment,status,payment_status,payment_method,total_minor::text,price_snapshot FROM tala_core_v2.orders WHERE id=$1::uuid AND buyer_id=$2::uuid',[input.orderId,buyer]);
 const row=found.rows[0];
 if(!row||row.payment_method!=='stripe'||row.fulfillment!=='pickup'||row.status!=='awaiting_payment'||row.payment_status!=='pending')throw Error('M13_ORDER_NOT_ELIGIBLE');
 const p=await readM8TestPayment(config.paymentsPool,{actorId:actor.userId,canReadPayments:true},input.paymentId);
 if(p.orderRef!==row.id||p.customerRef!==actor.userId||p.provider!=='simulated_lab'||p.state!=='pending'||p.currency!=='MXN'||String(p.amountCents)!==row.total_minor||p.stripeTestFacts.length)throw Error('M13_PAYMENT_MISMATCH');
 const existing=await config.paymentsPool.query('SELECT 1 FROM tala_payments_v2.stripe_test_intents WHERE payment_id=$1::uuid',[p.id]);
 if(existing.rowCount)throw Error('M13_EXISTING_PAYMENT_INTENT');
 const method=await config.paymentsPool.query('SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1::uuid AND method=\'hosted_checkout\'',[p.id]);
 if(method.rowCount!==1)throw Error('M13_HOSTED_METHOD_REQUIRED');
 const intent=(await config.integrationPool.query<{intent_id:string;store_id:string;branch_id:string}>("SELECT intent_id,store_id,branch_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_order_id=$1::uuid AND m8_payment_id=$2::uuid AND m4_customer_id=$3::uuid AND m1_buyer_id=$4::uuid AND state='payment_created'",[row.id,p.id,actor.userId,buyer])).rows[0];
 if(!intent)throw Error('M13_HOSTED_INTENT_REQUIRED');
 const hold=await inspectM6StockHold(config.restaurantsPool,intent.intent_id);
 if(!hold||hold.state!=='reserved'||Date.parse(hold.expiresAt)<=Date.now())throw Error('M13_HOSTED_HOLD_EXPIRED_OR_INVALID');
 const verified=requireApprovedV4Snapshot(row.price_snapshot,'pickup',row.total_minor);
 await assertStoredM1OrderLines(config.ordersPool,row.id,row.price_snapshot);
 const lines=(row.price_snapshot.lines as {unitMinor:string,quantity:number}[]).map(l=>({unitMinor:BigInt(l.unitMinor),quantity:l.quantity}));
 const snapshot:CheckoutSnapshot={orderId:row.id,paymentId:p.id,policyVersion:verified.policyVersion,totalMinor:verified.totalMinor,quote:{lines,fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n}};
 return {snapshot,request:hostedCheckoutLabRequest(snapshot,config.returnOrigin),executable:false as const,commercialReady:false as const};
}