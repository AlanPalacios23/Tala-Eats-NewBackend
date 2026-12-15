/** Durable host-only session creation, no URL delivered to Telegram.
 * Keep the existing M8 hosted-payment freeze until signed payment binding
 * and stock compensation are certified. Never interpret Session creation as payment. */
import {createHash} from 'node:crypto';
import {createCustomHostedSignedInboxLab,createNativeDeliverySignedInboxLab} from './telegram-native-food-signed-inbox-lab.js';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {resolveLinkedBuyer} from './catalog-checkout-lab.js';
import type {Pool} from 'pg';
import {createNativeFoodPickupPreparationLab} from './telegram-native-food-pickup-preparation-lab.js';
import type {PoolClient} from 'pg';
import {prepareOwnedCheckoutPlanLab,prepareRecoveredDineInPlanLab,recoverOwnedNativeDeliveryLab,type CheckoutPlanLabConfig} from './owned-checkout-plan-lab.js';
import {assertHostedExecutor,type createHostedTestClient} from './hosted-test-client-lab.js';
import {readTelegramCustomerLinkLab} from './telegram-identity-lab.js';
type Config=CheckoutPlanLabConfig&Parameters<typeof readTelegramCustomerLinkLab>[0];
type Client=ReturnType<typeof createHostedTestClient>;
type Input={initData:string;sessionToken:string;orderId:string;paymentId:string};
export async function createTelegramHostedSessionLab(c:Config,client:Client,host:{authenticated?:boolean;canCreateHostedTest?:boolean},p:Input){
 assertHostedExecutor();
 if(host?.authenticated!==true||host.canCreateHostedTest!==true)throw Error('M13_HOSTED_HOST_DENIED');
 const link=await readTelegramCustomerLinkLab(c,p);if(!link.linked||link.revoked)throw Error('TELEGRAM_CHECKOUT_LINK_REQUIRED');
 const plan=await prepareOwnedCheckoutPlanLab(c,p),db=await c.integrationPool.connect();let locked=false,destroy=false;
 try{
  locked=(await db.query<{locked:boolean}>("SELECT pg_try_advisory_lock(hashtextextended($1,8531)) AS locked",[plan.intentId])).rows[0]?.locked===true;
  if(!locked)throw Error('M13_HOSTED_BUSY');
  return await executeBoundHostedSession(db,client,p,plan);
 }finally{if(locked)try{await db.query("SELECT pg_advisory_unlock(hashtextextended($1,8531))",[plan.intentId]);}catch{destroy=true;}db.release(destroy);}
}

/** Channel-neutral host-only entry for an already confirmed table purchase.
 * The same executor and Stripe idempotency key are used by Telegram Pickup.
 * Keep this isolated TEST gate closed in all runtime deployments.
 */
