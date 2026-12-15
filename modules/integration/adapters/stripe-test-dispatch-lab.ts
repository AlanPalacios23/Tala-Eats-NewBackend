/** Host-only Stripe TEST dispatch gate: no new dispatcher. M2 retains offer
 * selection/locking/expiry/idempotency and M1 transitions. M8 and M6 are
 * checked before the explicit cohort is sent to M2, not a cross-DB transaction.
 */
import {dispatchNext,recoverVerifiedStripeTestUncollectedAssignment} from '../../../src/modules/logistics/tala-dispatch-engine.ts';
import {issueVerifiedStripeTestHandoffPin,finishVerifiedStripeTestDelivery} from '../../../src/modules/orders/handoff.ts';
import {resolveLinkedBuyer} from './catalog-checkout-lab.js';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {readM8TestPayment} from './m8-test-boundary.js';
import {requireCommittedNativeCustomDeliveryLab} from './native-custom-delivery-evidence-lab.js';
import {inspectM6StockHold} from '../m6-extension/reservations.js';
import {IntegrationError,validUuid} from '../src/events.js';
import type {StripeTestLabConfig} from './stripe-test-checkout-lab.js';
export async function dispatchVerifiedStripeTestOrder(config:StripeTestLabConfig,
 host:{authenticated?:boolean;canDispatchStripeTest?:boolean},orderId:string,driverIds:string[]){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED!=='true'||
    host?.authenticated!==true||host.canDispatchStripeTest!==true)
  throw new IntegrationError('M11_STRIPE_DISPATCH_FORBIDDEN');
 const order=validUuid(orderId);
 if(!Array.isArray(driverIds)||driverIds.length<1||driverIds.length>100)
  throw new IntegrationError('M11_STRIPE_DISPATCH_FORBIDDEN');
 const cohort=driverIds.map(validUuid);
 await verifyStripeDelivery(config,order,['ready']);
 return dispatchNext(config.ordersPool,{orderIds:[order],driverIds:cohort});
}
export async function verifyStripeDelivery(config:Pick<StripeTestLabConfig,'ordersPool'|'integrationPool'|'restaurantsPool'|'paymentsPool'>,order:string,statuses:string[]){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_DISPATCH_STRIPE_TEST_ENABLED!=='true')throw new IntegrationError('M11_STRIPE_DISPATCH_FORBIDDEN');
 for(const [pool,name] of [[config.integrationPool,'tala_integration_v2_test'],[config.ordersPool,'tala_core_v2_test'],
  [config.restaurantsPool,'tala_restaurants_v2_test'],[config.paymentsPool,'tala_payments_v2_test']] as const){
  const db=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(db?.db!==name||db.local!==true)throw new IntegrationError('M11_LAB_ONLY');
 }
 const i=(await config.integrationPool.query<{intent_id:string;m8_payment_id:string;m4_customer_id:string;m1_buyer_id:string}>(
  "SELECT intent_id,m8_payment_id,m4_customer_id,m1_buyer_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE m1_order_id=$1 AND state='verified'",[order])).rows[0];
 if(!i)throw new IntegrationError('M11_STRIPE_DISPATCH_NOT_VERIFIED');
 const p=await readM8TestPayment(config.paymentsPool,{actorId:i.m4_customer_id,canReadPayments:true,canReadAllPayments:true},i.m8_payment_id);
 const o=(await config.ordersPool.query<{buyer_id:string;total_minor:string}>("SELECT buyer_id,total_minor::text FROM tala_core_v2.orders WHERE id=$1 AND fulfillment='delivery' AND status=ANY($2::text[]) AND payment_method='stripe' AND payment_status='paid'",[order,statuses])).rows[0];
 const hold=await inspectM6StockHold(config.restaurantsPool,i.intent_id);
 if(!o||o.buyer_id!==i.m1_buyer_id||hold?.state!=='confirmed'||hold.orderId!==order||
    p.provider!=='stripe_test'||p.state!=='succeeded'||p.orderRef!==order||p.customerRef!==i.m4_customer_id||
    String(p.amountCents)!==o.total_minor||p.currency!=='MXN'||
    !p.stripeTestFacts.some(x=>x.type==='FundsConfirmed.v1'&&x.source==='stripe_test'&&x.refundId===null&&x.amountCents===p.amountCents)||
    p.stripeTestFacts.some(x=>x.refundId!==null)||p.refunds.some(x=>x.state==='requested'||x.state==='succeeded'))
  throw new IntegrationError('M11_STRIPE_DISPATCH_NOT_VERIFIED');
 await requireCommittedNativeCustomDeliveryLab(config,order,i.intent_id);
 return {intent:i,order:o};
}
/** Host-only interfaces. Roles and subject IDs are resolved from M4 sessions,
 * not supplied by the caller. M1 rechecks assignment under its order lock.
 */
