// Private Stripe TEST receiver. No browser return URL is evidence of payment.
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:http';
import {classifyDineInPublicRoute,validDineInPorts,nativeDeliveryMaintenanceRequested,nativeDeliveryRecoveryRequested} from './dine-in-http-boundary.mjs';
import {verifyM8TestSignature,ingestM8StripeTestWebhook,createM8StripeTestClient} from './m8-test-boundary.ts';
import {createCipheriv,createDecipheriv,createHash,randomBytes,hkdfSync} from 'node:crypto';
import {runDineInHostedRecoveryWorkerLab,runNativeFoodHostedRecoveryWorkerLab,runCustomHostedRecoveryWorkerLab,runFoodDeliveryLocalMaintenanceLab,runNativeDeliveryHostedRecoveryWorkerLab} from './hosted-recovery-worker-lab.ts';
import {createNativeFoodSignedInboxLab,receiveNativeFoodWebhookIfScopedLab,createCustomHostedSignedInboxLab,receiveCustomHostedWebhookIfScopedLab,receiveNativeDeliveryWebhookIfScopedLab,createNativeDeliverySignedInboxLab} from './telegram-native-food-signed-inbox-lab.ts';
import {requestFullStripeTestCancellation,reconcileFullStripeTestCancellation} from './stripe-test-checkout-lab.ts';
import {receiveNativeFoodRefundIfScopedLab} from './telegram-native-food-refund-lab.ts';
import {readBuyerReceipt} from '../../../src/modules/orders/orders-read.ts';
import {hasStripeTestRefundFence} from '../../../src/modules/orders/cancel.ts';
import {resolveLinkedBuyer} from './catalog-checkout-lab.ts';
import {requireLabAccountRole} from '../../users/src/auth.ts';
import {assertHostedExecutor} from './hosted-test-client-lab.ts';
import {readScopedDineInOrder} from './dine-in-order-scope.mjs';
import {hasHostedEvidenceConflict} from './hosted-evidence-conflict.ts';
import {nativePickupHeldWorkerRequested,runNativePickupHeldWorkerLab} from './native-pickup-held-worker-lab.ts';
import {nativeDeliveryHeldWorkerRequested,runNativeDeliveryHeldWorkerLab} from './native-delivery-held-worker-lab.ts';
import {nativeDispatchCohort,runNativeDeliveryDispatchLab} from './native-delivery-dispatch-worker-lab.ts';

const host={authenticated:true,canReconcileHostedTest:true,canReconcileStripeTest:true,
 canRequestFullStripeTestCancellation:true};
