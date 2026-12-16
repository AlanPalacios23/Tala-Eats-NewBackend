/** Native Food terminal evidence boundary. Host-only, no chat authority.
 * Reuse the existing signed M8 and M11 pickup reconciliation implementation.
 * Never infer paid or expired from chat, a redirect, or a local timeout. */
import {createNativeFoodSignedInboxLab} from './telegram-native-food-signed-inbox-lab.js';
import {validUuid} from '../src/events.js';
import {assertHostedExecutor,type createHostedTestClient} from './hosted-test-client-lab.js';
import {reconcileHostedPaidLab,reconcileHostedExpiredLab} from './hosted-paid-reconcile-lab.js';
import type {StripeTestLabConfig} from './stripe-test-checkout-lab.js';
import {requireApprovedV4Snapshot} from '../src/policy-v3.js';
import {assertStoredM1OrderLines} from '../src/stored-order-lines.js';

type Client=ReturnType<typeof createHostedTestClient>;
type Host={authenticated?:boolean;canReconcileHostedTest?:boolean};
type PaidInput=Omit<Parameters<typeof reconcileHostedPaidLab>[3],'fulfillment'|'nativePickupRecovery'>;
type ExpiredInput=Omit<Parameters<typeof reconcileHostedExpiredLab>[3],'fulfillment'|'nativePickupRecovery'>;
async function requireNativePickup(c:StripeTestLabConfig,host:Host,intentId:string){
 assertHostedExecutor();
 if(process.env.TALA_TELEGRAM_NATIVE_FOOD_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_HOSTED_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_RECONCILIATION_ONLY'||process.env.TALA_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY'||host?.authenticated!==true||host.canReconcileHostedTest!==true)throw Error('TELEGRAM_NATIVE_PICKUP_RECONCILE_DISABLED');
 const id=validUuid(intentId);
 for(const [pool,name] of [[c.integrationPool,'tala_integration_v2_test'],[c.ordersPool,'tala_core_v2_test'],[c.paymentsPool,'tala_payments_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test']] as const){
  const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.db!==name||d.local!==true)throw Error('TELEGRAM_NATIVE_PICKUP_DB_ONLY');
 }
 const row=(await c.integrationPool.query<{m1_order_id:string;m1_buyer_id:string;m8_payment_id:string;idempotency_key:string}>(`
  SELECT i.m1_order_id,i.m1_buyer_id,i.m8_payment_id,i.idempotency_key
  FROM tala_integration_v2.stripe_test_checkout_intents i
  JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id
  JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id
  LEFT JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=i.intent_id
  WHERE i.intent_id=$1 AND i.state IN ('payment_created','verified','expired')
  AND (s.session_id IS NOT NULL OR i.state='payment_created')
  AND i.idempotency_key LIKE 'native-food-pickup-%'
  AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings b WHERE b.intent_id=i.intent_id)`,[id])).rows[0];
 if(!row||!/^native-food-pickup-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(row.idempotency_key))throw Error('TELEGRAM_NATIVE_PICKUP_TERMINAL_BINDING_REQUIRED');
 const order=(await c.ordersPool.query<{total_minor:string;price_snapshot:Record<string,unknown>}>(`SELECT total_minor::text,price_snapshot FROM tala_core_v2.orders WHERE id=$1 AND buyer_id=$2 AND idempotency_key=$3 AND fulfillment='pickup' AND payment_method='stripe'`,[row.m1_order_id,row.m1_buyer_id,row.idempotency_key])).rows[0];
 if(!order)throw Error('TELEGRAM_NATIVE_PICKUP_TERMINAL_BINDING_REQUIRED');
 requireApprovedV4Snapshot(order.price_snapshot,'pickup',order.total_minor);
 await assertStoredM1OrderLines(c.ordersPool,row.m1_order_id,order.price_snapshot);
 const method=await c.paymentsPool.query("SELECT 1 FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1 AND method='hosted_checkout'",[row.m8_payment_id]);
 if(method.rowCount!==1)throw Error('TELEGRAM_NATIVE_PICKUP_TERMINAL_BINDING_REQUIRED');
}
export async function reconcileNativeFoodPickupPaidLab(c:StripeTestLabConfig,client:Client,host:Host,input:PaidInput){
 if(input.sessionEvent.receivedAt!==undefined||input.intentEvent.receivedAt!==undefined)throw Error('TELEGRAM_NATIVE_INBOX_RECEIPT_REQUIRED');
 await requireNativePickup(c,host,input.intentId);
 return reconcileHostedPaidLab(c,client,host,{intentId:input.intentId,secret:input.secret,sessionEvent:input.sessionEvent,intentEvent:input.intentEvent,nativePickupRecovery:true});
}
export async function reconcileNativeFoodPickupExpiredLab(c:StripeTestLabConfig,client:Client,host:Host,input:ExpiredInput){
 if(input.sessionEvent.receivedAt!==undefined)throw Error('TELEGRAM_NATIVE_INBOX_RECEIPT_REQUIRED');
 await requireNativePickup(c,host,input.intentId);
 return reconcileHostedExpiredLab(c,client,host,{intentId:input.intentId,secret:input.secret,sessionEvent:input.sessionEvent,nativePickupRecovery:true});
}

/** A delayed event is eligible only after reading its authenticated receipt
 * from the private encrypted inbox. The caller cannot provide receipt time. */
export async function reconcileNativeFoodPickupInboxLab(c:StripeTestLabConfig,client:Client,host:Host,input:{intentId:string;secret:string}){
 await requireNativePickup(c,host,input.intentId);
 const evidence=await createNativeFoodSignedInboxLab(c.integrationPool,host,input.secret).read(input.intentId);
 if(!evidence)return null;
 if(evidence.kind==='paid')return reconcileHostedPaidLab(c,client,host,{intentId:input.intentId,secret:input.secret,sessionEvent:evidence.sessionEvent,intentEvent:evidence.intentEvent,nativePickupRecovery:true});
 return reconcileHostedExpiredLab(c,client,host,{intentId:input.intentId,secret:input.secret,sessionEvent:evidence.sessionEvent,nativePickupRecovery:true});
}