export async function createDineInHostedSessionLab(c:CheckoutPlanLabConfig,client:Client,host:{authenticated?:boolean;canCreateHostedTest?:boolean},p:{sessionToken:string;orderId:string;paymentId:string}){
 assertHostedExecutor();
 if(process.env.TALA_DINE_IN_HOSTED_EXECUTOR_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_EXECUTOR_ONLY'||process.env.TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY'||process.env.TALA_DINE_IN_HOSTED_WINDOW_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_WINDOW_ONLY'||process.env.TALA_DINE_IN_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_NONISSUANCE_ONLY')throw Error('DINE_IN_HOSTED_EXECUTOR_DISABLED');
 if(host?.authenticated!==true||host.canCreateHostedTest!==true)throw Error('M13_HOSTED_HOST_DENIED');
 const input={...p,fulfillment:'dine_in' as const};
 const initial=await prepareOwnedCheckoutPlanLab(c,input);
 const db=await c.integrationPool.connect();let lock:string|undefined,locked=false,destroy=false;
 try{
  const row=(await db.query<{m1_buyer_id:string;idempotency_key:string}>('SELECT m1_buyer_id,idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[initial.intentId])).rows[0];
  if(!row)throw Error('M13_HOSTED_INTENT_REQUIRED');
  lock=row.m1_buyer_id+'|'+row.idempotency_key;
  locked=(await db.query<{locked:boolean}>('SELECT pg_try_advisory_lock(hashtextextended($1,7651)) AS locked',[lock])).rows[0]?.locked===true;
  if(!locked)throw Error('M13_HOSTED_BUSY');
  const plan=await prepareOwnedCheckoutPlanLab(c,input);
  if(plan.intentId!==initial.intentId)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  return await executeBoundHostedSession(db,client,p,plan);
 }finally{if(locked)try{await db.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}db.release(destroy);}
}
/** Read-only handoff for the verified private Telegram identity. No session
 * creation, no public route, and no URL persisted or sent by this adapter. */
export async function readTelegramDineInHostedLinkLab(c:Config,client:Client,host:{authenticated?:boolean;canReadHostedTestLink?:boolean},p:Input){
 assertHostedExecutor();
 if(process.env.TALA_DINE_IN_HOSTED_LINK_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_LINK_ONLY'||process.env.TALA_DINE_IN_HOSTED_EXECUTOR_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_EXECUTOR_ONLY'||host?.authenticated!==true||host.canReadHostedTestLink!==true)throw Error('DINE_IN_HOSTED_LINK_DISABLED');
 const link=await readTelegramCustomerLinkLab(c,p);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_CHECKOUT_LINK_REQUIRED');
 const input={sessionToken:p.sessionToken,orderId:p.orderId,paymentId:p.paymentId,fulfillment:'dine_in' as const};
 const initial=await prepareOwnedCheckoutPlanLab(c,input);
 const db=await c.integrationPool.connect();let lock:string|undefined,locked=false,destroy=false;
 try{
  const intent=(await db.query<{m1_buyer_id:string;idempotency_key:string}>('SELECT m1_buyer_id,idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[initial.intentId])).rows[0];
  if(!intent)throw Error('M13_HOSTED_INTENT_REQUIRED');
  lock=intent.m1_buyer_id+'|'+intent.idempotency_key;
  locked=(await db.query<{locked:boolean}>('SELECT pg_try_advisory_lock(hashtextextended($1,7651)) AS locked',[lock])).rows[0]?.locked===true;
  if(!locked)throw Error('M13_HOSTED_BUSY');
  await readTelegramCustomerLinkLab(c,p);
  const plan=await prepareOwnedCheckoutPlanLab(c,input);
  if(plan.intentId!==initial.intentId)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  const row=(await db.query<{request_hash:string;expires:number;session_id:string}>(`SELECT w.request_hash,extract(epoch from w.expires_at)::int AS expires,s.session_id
   FROM tala_integration_v2.hosted_checkout_windows w JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=w.intent_id
   WHERE w.intent_id=$1 AND w.payment_id=$2`,[plan.intentId,p.paymentId])).rows[0];
  if(!row)throw Error('M13_HOSTED_LINK_UNAVAILABLE');
  const body=new URLSearchParams(plan.request.body);body.set('expires_at',String(row.expires));
  const digest=createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,body.toString()])).digest('hex');
  if(digest!==row.request_hash||row.expires+300!==Math.floor(Date.parse(plan.holdExpiresAt)/1000))throw Error('M13_HOSTED_WINDOW_CONFLICT');
  const result=await client.readOpenLink(row.session_id,plan.snapshot,row.expires);
  await readTelegramCustomerLinkLab(c,p);
  const current=await prepareOwnedCheckoutPlanLab(c,input);
  if(current.intentId!==plan.intentId||current.snapshot.totalMinor!==plan.snapshot.totalMinor)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  return {...result,commercialReady:false as const};
 }finally{if(locked)try{await db.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}db.release(destroy);}
}
/** Native chat host: read attached session, or replay an already persisted
 * provider claim with the original Stripe key while its window permits POST.
 * Never extend the window or create a new local purchase. */
export async function recoverNativeDineInHostedLinkLab(c:CheckoutPlanLabConfig,client:Client,host:{authenticated?:boolean;canReadHostedTestLink?:boolean},p:{sessionToken:string;orderId:string;paymentId:string}){
 assertHostedExecutor();
 if(process.env.TALA_DINE_IN_HOSTED_LINK_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_LINK_ONLY'||process.env.TALA_DINE_IN_HOSTED_EXECUTOR_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_EXECUTOR_ONLY'||host?.authenticated!==true||host.canReadHostedTestLink!==true)throw Error('DINE_IN_HOSTED_LINK_DISABLED');
 const input={...p,fulfillment:'dine_in' as const};
 const initial=await prepareRecoveredDineInPlanLab(c,input);
 const db=await c.integrationPool.connect();let lock:string|undefined,locked=false,destroy=false;
 try{
  const intent=(await db.query<{m1_buyer_id:string;idempotency_key:string}>('SELECT m1_buyer_id,idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1',[initial.intentId])).rows[0];
  if(!intent)throw Error('M13_HOSTED_INTENT_REQUIRED');
  lock=intent.m1_buyer_id+'|'+intent.idempotency_key;
  locked=(await db.query<{locked:boolean}>('SELECT pg_try_advisory_lock(hashtextextended($1,7651)) AS locked',[lock])).rows[0]?.locked===true;
  if(!locked)throw Error('M13_HOSTED_BUSY');
  const plan=await prepareRecoveredDineInPlanLab(c,input);
  if(plan.intentId!==initial.intentId)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  const row=(await db.query<{request_hash:string;expires:number;session_id:string|null;claimed_at:number}>(`SELECT w.request_hash,extract(epoch from w.expires_at)::int AS expires,s.session_id,floor(extract(epoch from q.created_at))::int AS claimed_at FROM tala_integration_v2.hosted_checkout_windows w JOIN tala_integration_v2.hosted_checkout_claims q USING(intent_id) LEFT JOIN tala_integration_v2.hosted_checkout_sessions s USING(intent_id) WHERE w.intent_id=$1 AND w.payment_id=$2`,[plan.intentId,p.paymentId])).rows[0];
  if(!row)throw Error('M13_HOSTED_LINK_UNAVAILABLE');
  const body=new URLSearchParams(plan.request.body);body.set('expires_at',String(row.expires));
  const digest=createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,body.toString()])).digest('hex');
  if(digest!==row.request_hash||row.expires+300!==Math.floor(Date.parse(plan.holdExpiresAt)/1000))throw Error('M13_HOSTED_WINDOW_CONFLICT');
  let sessionId=row.session_id;
  if(!sessionId){
   if(row.expires-Math.floor(Date.now()/1000)<1800){
    const recovered=await client.findClaimedOpenSession(plan.snapshot,row.expires,row.claimed_at);
    // Independently retrieve and validate the exact open session before binding.
    await client.readOpenLink(recovered,plan.snapshot,row.expires);
    await db.query("INSERT INTO tala_integration_v2.hosted_checkout_sessions(intent_id,session_id) VALUES($1,$2) ON CONFLICT(intent_id) DO NOTHING",[plan.intentId,recovered]);
    const saved=(await db.query<{session_id:string}>("SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1",[plan.intentId])).rows[0];
    if(saved?.session_id!==recovered)throw Error('M13_HOSTED_SESSION_CONFLICT');
    sessionId=recovered;
   }else{
    const replay=await executeBoundHostedSession(db,client,p,plan);
    if(replay.status!=='open')throw Error('M13_HOSTED_LINK_UNAVAILABLE');
    sessionId=replay.sessionId;
   }
  }
  const result=await client.readOpenLink(sessionId,plan.snapshot,row.expires);
  const current=await prepareRecoveredDineInPlanLab(c,input);
  if(current.intentId!==plan.intentId||current.snapshot.totalMinor!==plan.snapshot.totalMinor)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  return result;
 }finally{if(locked)try{await db.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}db.release(destroy);}
}
/** Native Food pickup only. The caller is an authenticated isolated host
 * inside withCustomer. Recover the exact local order before contacting Stripe.
 * No new order, stock hold, payment or window can be created here. */