export async function issueLinkedStripeTestDeliveryPin(config:StripeTestLabConfig,input:{sessionToken:string;orderId:string}){
 const orderId=validUuid(input.orderId);
 await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
 const c=await config.integrationPool.connect();
 try{
  const buyerId=await resolveLinkedBuyer(config,input.sessionToken,c);
  const proof=await verifyStripeDelivery(config,orderId,['on_the_way']);
  if(proof.order.buyer_id!==buyerId)throw new IntegrationError('M11_CUSTOMER_DELIVERY_NOT_FOUND');
  return issueVerifiedStripeTestHandoffPin(config.ordersPool,buyerId,orderId);
 }finally{c.release();}
}
export async function completeLinkedStripeTestDelivery(config:StripeTestLabConfig,input:{sessionToken:string;orderId:string;operationId:string;expectedVersion:string;pin:string}){
 const orderId=validUuid(input.orderId),op=validUuid(input.operationId);
 if(!/^[1-9]\d{0,18}$/.test(input.expectedVersion)||BigInt(input.expectedVersion)>9223372036854775806n||!/^\d{8}$/.test(input.pin))
  throw new IntegrationError('M11_DRIVER_COMMAND_INVALID');
 const actor=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper,allowedRoles:['courier']});
 const c=await config.integrationPool.connect();
 try{
  await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='3000ms'");
  if((await c.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db!=='tala_integration_v2_test')throw new IntegrationError('M11_LAB_ONLY');
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['commercial.driver.identity|'+actor.userId]);
  const driver=(await c.query<{m1_driver_id:string}>('SELECT l.m1_driver_id FROM tala_integration_v2.driver_identity_links l WHERE l.m4_user_id=$1 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.driver_identity_revocations r WHERE r.m4_user_id=l.m4_user_id)',[actor.userId])).rows[0];
  if(!driver)throw new IntegrationError('M11_DRIVER_LINK_NOT_FOUND');
  await verifyStripeDelivery(config,orderId,['on_the_way','delivered']);
  const result=await finishVerifiedStripeTestDelivery(config.ordersPool,{orderId,actorId:driver.m1_driver_id,commandKey:op,expectedVersion:BigInt(input.expectedVersion)},input.pin);
  await c.query('COMMIT');
  return {orderId:result.orderId,status:result.status,version:String(result.version),replayed:result.replayed,
   cashCollectedInLab:false as const,ledgerWritten:false as const,commercialReady:false as const};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}


/** Explicit manual host recovery for an uncollected native Hosted order.
 * Never automatically reassign an order after custody may have transferred.
 * M1 repeats version, state, payment and custody checks under its order lock. */
export async function recoverNativeHostedDeliveryAssignmentLab(config:StripeTestLabConfig,host:{authenticated?:boolean;canRecoverNativeDeliveryAssignment?:boolean},input:{orderId:string;expectedVersion:string;commandKey:string}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||process.env.TALA_HOSTED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_ONLY'||host?.authenticated!==true||host.canRecoverNativeDeliveryAssignment!==true)throw new IntegrationError('M11_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_DISABLED');
 const orderId=validUuid(input.orderId),commandKey=validUuid(input.commandKey);
 if(typeof input.expectedVersion!=='string'||!/^[1-9][0-9]{0,18}$/.test(input.expectedVersion)||BigInt(input.expectedVersion)>9223372036854775806n)throw new IntegrationError('M11_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_INVALID');
 const proof=await verifyStripeDelivery(config,orderId,['assigned','ready']);
 const binding=await config.integrationPool.query("SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents i JOIN tala_integration_v2.hosted_checkout_sessions s USING(intent_id) JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id WHERE i.intent_id=$1 AND i.m1_order_id=$2 AND i.state='verified' AND i.idempotency_key ~ '^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=i.intent_id)",[proof.intent.intent_id,orderId]);
 if(binding.rowCount!==1)throw new IntegrationError('M11_NATIVE_DELIVERY_ASSIGNMENT_RECOVERY_SCOPE');
 const result=await recoverVerifiedStripeTestUncollectedAssignment(config.ordersPool,orderId,BigInt(input.expectedVersion),commandKey);
 return {...result,testOnly:true as const,commercialReady:false as const,automaticAssignment:false as const};
}