function enabled(){
 assertHostedExecutor();
 if(process.env.TALA_WORKER_LOOP_APPROVAL!=='I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY'||
    process.env.TALA_DINE_IN_EXPIRY_APPROVAL!=='I_APPROVE_ISOLATED_UNCOMMITTED_DINE_IN_EXPIRY_ONLY'||
    process.env.TALA_DINE_IN_UNISSUED_CANCEL_APPROVAL!=='I_APPROVE_ISOLATED_UNISSUED_DINE_IN_CANCEL_ONLY'||
    process.env.TALA_DINE_IN_CONFIGURED_CANCEL_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_CANCEL_ONLY'||
    process.env.TALA_DINE_IN_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_NONISSUANCE_ONLY'||
    process.env.TALA_DINE_IN_HOSTED_EXECUTOR_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_EXECUTOR_ONLY'||
    process.env.TALA_DINE_IN_HOSTED_WINDOW_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_WINDOW_ONLY'||
    process.env.TALA_DINE_IN_MAINTENANCE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_MAINTENANCE_ONLY'||
    process.env.TALA_DINE_IN_HELD_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HELD_ONLY'||
    process.env.TALA_DINE_IN_HOSTED_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECOVERY_ONLY'||
    process.env.TALA_DINE_IN_DURABLE_INBOX_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY'||
    process.env.TALA_HOSTED_REMOTE_APPROVAL!=='I_APPROVE_REMOTE_STRIPE_TEST_SESSION_ONLY'||
    process.env.TALA_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY'||
    process.env.TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY'||
    process.env.TALA_DINE_IN_CONFIGURED_HOSTED_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CONFIGURED_HOSTED_ONLY'||
    process.env.TALA_TELEGRAM_FINANCE_APPROVAL!=='I_APPROVE_SYNTHETIC_HELD_BALANCES_ONLY'||
    process.env.CORE_V2_WRITES_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_WRITES_ENABLED!=='false')
  throw Error('DINE_IN_SETTLEMENT_DISABLED');
}
export async function openTableSettlement(c,client,{secret,apiKey,port,staffPort}){
 enabled();
 const pickupHeld=nativePickupHeldWorkerRequested(process.env,true);
 const deliveryMaintenance=nativeDeliveryMaintenanceRequested(process.env,true);
 const deliveryRecovery=nativeDeliveryRecoveryRequested(process.env,true);
 const deliveryHeld=nativeDeliveryHeldWorkerRequested(process.env,Boolean(deliveryRecovery&&c.deliveryConsumers));
 const dispatch=nativeDispatchCohort(process.env,deliveryRecovery);
 if(!/^whsec_[A-Za-z0-9_]{16,}$/.test(secret??'')||!validDineInPorts(port,staffPort,Number(process.env.TELEGRAM_MINIAPP_PORT)))
  throw Error('DINE_IN_WEBHOOK_CONFIG');
 const refunds=await createM8StripeTestClient({apiKey});
 // Retain authenticated encrypted receipts while their intent is unresolved.
 // Legacy rows without an authenticated receipt time remain freshness-bound.
 const key=hkdfSync('sha256',secret,'tala-eats','dine-in-inbox-v1',32);
 const pool=c.integrationPool;
 const deliveryInbox=deliveryRecovery?createNativeDeliverySignedInboxLab(pool,host,secret):undefined;
 // Opt in explicitly; the same loopback listener and TEST signing secret
 // serve both flows. Never start a second public process for native Food.
 const nativeRequested=Boolean(process.env.TALA_TELEGRAM_NATIVE_FOOD_RECOVERY_WORKER_APPROVAL);
 if(nativeRequested&&(process.env.TALA_TELEGRAM_NATIVE_FOOD_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_FOOD_RECOVERY_ONLY'||process.env.TALA_TELEGRAM_NATIVE_FOOD_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_FOOD_ENTRY_ONLY'))throw Error('TELEGRAM_NATIVE_FOOD_RECOVERY_DISABLED');
 const nativeInbox=nativeRequested?createNativeFoodSignedInboxLab(pool,host,secret):undefined;
 const customRequested=Boolean(process.env.TALA_HOSTED_CUSTOM_RECOVERY_WORKER_APPROVAL);
 if(customRequested&&(process.env.TALA_HOSTED_CUSTOM_RECOVERY_WORKER_APPROVAL!=='I_APPROVE_ISOLATED_HOSTED_CUSTOM_RECOVERY_ONLY'||!nativeRequested||!c.financePool))throw Error('M11_CUSTOM_HOSTED_RECOVERY_DISABLED');
 const customInbox=customRequested?createCustomHostedSignedInboxLab(pool,host,secret):undefined;
 await pool.query('SELECT intent_id,received_at_ms,body_sha256 FROM tala_integration_v2.table_signed_inbox LIMIT 0');
 await pool.query('SELECT intent_id FROM tala_integration_v2.dine_in_telegram_notices LIMIT 0');
 async function readEvidence({intentId}){
  const rows=(await pool.query(`SELECT kind,event_id,sealed,received_at_ms,body_sha256 FROM tala_integration_v2.table_signed_inbox
   WHERE intent_id=$1 AND (received_at_ms IS NOT NULL OR expires_at>clock_timestamp())`,[intentId])).rows;
  const events=new Map();
  for(const {kind,event_id,sealed,received_at_ms,body_sha256} of rows){
   const cipher=createDecipheriv('aes-256-gcm',key,sealed.subarray(0,12));
   cipher.setAAD(Buffer.from([intentId,kind,event_id].join('|')));
   cipher.setAuthTag(sealed.subarray(12,28));
   const data=JSON.parse(Buffer.concat([cipher.update(sealed.subarray(28)),cipher.final()]).toString());
   const raw=Buffer.from(data.body,'base64');
   if(received_at_ms!==null){
    const receivedAt=Number(received_at_ms);
    if(!Number.isSafeInteger(receivedAt)||data.receivedAt!==receivedAt||receivedAt>Date.now()||createHash('sha256').update(raw).digest('hex')!==body_sha256)throw Error('DINE_IN_RECEIPT_INVALID');
    events.set(kind,{raw,signature:data.signature,receivedAt});
   }else events.set(kind,{raw,signature:data.signature});
  }
  const expired=events.get('checkout.session.expired'),sessionEvent=events.get('checkout.session.completed'),intentEvent=events.get('payment_intent.succeeded');
  if(hasHostedEvidenceConflict(events.keys()))throw Error('DINE_IN_CONFLICTING_EVIDENCE');
  if(expired)return {kind:'expired',sessionEvent:expired};
  return sessionEvent&&intentEvent?{kind:'paid',sessionEvent,intentEvent}:null;
 }
 async function receive(raw,signature){
  enabled();
  const receivedAt=Date.now();
  await verifyM8TestSignature(secret,raw,signature);
  const event=JSON.parse(raw.toString('utf8')),obj=event.data?.object;
  if(event.livemode!==false||!obj||obj.livemode===true)throw Error('DINE_IN_EVENT_DENIED');
  const refund=['refund.created','refund.updated','refund.failed'].includes(event.type);
  if(!refund&&!['checkout.session.completed','checkout.session.expired','payment_intent.succeeded'].includes(event.type))return 204;
  if(!refund){
   // Native events are acknowledged only after the encrypted inbox has
   // durably accepted them (or an existing terminal state is proven).
   const native=await receiveNativeFoodWebhookIfScopedLab(pool,host,secret,raw,signature,nativeInbox);
   if(native)return 204;
   const custom=await receiveCustomHostedWebhookIfScopedLab(pool,host,secret,raw,signature,customInbox);
   if(custom)return 204;
   const delivery=await receiveNativeDeliveryWebhookIfScopedLab(pool,host,secret,raw,signature,deliveryInbox);
   if(delivery)return 204;
  }
  if(refund){
   const nativeRefund=await receiveNativeFoodRefundIfScopedLab({...c,couponFinance:c.financePool},host,secret,raw,signature);
   if(nativeRefund)return 204;
  }
  const paymentId=refund?(await c.paymentsPool.query(
   'SELECT r.payment_id FROM tala_payments_v2.stripe_test_refunds s JOIN tala_payments_v2.refunds r ON r.id=s.refund_id WHERE s.stripe_refund_id=$1',[obj.id])).rows[0]?.payment_id:obj.metadata?.m8_payment_id;
  if(!paymentId)return refund&&obj.metadata?.m8_refund_id?503:204;
  const row=(await c.integrationPool.query(`SELECT i.intent_id,i.state FROM tala_integration_v2.stripe_test_checkout_intents i
   JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id
   JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=i.intent_id
   WHERE i.m8_payment_id=$1`,[paymentId])).rows[0];
  if(!row)return 204;
  const intentId=row.intent_id;
  if(refund){
   await ingestM8StripeTestWebhook(c.paymentsPool,secret,raw,signature);
   if(obj.status==='succeeded')await reconcileFullStripeTestCancellation(c,host,intentId);
   return 204;
  }
  if(['verified','expired'].includes(row.state))return 204;
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from([intentId,event.type,event.id].join('|')));
  const body=cipher.update(JSON.stringify({body:raw.toString('base64'),signature,receivedAt}));
  const end=cipher.final();
  const sealed=Buffer.concat([iv,cipher.getAuthTag(),body,end]);
  const stamp=Number(signature.split(',').find(field=>field.startsWith('t='))?.slice(2));
  if(!Number.isSafeInteger(stamp))return 400;
  const hash=createHash('sha256').update(raw).digest('hex');
  const recorded=await pool.query(`INSERT INTO tala_integration_v2.table_signed_inbox AS inbox(intent_id,kind,event_id,sealed,expires_at,received_at_ms,body_sha256)
    VALUES($1,$2,$3,$4,to_timestamp($5)+interval '5 minutes',$6,$7)
    ON CONFLICT(intent_id,kind) DO UPDATE SET sealed=excluded.sealed,expires_at=excluded.expires_at,received_at_ms=excluded.received_at_ms,body_sha256=excluded.body_sha256
    WHERE inbox.event_id=excluded.event_id AND inbox.received_at_ms IS NULL RETURNING event_id`,[intentId,event.type,event.id,sealed,stamp,receivedAt,hash]);
  if(!recorded.rowCount){
   const prior=(await pool.query('SELECT event_id,body_sha256 FROM tala_integration_v2.table_signed_inbox WHERE intent_id=$1 AND kind=$2',[intentId,event.type])).rows[0];
   if(!prior||prior.event_id!==event.id||prior.body_sha256!==hash)throw Error('DINE_IN_CONFLICTING_EVIDENCE');
  }
  // Allow one worker cycle for the companion event and the independent Stripe read.
  // Keep provider retries active if verification has not finished.
  for(let n=0;n<7;n++){
   await delay(1000);
   const done=await pool.query("SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents WHERE intent_id=$1 AND state IN ('verified','expired')",[intentId]);
   if(done.rowCount)return 204;
  }
  return 503;
 }
 const staff=c.qrKey?await (await import('./dine-in-staff-http.mjs')).createDineInStaffHandler(c,staffPort,intentId=>requestFullStripeTestCancellation(c,refunds,host,intentId),client):null;
 const staffServer=staff?createServer({requestTimeout:15000,headersTimeout:10000},staff):null;
 if(staffServer)staffServer.maxConnections=16;
 const server=createServer({requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
  const reply=code=>{res.writeHead(code,{'Cache-Control':'no-store'});res.end();};
  const route=classifyDineInPublicRoute(req.method,req.url);
  if(route==='result'||route==='cancelled'){
   const message=route==='cancelled'?'Saliste de Stripe. Consulta tu pedido en Telegram para conocer su estado.':'Stripe terminó la sesión. El estado aparecerá en Telegram después de verificar el pago.';
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"});
   return res.end('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pago de pedido</title><main><h1>Pago de pedido</h1><p>'+message+'</p></main></html>');
  }
  if(route!=='webhook')return reply(404);
  const signature=req.headers['stripe-signature'];
  if(typeof signature!=='string')return reply(400);
  try{
   const chunks=[];let size=0;
   for await(const chunk of req){size+=chunk.length;if(size>65536)return reply(413);chunks.push(chunk);}
   reply(await receive(Buffer.concat(chunks),signature));
  }catch{reply(503);}
 });
 server.maxConnections=16;
 const listen=(s,p)=>new Promise((resolve,reject)=>{s.once('error',reject);s.listen(p,'127.0.0.1',resolve);});
 try{await listen(server,port);if(staffServer)await listen(staffServer,staffPort);}
 catch(error){await Promise.all([server,staffServer].filter(s=>s?.listening).map(s=>new Promise(resolve=>s.close(resolve))));throw error;}
 const controller=new AbortController();
 const failed=()=>console.error('DINE_IN_SETTLEMENT_RETRY');
 const worker=runDineInHostedRecoveryWorkerLab({config:c,client,host,webhookSecret:secret,readEvidence,
  intervalMs:5000,signal:controller.signal,maintenance:{financePool:c.financePool},onFailure:failed}).catch(failed);
 const nativeWorker=nativeInbox?runNativeFoodHostedRecoveryWorkerLab({config:c,client,host,webhookSecret:secret,
  intervalMs:5000,signal:controller.signal,onFailure:failed}).catch(failed):null;
 const customWorker=customInbox?runCustomHostedRecoveryWorkerLab({config:c,client,host,webhookSecret:secret,
  intervalMs:5000,signal:controller.signal,onFailure:failed}).catch(failed):null;
 const deliveryWorker=deliveryMaintenance?runFoodDeliveryLocalMaintenanceLab({config:c,host,intervalMs:5000,signal:controller.signal,onFailure:failed}).catch(failed):null;
 const deliveryRecoveryWorker=deliveryInbox?runNativeDeliveryHostedRecoveryWorkerLab({config:c,client,host,webhookSecret:secret,intervalMs:5000,signal:controller.signal,onFailure:failed}).catch(failed):null;
 const pickupHeldWorker=pickupHeld?runNativePickupHeldWorkerLab(c,{intervalMs:5000,signal:controller.signal,onFailure:failed}).catch(failed):null;
 const deliveryHeldWorker=deliveryHeld?runNativeDeliveryHeldWorkerLab(c.deliveryConsumers,{intervalMs:5000,signal:controller.signal,onFailure:failed}).catch(failed):null;
 const dispatchWorker=dispatch?runNativeDeliveryDispatchLab(c,{intervalMs:5000,signal:controller.signal,onFailure:failed}).catch(failed):null;
 const timer=setInterval(()=>pool.query(`DELETE FROM tala_integration_v2.table_signed_inbox e
  WHERE (received_at_ms IS NULL AND expires_at<=clock_timestamp()) OR EXISTS (SELECT 1 FROM tala_integration_v2.stripe_test_checkout_intents i
  WHERE i.intent_id=e.intent_id AND i.state IN ('verified','expired'))`).catch(failed),30000);
 return {
  async order(sessionToken,sessionId,confirmId,receiptRef){
   if(receiptRef!==undefined&&(sessionId!==null||confirmId!==undefined||!(/^[a-f0-9]{8}$/.test(receiptRef))))throw Error('DINE_IN_RECEIPT_REFERENCE_INVALID');
   enabled();
   const actor=await requireLabAccountRole(c.usersPool,{sessionToken,secret:c.usersPasswordPepper,allowedRoles:['customer']});
   const db=await c.integrationPool.connect();
   let intent,buyer;
   try{
    buyer=await resolveLinkedBuyer(c,sessionToken,db);
    const candidates=(await db.query(`SELECT i.intent_id,i.m1_order_id,i.m8_payment_id,b.session_id,b.store_id,b.branch_id,v.table_id FROM tala_integration_v2.stripe_test_checkout_intents i
     JOIN tala_integration_v2.dine_in_checkout_bindings b ON b.intent_id=i.intent_id
     JOIN tala_integration_v2.dine_in_sessions v ON v.id=b.session_id AND v.store_id=b.store_id AND v.branch_id=b.branch_id
     WHERE i.m1_buyer_id=$1 AND i.m4_customer_id=$2 AND b.customer_id=$2 AND ($3::uuid IS NULL OR b.session_id=$3)
     AND i.m1_order_id IS NOT NULL AND ($4::uuid IS NULL OR i.m1_order_id=$4)
     AND ($3::uuid IS NOT NULL OR i.state='verified')
     AND ($5::text IS NULL OR left(i.m1_order_id::text,8)=$5)
     ORDER BY i.created_at DESC,i.intent_id DESC LIMIT 2`,[buyer,actor.userId,sessionId,confirmId??null,receiptRef??null])).rows;
    if(receiptRef&&candidates.length!==1)return null;
    intent=candidates[0];
   }finally{db.release();}
   if(!intent){
    if(confirmId)throw Error('DINE_IN_REFUND_UNAVAILABLE');
    return null;
   }
   const row=await readScopedDineInOrder(c.ordersPool,buyer,intent);
   if(confirmId){
    if(row?.id!==confirmId||row.status!=='received'||row.payment_status!=='paid')throw Error('DINE_IN_REFUND_UNAVAILABLE');
    await requestFullStripeTestCancellation(c,refunds,host,intent.intent_id);
   }
   if(row?.status==='received'&&intent.m8_payment_id){
    const refund=await c.paymentsPool.query(`SELECT r.state,s.stripe_refund_id IS NOT NULL AS sent
     FROM tala_payments_v2.refunds r LEFT JOIN tala_payments_v2.stripe_test_refunds s ON s.refund_id=r.id
     WHERE r.payment_id=$1 ORDER BY r.created_at DESC LIMIT 1`,[intent.m8_payment_id]);
    const last=refund.rows[0];
    const fenced=await hasStripeTestRefundFence(c.ordersPool,row.id);
    if(fenced)row.refund=last?.state==='failed'?'failed':'pending';
    else if(last?.state==='failed'){
     const resolution=await c.ordersPool.query(`SELECT 1 FROM tala_core_v2.outbox
      WHERE aggregate_id=$1 AND event_type='order.dine_in.refund.failed.reviewed.test'`,[row.id]);
     if(resolution.rowCount)row.refund='reviewed';
    }
   }
   if(row&&sessionId===null)return readBuyerReceipt(c.ordersPool,buyer,row.id);
   return row;
  },
  async restore(group,sessionToken,sessionId){
   const actor=await requireLabAccountRole(c.usersPool,{sessionToken,secret:c.usersPasswordPepper,allowedRoles:['customer']});
   const row=(await pool.query(`SELECT d.review_id FROM tala_integration_v2.dine_in_group_consumed_lines d
    JOIN tala_integration_v2.dine_in_group_checkout_claims g USING(review_id)
    JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=g.intent_id
    WHERE d.session_id=$1 AND d.customer_id=$2 AND i.state='expired' AND i.idempotency_key='group-review-'||d.review_id
    ORDER BY i.created_at DESC LIMIT 1`,[sessionId,actor.userId])).rows[0];
   return row?group.restoreOwnExpired(sessionToken,{sessionId,reviewId:row.review_id},c.paymentsPool):null;
  },
  async close(){
   clearInterval(timer);
   controller.abort();
   await Promise.all([server,staffServer].filter(Boolean).map(s=>new Promise(resolve=>s.close(resolve))));
   await Promise.all([worker,nativeWorker,customWorker,deliveryWorker,deliveryRecoveryWorker,pickupHeldWorker,deliveryHeldWorker,dispatchWorker]);
  }
 };
}