export async function issueNativeFoodPickupHostedLinkLab(c:CheckoutPlanLabConfig,client:Client,host:{authenticated?:boolean;canCreateHostedTest?:boolean},p:{sessionToken:string;orderId:string}){
 assertHostedExecutor();
 if(process.env.TALA_TELEGRAM_NATIVE_FOOD_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_HOSTED_ONLY'||process.env.TALA_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY'||host?.authenticated!==true||host.canCreateHostedTest!==true)throw Error('TELEGRAM_NATIVE_PICKUP_HOSTED_DISABLED');
 const recovery=createNativeFoodPickupPreparationLab(c);
 const initial=await recovery.recover(p.sessionToken,p.orderId);
 if(!initial)throw Error('TELEGRAM_NATIVE_PICKUP_ORDER_UNAVAILABLE');
 const db=await c.integrationPool.connect();let lock:string|undefined,buyerLocked=false,intentLocked=false,destroy=false;
 try{
  const intent=(await db.query<{m1_buyer_id:string;idempotency_key:string}>("SELECT m1_buyer_id,idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1 AND m1_order_id=$2 AND m8_payment_id=$3 AND idempotency_key LIKE 'native-food-pickup-%'",[initial.intentId,initial.orderId,initial.paymentId])).rows[0];
  if(!intent)throw Error('M13_HOSTED_INTENT_REQUIRED');
  lock=intent.m1_buyer_id+'|'+intent.idempotency_key;
  buyerLocked=(await db.query<{locked:boolean}>('SELECT pg_try_advisory_lock(hashtextextended($1,7651)) AS locked',[lock])).rows[0]?.locked===true;
  if(!buyerLocked)throw Error('M13_HOSTED_BUSY');
  // Also share the existing pickup executor's intent lock.
  intentLocked=(await db.query<{locked:boolean}>('SELECT pg_try_advisory_lock(hashtextextended($1,8531)) AS locked',[initial.intentId])).rows[0]?.locked===true;
  if(!intentLocked)throw Error('M13_HOSTED_BUSY');
  const current=await recovery.recover(p.sessionToken,p.orderId);
  if(!current||current.intentId!==initial.intentId||current.paymentId!==initial.paymentId||current.totalMinor!==initial.totalMinor||current.checkoutExpiresAt!==initial.checkoutExpiresAt)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  const input={sessionToken:p.sessionToken,orderId:current.orderId,paymentId:current.paymentId};
  const plan=await prepareOwnedCheckoutPlanLab(c,input);
  if(plan.intentId!==current.intentId||plan.snapshot.totalMinor!==current.totalMinor)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  const row=(await db.query<{request_hash:string;expires:number;session_id:string|null;claimed_at:number|null}>(`
   SELECT w.request_hash,extract(epoch from w.expires_at)::int AS expires,s.session_id,floor(extract(epoch from q.created_at))::int AS claimed_at
   FROM tala_integration_v2.hosted_checkout_windows w
   LEFT JOIN tala_integration_v2.hosted_checkout_claims q USING(intent_id)
   LEFT JOIN tala_integration_v2.hosted_checkout_sessions s USING(intent_id)
   WHERE w.intent_id=$1 AND w.payment_id=$2`,[plan.intentId,input.paymentId])).rows[0];
  if(!row||row.expires!==Math.floor(Date.parse(current.checkoutExpiresAt)/1000)||row.expires<=Math.floor(Date.now()/1000))throw Error('M13_HOSTED_LINK_UNAVAILABLE');
  const body=new URLSearchParams(plan.request.body);body.set('expires_at',String(row.expires));
  const digest=createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,body.toString()])).digest('hex');
  if(digest!==row.request_hash||row.expires+300!==Math.floor(Date.parse(plan.holdExpiresAt)/1000))throw Error('M13_HOSTED_WINDOW_CONFLICT');
  let sessionId=row.session_id;
  if(!sessionId){
   if(row.expires-Math.floor(Date.now()/1000)<1800){
    if(row.claimed_at===null)throw Error('M13_HOSTED_LINK_UNAVAILABLE');
    const recovered=await client.findClaimedOpenSession(plan.snapshot,row.expires,row.claimed_at);
    await client.readOpenLink(recovered,plan.snapshot,row.expires);
    await db.query("INSERT INTO tala_integration_v2.hosted_checkout_sessions(intent_id,session_id) VALUES($1,$2) ON CONFLICT(intent_id) DO NOTHING",[plan.intentId,recovered]);
    const saved=(await db.query<{session_id:string}>('SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[plan.intentId])).rows[0];
    if(saved?.session_id!==recovered)throw Error('M13_HOSTED_SESSION_CONFLICT');
    sessionId=recovered;
   }else{
    const issued=await executeBoundHostedSession(db,client,input,plan);
    if(issued.status!=='open')throw Error('M13_HOSTED_LINK_UNAVAILABLE');
    sessionId=issued.sessionId;
   }
  }
  const link=await client.readOpenLink(sessionId,plan.snapshot,row.expires);
  const last=await recovery.recover(p.sessionToken,p.orderId);
  if(!last||last.intentId!==current.intentId||last.paymentId!==current.paymentId||last.totalMinor!==current.totalMinor||last.checkoutExpiresAt!==current.checkoutExpiresAt||!last.providerSessionCreated)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  return {...link,orderId:current.orderId,totalMinor:current.totalMinor,commercialReady:false as const,providerSessionCreated:true as const};
 }finally{
  if(intentLocked)try{await db.query('SELECT pg_advisory_unlock(hashtextextended($1,8531))',[initial.intentId]);}catch{destroy=true;}
  if(buyerLocked)try{await db.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}
  db.release(destroy);
 }
}
type CustomLinkConfig=CheckoutPlanLabConfig&{financePool:Pool};
type CustomLinkHost={authenticated?:boolean;canCreateHostedTest?:boolean;canReconcileHostedTest?:boolean};
function customLinkGate(c:CustomLinkConfig,host:CustomLinkHost,secret:string){
 assertHostedExecutor();
 if(process.env.TALA_HOSTED_CUSTOM_LINK_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_LINK_ONLY'||process.env.TALA_HOSTED_CUSTOM_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RECOVERY_ONLY'||host?.authenticated!==true||host.canCreateHostedTest!==true||host.canReconcileHostedTest!==true||!c.financePool)throw Error('M11_CUSTOM_HOSTED_LINK_DISABLED');
 createCustomHostedSignedInboxLab(c.integrationPool,host,secret);
}
/** Explicit owner-bound link. No order creation, review replay or deadline extension.
 * The caller must operate inside verified native customer consent. */
