/** Host-only authenticated Telegram custom checkout composition.
 * Input is the trusted server cart, NOT an arbitrary browser payload.
 * This adapter is not a public HTTP route and never creates remote payments. */
import {readTelegramExistingAccountLab} from './telegram-account-onboarding-lab.js';
import {readAuthenticatedProfile} from '../../users/src/auth.js';
import {createTelegramCustomizedCheckoutLab} from './telegram-customized-checkout-lab.js';
import {createTelegramCustomCheckoutEvidenceLab} from './telegram-custom-checkout-evidence-lab.js';
import {simulateCustomizedPickupPaymentLab} from './telegram-offline-payment-lab.js';
import {readTelegramBuyerReceiptLab} from './telegram-tracking-lab.js';
import {requireVerifiedOrder} from './telegram-operator-lab.js';
import {validUuid} from '../src/events.js';
type Config=Parameters<typeof readTelegramExistingAccountLab>[0]&Parameters<typeof simulateCustomizedPickupPaymentLab>[0];
type Proof={initData:string;sessionToken:string};
type Input=Parameters<ReturnType<typeof createTelegramCustomizedCheckoutLab>['preview']>[1];
type Review=Parameters<ReturnType<typeof createTelegramCustomizedCheckoutLab>['confirm']>[2];
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_AUTH_CUSTOM_CHECKOUT_APPROVAL!=='I_APPROVE_SYNTHETIC_AUTHENTICATED_CUSTOM_CHECKOUT_ONLY')throw Error('TELEGRAM_AUTH_CUSTOM_CHECKOUT_DISABLED');
}
export function createTelegramAuthenticatedCustomCheckoutLab(config:Config,key:Buffer){
 const reviews=createTelegramCustomizedCheckoutLab(config),evidence=createTelegramCustomCheckoutEvidenceLab(config);
 async function actor(p:Proof){
  guard();if(!Buffer.isBuffer(key)||key.length!==32)throw Error('TELEGRAM_AUTH_CUSTOM_CHECKOUT_CONFIG');
  await readTelegramExistingAccountLab(config,p);
  const u=await readAuthenticatedProfile(config.usersPool,{sessionToken:p.sessionToken,secret:config.usersPasswordPepper});
  if(!u)throw Error('TELEGRAM_AUTH_CUSTOM_CHECKOUT_IDENTITY_REQUIRED');
  return u.id;
 }
 // Persisted M11 state, not a browser flag. The private runtime serializes
 // customer commands; this read fence is not a cross-worker distributed lock.
 async function unresolved(owner:string){
  const result=await config.integrationPool.query<{evidence_id:string|null;operation_id:string|null}>(
   "SELECT r.id AS evidence_id,r.operation_id FROM tala_integration_v2.stripe_test_checkout_intents i LEFT JOIN tala_integration_v2.telegram_custom_checkout_reviews r ON r.actor_id=i.m4_customer_id AND i.idempotency_key='custom-review-'||r.id::text WHERE i.m4_customer_id=$1::uuid AND i.idempotency_key LIKE 'custom-review-%' AND i.state NOT IN ('verified','expired') ORDER BY i.created_at,i.intent_id LIMIT 2",[owner]);
  if(result.rows.length>1||result.rows.some(r=>!r.evidence_id||!r.operation_id))throw Error('TELEGRAM_CUSTOM_RECOVERY_REQUIRED');
  return result.rows[0]??null;
 }
 return {
  async assertNoUnresolvedCustom(p:Proof){
   if(await unresolved(await actor(p)))throw Error('TELEGRAM_CUSTOM_RECOVERY_REQUIRED');
  },
  async preview(p:Proof,input:Input){
   const q=await reviews.preview(await actor(p),input);
   return {review:q.review,lines:q.lines.map(l=>({name:l.name,quantity:l.quantity,unitMinor:l.unitMinor,labels:l.labels})),itemsMinor:q.totals.itemsMinor,serviceFeeMinor:q.totals.serviceFeeMinor,discountMinor:q.coupon?.discountMinor??'0',totalMinor:q.finalTotalMinor,currency:'MXN' as const,testOnly:true as const,commercialReady:false as const,paymentConfirmed:false as const};
  },
  async confirm(p:Proof,input:Input,review:Review,operationId:string){
   const owner=await actor(p),pending=await unresolved(owner);
   if(pending&&pending.operation_id!==validUuid(operationId))throw Error('TELEGRAM_CUSTOM_RECOVERY_REQUIRED');
   const r=await evidence.record(owner,operationId,input,review);
   if(pending&&r.evidenceId!==pending.evidence_id)throw Error('TELEGRAM_CUSTOM_RECOVERY_REQUIRED');
   return {evidenceId:r.evidenceId,expiresAt:r.expiresAt,expired:r.expired,totalMinor:r.snapshot.finalTotalMinor,currency:'MXN' as const,replayed:r.replayed,testOnly:true as const,commercialReady:false as const,paymentConfirmed:false as const};
  },
  /** Recover exact confirmed review without recreating a payment or order.
   * Expiration prevents execution, not reading immutable evidence. A missing
   * intent does not authorize a new purchase: a concurrent request may start.
   */
  async recover(p:Proof,evidenceId:string){
   const owner=await actor(p),id=validUuid(evidenceId);
   const review=await evidence.read(owner,id);
   if(!review)throw Error('TELEGRAM_CUSTOM_RECOVERY_NOT_FOUND');
   const total=review.snapshot.finalTotalMinor;
   if(!/^[1-9]\d{0,8}$/.test(total))throw Error('TELEGRAM_CUSTOM_RECOVERY_MISMATCH');
   const flags={evidenceId:id,totalMinor:total,currency:'MXN' as const,testOnly:true as const,commercialReady:false as const,executionAuthorized:false as const,remotePaymentVerified:false as const};
   const load=()=>config.integrationPool.query<{intent_id:string;state:string;m1_order_id:string|null;m8_payment_id:string|null}>(
    'SELECT intent_id,state,m1_order_id,m8_payment_id FROM tala_integration_v2.stripe_test_checkout_intents WHERE m4_customer_id=$1::uuid AND idempotency_key=$2 LIMIT 2',[owner,'custom-review-'+id]);
   const rows=(await load()).rows;
   if(rows.length>1)throw Error('TELEGRAM_CUSTOM_RECOVERY_MISMATCH');
   const i=rows[0];
   if(!i)return {...flags,status:'not_observed' as const,order:null};
   if(!i.m1_order_id)return {...flags,status:'review_required' as const,order:null};
   const order=await readTelegramBuyerReceiptLab(config,{...p,orderId:i.m1_order_id});
   if(order.totalMinor!==total||order.currency!=='MXN'||order.fulfillment!=='pickup'||order.paymentMethod!=='stripe')throw Error('TELEGRAM_CUSTOM_RECOVERY_MISMATCH');
   let verified=false;
   if(i.state==='verified'&&i.m8_payment_id&&order.paymentStatus==='paid'&&order.status!=='cancelled'){
    await requireVerifiedOrder(config,order.orderId);
    verified=true;
   }
   const latest=(await load()).rows;
   if(latest.length!==1||latest[0]?.intent_id!==i.intent_id||latest[0]?.state!==i.state||latest[0]?.m1_order_id!==i.m1_order_id||latest[0]?.m8_payment_id!==i.m8_payment_id)throw Error('TELEGRAM_CUSTOM_RECOVERY_CHANGED');
   const current=await readTelegramBuyerReceiptLab(config,{...p,orderId:order.orderId});
   if(JSON.stringify(current)!==JSON.stringify(order))throw Error('TELEGRAM_CUSTOM_RECOVERY_CHANGED');
   return {...flags,status:verified?'verified_lab' as const:'review_required' as const,order:current};
  },
  async recoverLatest(p:Proof){
   const owner=await actor(p),pending=await unresolved(owner);
   if(pending?.evidence_id)return this.recover(p,pending.evidence_id);
   const last=(await config.integrationPool.query<{id:string}>(
    'SELECT id FROM tala_integration_v2.telegram_custom_checkout_reviews WHERE actor_id=$1::uuid ORDER BY recorded_at DESC,id DESC LIMIT 1',[owner])).rows[0];
   return last?this.recover(p,last.id):null;
  },
  async simulate(p:Proof,evidenceId:string){
   const owner=await actor(p),pending=await unresolved(owner);
   if(pending&&pending.evidence_id!==validUuid(evidenceId))throw Error('TELEGRAM_CUSTOM_RECOVERY_REQUIRED');
   const r=await simulateCustomizedPickupPaymentLab(config,{m4SessionToken:p.sessionToken,evidenceId},key);
   return {orderId:r.orderId,totalMinor:r.totalMinor,currency:r.currency,status:r.status,offlineSimulation:true as const,testOnly:true as const,commercialReady:false as const,remotePaymentVerified:false as const,providerSessionCreated:false as const};
  }
 };
}
