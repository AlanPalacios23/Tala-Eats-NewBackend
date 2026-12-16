/** Read-only host inventory of unresolved dine-in Checkout claims.
 * The durable claim remains authoritative. Missing provider evidence is never
 * interpreted as no charge. No remote requests, writes or automatic release.
 */
import type {Pool} from 'pg';
import {assertHostedExecutor} from './hosted-test-client-lab.js';
import {validUuid} from '../src/events.js';
export async function listDineInHostedRecoveryLab(pool:Pool,host:{authenticated?:boolean;canReconcileHostedTest?:boolean},input:{limit?:number;afterIntentId?:string}={}){
 assertHostedExecutor();
 if(process.env.TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY'||host?.authenticated!==true||host.canReconcileHostedTest!==true)throw Error('DINE_IN_HOSTED_RECOVERY_DISABLED');
 const limit=input.limit??50;
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('DINE_IN_HOSTED_RECOVERY_LIMIT');
 const after=input.afterIntentId===undefined?null:validUuid(input.afterIntentId);
 const db=await pool.connect();
 try{
  await db.query('BEGIN READ ONLY');
  await db.query("SET LOCAL statement_timeout='5000ms'");
  const target=(await db.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(target?.name!=='tala_integration_v2_test'||target.local!==true)throw Error('M13_HOSTED_DB_ONLY');
  const rows=(await db.query<{intent_id:string;session_id:string|null;review_expired:boolean;window_expired:boolean}>(`
   SELECT i.intent_id,s.session_id,b.review_expires_at<=clock_timestamp() AS review_expired,
    w.expires_at<=clock_timestamp() AS window_expired
   FROM tala_integration_v2.hosted_checkout_claims q
   JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=q.intent_id
   JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=q.intent_id
   JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id
   LEFT JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=q.intent_id
   WHERE i.state='payment_created' AND ($1::uuid IS NULL OR i.intent_id>$1::uuid)
    AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_hosted_nonissuance n WHERE n.intent_id=i.intent_id)
   ORDER BY i.intent_id LIMIT $2`,[after,limit+1])).rows;
  await db.query('COMMIT');
  const page=rows.slice(0,limit);
  return {items:page.map(r=>({intentId:r.intent_id,sessionId:r.session_id,reviewExpired:r.review_expired,windowExpired:r.window_expired,action:r.session_id?'verify_bound_session':'await_signed_session_evidence',paymentConfirmed:false as const})),nextCursor:rows.length>limit?page[page.length-1]!.intent_id:null,testOnly:true as const,commercialReady:false as const};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}

/** Native pickup recovery uses the existing claim/window and signed inbox.
 * Only pending claimed checkouts are eligible; no inference from timeouts. */
type PickupHost={authenticated?:boolean;canReconcileHostedTest?:boolean};
type PickupPage={limit?:number;afterIntentId?:string};
export async function listNativeFoodHostedRecoveryLab(pool:Pool,host:PickupHost,input:PickupPage={}){
 return listPickupRecovery(pool,host,input,false);
}
export async function listCustomHostedRecoveryLab(pool:Pool,host:PickupHost,input:PickupPage={}){
 return listPickupRecovery(pool,host,input,true);
}
export async function listNativeDeliveryHostedRecoveryLab(pool:Pool,host:PickupHost,input:PickupPage={}){
 return listPickupRecovery(pool,host,input,false,true);
}
async function listPickupRecovery(pool:Pool,host:PickupHost,input:PickupPage,custom:boolean,delivery=false){
 assertHostedExecutor();
 if(host?.authenticated!==true||host.canReconcileHostedTest!==true)throw Error('NATIVE_FOOD_RECOVERY_DISABLED');
 if(delivery){
  if(process.env.TALA_HOSTED_NATIVE_DELIVERY_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_RECOVERY_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_DURABLE_INBOX_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_DURABLE_INBOX_ONLY'||process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_TERMINAL_ONLY')throw Error('NATIVE_DELIVERY_RECOVERY_DISABLED');
 }else if(custom){
  if(process.env.TALA_HOSTED_CUSTOM_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RECOVERY_ONLY'||process.env.TALA_HOSTED_CUSTOM_DURABLE_INBOX_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_DURABLE_INBOX_ONLY'||process.env.TALA_HOSTED_CUSTOM_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_TERMINAL_ONLY')throw Error('M11_CUSTOM_HOSTED_RECOVERY_DISABLED');
 }else if(process.env.TALA_TELEGRAM_NATIVE_FOOD_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_RECOVERY_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_RECONCILIATION_ONLY')throw Error('NATIVE_FOOD_RECOVERY_DISABLED');
 const limit=input.limit??25;
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('NATIVE_FOOD_RECOVERY_LIMIT');
 const after=input.afterIntentId===undefined?null:validUuid(input.afterIntentId);
 const db=await pool.connect();
 try{
  await db.query('BEGIN READ ONLY');
  await db.query("SET LOCAL statement_timeout='5000ms'");
  const target=(await db.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(target?.name!=='tala_integration_v2_test'||target.local!==true)throw Error('M13_HOSTED_DB_ONLY');
  const rows=(await db.query<{intent_id:string}>(`
   SELECT i.intent_id FROM tala_integration_v2.stripe_test_checkout_intents i
   JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id
   JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id
   WHERE i.state='payment_created' AND i.m1_order_id IS NOT NULL
   AND i.idempotency_key ~ $3
   AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings b WHERE b.intent_id=i.intent_id)
   AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=i.intent_id)
   AND EXISTS(SELECT 1 FROM tala_integration_v2.table_signed_inbox e WHERE e.intent_id=i.intent_id)
   AND ($1::uuid IS NULL OR i.intent_id>$1::uuid)
   ORDER BY i.intent_id LIMIT $2`,[after,limit+1,'^'+(delivery?'native-food-delivery-':custom?'custom-review-':'native-food-pickup-')+'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'])).rows;
  await db.query('COMMIT');
  const page=rows.slice(0,limit);
  return {items:page.map(r=>({intentId:r.intent_id})),nextCursor:rows.length>limit?page[page.length-1]!.intent_id:null,testOnly:true as const,commercialReady:false as const};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}