export async function issueCustomHostedPickupLinkLab(c:CustomLinkConfig,client:Client,host:CustomLinkHost,p:{sessionToken:string;orderId:string;webhookSecret:string}){
 customLinkGate(c,host,p.webhookSecret);
 const actor=await requireLabAccountRole(c.usersPool,{sessionToken:p.sessionToken,secret:c.usersPasswordPepper,allowedRoles:['customer']});
 const target=(await c.financePool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(target?.name!=='tala_finance_v2_test'||target.local!==true)throw Error('M11_CRECE_COUPON_FINANCE_DB_ONLY');
 const db=await c.integrationPool.connect();let lock:string|undefined,buyerLocked=false,intentLocked=false,destroy=false,intentId:string|undefined;
 try{
  const buyer=await resolveLinkedBuyer(c,p.sessionToken,db);
  const rows=(await db.query<{intent_id:string;m8_payment_id:string;idempotency_key:string}>(`SELECT i.intent_id,i.m8_payment_id,i.idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents i
   JOIN tala_integration_v2.hosted_checkout_windows w ON w.intent_id=i.intent_id AND w.payment_id=i.m8_payment_id
   WHERE i.m1_order_id=$1 AND i.m1_buyer_id=$2 AND i.m4_customer_id=$3 AND i.state='payment_created'
   AND i.idempotency_key ~ '^custom-review-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
   AND w.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=i.intent_id) LIMIT 2`,[p.orderId,buyer,actor.userId])).rows;
  if(rows.length!==1)throw Error('M11_CUSTOM_HOSTED_ORDER_UNAVAILABLE');
  const row=rows[0]!;intentId=row.intent_id;lock=buyer+'|'+row.idempotency_key;
  buyerLocked=(await db.query<{locked:boolean}>('SELECT pg_try_advisory_lock(hashtextextended($1,7651)) AS locked',[lock])).rows[0]?.locked===true;
  if(!buyerLocked)throw Error('M13_HOSTED_BUSY');
  intentLocked=(await db.query<{locked:boolean}>('SELECT pg_try_advisory_lock(hashtextextended($1,8531)) AS locked',[intentId])).rows[0]?.locked===true;
  if(!intentLocked)throw Error('M13_HOSTED_BUSY');
  const input={sessionToken:p.sessionToken,orderId:p.orderId,paymentId:row.m8_payment_id};
  const plan=await prepareOwnedCheckoutPlanLab(c,input);
  if(!plan.customPickup||plan.intentId!==intentId)throw Error('M11_CUSTOM_HOSTED_PLAN_MISMATCH');
  const window=(await db.query<{request_hash:string;expires:number;session_id:string|null;claimed_at:number|null}>(`SELECT w.request_hash,extract(epoch from w.expires_at)::int AS expires,s.session_id,floor(extract(epoch from q.created_at))::int AS claimed_at
   FROM tala_integration_v2.hosted_checkout_windows w LEFT JOIN tala_integration_v2.hosted_checkout_claims q USING(intent_id)
   LEFT JOIN tala_integration_v2.hosted_checkout_sessions s USING(intent_id) WHERE w.intent_id=$1 AND w.payment_id=$2`,[intentId,input.paymentId])).rows[0];
  if(!window||window.expires<=Math.floor(Date.now()/1000))throw Error('M13_HOSTED_LINK_UNAVAILABLE');
  const body=new URLSearchParams(plan.request.body);body.set('expires_at',String(window.expires));
  if(createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,body.toString()])).digest('hex')!==window.request_hash||window.expires+300!==Math.floor(Date.parse(plan.holdExpiresAt)/1000))throw Error('M13_HOSTED_WINDOW_CONFLICT');
  let sessionId=window.session_id;
  customLinkGate(c,host,p.webhookSecret);
  if(!sessionId){
   if(window.expires-Math.floor(Date.now()/1000)<1800){
    if(window.claimed_at===null)throw Error('M13_HOSTED_LINK_UNAVAILABLE');
    const recovered=await client.findClaimedOpenSession(plan.snapshot,window.expires,window.claimed_at);
    await client.readOpenLink(recovered,plan.snapshot,window.expires);
    await db.query('INSERT INTO tala_integration_v2.hosted_checkout_sessions(intent_id,session_id) VALUES($1,$2) ON CONFLICT(intent_id) DO NOTHING',[intentId,recovered]);
    const saved=(await db.query<{session_id:string}>('SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[intentId])).rows[0];
    if(saved?.session_id!==recovered)throw Error('M13_HOSTED_SESSION_CONFLICT');
    sessionId=recovered;
   }else{
    const result=await executeBoundHostedSession(db,client,input,plan,true);
    if(result.status!=='open')throw Error('M13_HOSTED_LINK_UNAVAILABLE');
    sessionId=result.sessionId;
   }
  }
  const link=await client.readOpenLink(sessionId,plan.snapshot,window.expires);
  const last=await prepareOwnedCheckoutPlanLab(c,input);
  if(!last.customPickup||last.intentId!==intentId||last.snapshot.totalMinor!==plan.snapshot.totalMinor||last.request.body!==plan.request.body)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  return {...link,orderId:p.orderId,totalMinor:plan.snapshot.totalMinor,commercialReady:false as const,providerSessionCreated:true as const};
 }finally{
  if(intentLocked)try{await db.query('SELECT pg_advisory_unlock(hashtextextended($1,8531))',[intentId]);}catch{destroy=true;}
  if(buyerLocked)try{await db.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}
  db.release(destroy);
 }
}
type DeliveryLinkHost={authenticated?:boolean;canCreateHostedTest?:boolean;canReconcileHostedTest?:boolean};
function deliveryLinkGate(c:CheckoutPlanLabConfig,host:DeliveryLinkHost,secret:string){
 assertHostedExecutor();
 if(process.env.TALA_HOSTED_NATIVE_DELIVERY_LINK_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_LINK_ONLY'||
    process.env.TALA_HOSTED_NATIVE_DELIVERY_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_RECOVERY_ONLY'||
    process.env.TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_TERMINAL_ONLY'||
    process.env.TALA_HOSTED_NATIVE_DELIVERY_WINDOW_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_WINDOW_ONLY'||
    process.env.TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_NONISSUANCE_ONLY'||
    host?.authenticated!==true||host.canCreateHostedTest!==true||host.canReconcileHostedTest!==true)throw Error('M13_NATIVE_DELIVERY_LINK_DISABLED');
 createNativeDeliverySignedInboxLab(c.integrationPool,host,secret);
}
/** Owner-bound delivery TEST link. Reuse the exact local order, payment,
 * window, stock hold and Stripe idempotency key. No local repair or new purchase. */
export async function issueNativeDeliveryHostedLinkLab(c:CheckoutPlanLabConfig,client:Client,host:DeliveryLinkHost,p:{sessionToken:string;orderId:string;webhookSecret:string}){
 deliveryLinkGate(c,host,p.webhookSecret);
 const initial=await recoverOwnedNativeDeliveryLab(c,p.sessionToken);
 if(!initial||initial.orderId!==p.orderId)throw Error('M13_NATIVE_DELIVERY_ORDER_UNAVAILABLE');
 const db=await c.integrationPool.connect();let lock:string|undefined,buyerLocked=false,intentLocked=false,destroy=false;
 try{
  const intent=(await db.query<{m1_buyer_id:string;idempotency_key:string}>(`SELECT m1_buyer_id,idempotency_key FROM tala_integration_v2.stripe_test_checkout_intents
   WHERE intent_id=$1 AND m1_order_id=$2 AND m8_payment_id=$3 AND state='payment_created'
   AND idempotency_key ~ '^native-food-delivery-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}db:PoolClient,client:Client,p:{orderId:string;paymentId:string},plan:Awaited<ReturnType<typeof prepareOwnedCheckoutPlanLab>>,customAuthorized=false,deliveryAuthorized=false){
  if((plan.snapshot.quote.fulfillment==='delivery')!==deliveryAuthorized)throw Error('M13_NATIVE_DELIVERY_LINK_DISABLED');
  // Until signed custom terminal handling is wired, the local reservation
  // must never turn into a provider claim through the legacy generic path.
  if(Boolean(plan.customPickup)!==customAuthorized)throw Error('M11_CUSTOM_HOSTED_TERMINAL_NOT_CERTIFIED');
  const row=(await db.query<{request_hash:string;expires:number;session_id:string|null}>(`SELECT w.request_hash,extract(epoch from w.expires_at)::int AS expires,s.session_id FROM tala_integration_v2.hosted_checkout_windows w LEFT JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=w.intent_id WHERE w.intent_id=$1 AND w.payment_id=$2`,[plan.intentId,p.paymentId])).rows[0];
  if(!row)throw Error('M13_HOSTED_WINDOW_REQUIRED');
  const body=new URLSearchParams(plan.request.body);body.set('expires_at',String(row.expires));
  const fingerprint=createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,body.toString()])).digest('hex');
  if(fingerprint!==row.request_hash||row.expires+300!==Math.floor(Date.parse(plan.holdExpiresAt)/1000))throw Error('M13_HOSTED_WINDOW_CONFLICT');
  if(row.session_id){
   const status=await client.retrieve(row.session_id,{orderId:p.orderId,paymentId:p.paymentId,totalMinor:plan.snapshot.totalMinor,expires:row.expires});
   return {sessionId:status.sessionId,status:status.status,paymentConfirmed:false as const,providerSessionCreated:true as const,replayed:true as const,commercialReady:false as const,testOnly:true as const};
  }
  // Claim persists even if the remote response is lost. A retry must use
  // the original digest and Stripe key, never a new session or expiry.
  await db.query("INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1) ON CONFLICT DO NOTHING",[plan.intentId]);
  const result=await client.create(plan.snapshot,body.toString(),row.expires);
  await db.query("INSERT INTO tala_integration_v2.hosted_checkout_sessions(intent_id,session_id) VALUES($1,$2) ON CONFLICT(intent_id) DO NOTHING",[plan.intentId,result.sessionId]);
  const saved=(await db.query<{session_id:string}>("SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1",[plan.intentId])).rows[0];
  if(saved?.session_id!==result.sessionId)throw Error('M13_HOSTED_SESSION_CONFLICT');
  return {sessionId:result.sessionId,status:'open',paymentConfirmed:false as const,providerSessionCreated:true as const,replayed:false as const,commercialReady:false as const,testOnly:true as const};
}
`,[initial.intentId,initial.orderId,initial.paymentId])).rows[0];
  if(!intent)throw Error('M13_NATIVE_DELIVERY_ORDER_UNAVAILABLE');
  lock=intent.m1_buyer_id+'|'+intent.idempotency_key;
  buyerLocked=(await db.query<{locked:boolean}>('SELECT pg_try_advisory_lock(hashtextextended($1,7651)) AS locked',[lock])).rows[0]?.locked===true;
  if(!buyerLocked)throw Error('M13_HOSTED_BUSY');
  intentLocked=(await db.query<{locked:boolean}>('SELECT pg_try_advisory_lock(hashtextextended($1,8531)) AS locked',[initial.intentId])).rows[0]?.locked===true;
  if(!intentLocked)throw Error('M13_HOSTED_BUSY');
  const current=await recoverOwnedNativeDeliveryLab(c,p.sessionToken);
  if(!current||current.intentId!==initial.intentId||current.orderId!==initial.orderId||current.paymentId!==initial.paymentId||current.totalMinor!==initial.totalMinor||current.checkoutExpiresAt!==initial.checkoutExpiresAt)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  const input={sessionToken:p.sessionToken,orderId:current.orderId,paymentId:current.paymentId,fulfillment:'delivery' as const};
  const plan=await prepareOwnedCheckoutPlanLab(c,input);
  if(plan.customPickup||plan.snapshot.quote.fulfillment!=='delivery'||plan.intentId!==current.intentId||plan.snapshot.totalMinor!==current.totalMinor)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  const row=(await db.query<{request_hash:string;expires:number;session_id:string|null;claimed_at:number|null}>(`
   SELECT w.request_hash,extract(epoch from w.expires_at)::int AS expires,s.session_id,floor(extract(epoch from q.created_at))::int AS claimed_at
   FROM tala_integration_v2.hosted_checkout_windows w
   LEFT JOIN tala_integration_v2.hosted_checkout_claims q USING(intent_id)
   LEFT JOIN tala_integration_v2.hosted_checkout_sessions s USING(intent_id)
   WHERE w.intent_id=$1 AND w.payment_id=$2 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.native_food_pickup_nonissuance n WHERE n.intent_id=w.intent_id)`,[plan.intentId,input.paymentId])).rows[0];
  if(!row||row.expires!==Math.floor(Date.parse(current.checkoutExpiresAt)/1000)||row.expires<=Math.floor(Date.now()/1000)||(row.session_id&&row.claimed_at===null))throw Error('M13_HOSTED_LINK_UNAVAILABLE');
  const body=new URLSearchParams(plan.request.body);body.set('expires_at',String(row.expires));
  if(createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,body.toString()])).digest('hex')!==row.request_hash||row.expires+300!==Math.floor(Date.parse(plan.holdExpiresAt)/1000))throw Error('M13_HOSTED_WINDOW_CONFLICT');
  let sessionId=row.session_id;
  deliveryLinkGate(c,host,p.webhookSecret);
  if(!sessionId){
   if(row.expires-Math.floor(Date.now()/1000)<1800){
    if(row.claimed_at===null)throw Error('M13_HOSTED_LINK_UNAVAILABLE');
    const recovered=await client.findClaimedOpenSession(plan.snapshot,row.expires,row.claimed_at);
    await client.readOpenLink(recovered,plan.snapshot,row.expires);
    await db.query('INSERT INTO tala_integration_v2.hosted_checkout_sessions(intent_id,session_id) VALUES($1,$2) ON CONFLICT(intent_id) DO NOTHING',[plan.intentId,recovered]);
    const saved=(await db.query<{session_id:string}>('SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1',[plan.intentId])).rows[0];
    if(saved?.session_id!==recovered)throw Error('M13_HOSTED_SESSION_CONFLICT');
    sessionId=recovered;
   }else{
    const issued=await executeBoundHostedSession(db,client,input,plan,false,true);
    if(issued.status!=='open')throw Error('M13_HOSTED_LINK_UNAVAILABLE');
    sessionId=issued.sessionId;
   }
  }
  const link=await client.readOpenLink(sessionId,plan.snapshot,row.expires);
  deliveryLinkGate(c,host,p.webhookSecret);
  const last=await recoverOwnedNativeDeliveryLab(c,p.sessionToken);
  if(!last||last.intentId!==current.intentId||last.orderId!==current.orderId||last.paymentId!==current.paymentId||last.totalMinor!==current.totalMinor||last.checkoutExpiresAt!==current.checkoutExpiresAt)throw Error('M13_HOSTED_WINDOW_CONFLICT');
  return {...link,orderId:current.orderId,totalMinor:current.totalMinor,commercialReady:false as const,providerSessionCreated:true as const};
 }finally{
  if(intentLocked)try{await db.query('SELECT pg_advisory_unlock(hashtextextended($1,8531))',[initial.intentId]);}catch{destroy=true;}
  if(buyerLocked)try{await db.query('SELECT pg_advisory_unlock(hashtextextended($1,7651))',[lock]);}catch{destroy=true;}
  db.release(destroy);
 }
}
async function executeBoundHostedSession(db:PoolClient,client:Client,p:{orderId:string;paymentId:string},plan:Awaited<ReturnType<typeof prepareOwnedCheckoutPlanLab>>,customAuthorized=false){
  // Until signed custom terminal handling is wired, the local reservation
  // must never turn into a provider claim through the legacy generic path.
  if(Boolean(plan.customPickup)!==customAuthorized)throw Error('M11_CUSTOM_HOSTED_TERMINAL_NOT_CERTIFIED');
  const row=(await db.query<{request_hash:string;expires:number;session_id:string|null}>(`SELECT w.request_hash,extract(epoch from w.expires_at)::int AS expires,s.session_id FROM tala_integration_v2.hosted_checkout_windows w LEFT JOIN tala_integration_v2.hosted_checkout_sessions s ON s.intent_id=w.intent_id WHERE w.intent_id=$1 AND w.payment_id=$2`,[plan.intentId,p.paymentId])).rows[0];
  if(!row)throw Error('M13_HOSTED_WINDOW_REQUIRED');
  const body=new URLSearchParams(plan.request.body);body.set('expires_at',String(row.expires));
  const fingerprint=createHash('sha256').update(JSON.stringify([plan.request.idempotencyKey,body.toString()])).digest('hex');
  if(fingerprint!==row.request_hash||row.expires+300!==Math.floor(Date.parse(plan.holdExpiresAt)/1000))throw Error('M13_HOSTED_WINDOW_CONFLICT');
  if(row.session_id){
   const status=await client.retrieve(row.session_id,{orderId:p.orderId,paymentId:p.paymentId,totalMinor:plan.snapshot.totalMinor,expires:row.expires});
   return {sessionId:status.sessionId,status:status.status,paymentConfirmed:false as const,providerSessionCreated:true as const,replayed:true as const,commercialReady:false as const,testOnly:true as const};
  }
  // Claim persists even if the remote response is lost. A retry must use
  // the original digest and Stripe key, never a new session or expiry.
  await db.query("INSERT INTO tala_integration_v2.hosted_checkout_claims(intent_id) VALUES($1) ON CONFLICT DO NOTHING",[plan.intentId]);
  const result=await client.create(plan.snapshot,body.toString(),row.expires);
  await db.query("INSERT INTO tala_integration_v2.hosted_checkout_sessions(intent_id,session_id) VALUES($1,$2) ON CONFLICT(intent_id) DO NOTHING",[plan.intentId,result.sessionId]);
  const saved=(await db.query<{session_id:string}>("SELECT session_id FROM tala_integration_v2.hosted_checkout_sessions WHERE intent_id=$1",[plan.intentId])).rows[0];
  if(saved?.session_id!==result.sessionId)throw Error('M13_HOSTED_SESSION_CONFLICT');
  return {sessionId:result.sessionId,status:'open',paymentConfirmed:false as const,providerSessionCreated:true as const,replayed:false as const,commercialReady:false as const,testOnly:true as const};
}
