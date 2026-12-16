/** Internal test-only method reservation, not a provider executor. */
import type {Pool} from 'pg';
import {validUuid} from '../src/events.js';
export async function reserveHostedCheckoutMethodLab(pool:Pool,input:{paymentId:string;orderId:string;customerId:string;totalMinor:string}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_HOSTED_RESERVATION_APPROVAL!=='I_APPROVE_SYNTHETIC_HOSTED_METHOD_RESERVATION_ONLY')throw Error('M8_HOSTED_METHOD_DISABLED');
 const id=validUuid(input.paymentId),order=validUuid(input.orderId),customer=validUuid(input.customerId);
 if(!/^[1-9]\d{0,8}$/.test(input.totalMinor))throw Error('M8_HOSTED_AMOUNT_INVALID');
 const c=await pool.connect();
 try{
  await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='3000ms'");await c.query("SET LOCAL statement_timeout='5000ms'");
  const db=await c.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
  if(db.rows[0]?.name!=='tala_payments_v2_test'||db.rows[0]?.local!==true)throw Error('M8_METHOD_LAB_ONLY');
  const p=(await c.query<{state:string;provider:string;provider_ref:string|null;order_ref:string;customer_ref:string;amount_cents:string;currency:string}>('SELECT state,provider,provider_ref,order_ref,customer_ref,amount_cents::text,currency FROM tala_payments_v2.payments WHERE id=$1::uuid FOR UPDATE',[id])).rows[0];
  if(!p||p.order_ref!==order||p.customer_ref!==customer||p.amount_cents!==input.totalMinor||p.currency!=='MXN')throw Error('M8_HOSTED_PAYMENT_MISMATCH');
  const existing=(await c.query<{method:string}>('SELECT method FROM tala_payments_v2.stripe_test_methods WHERE payment_id=$1::uuid',[id])).rows[0];
  if(existing&&existing.method!=='hosted_checkout')throw Error('M8_METHOD_CONFLICT');
  if(p.state!=='pending'||p.provider!=='simulated_lab'||p.provider_ref!==null)throw Error('M8_METHOD_NOT_ELIGIBLE');
  if(!existing)await c.query("INSERT INTO tala_payments_v2.stripe_test_methods(payment_id,method) VALUES($1::uuid,'hosted_checkout')",[id]);
  await c.query('COMMIT');
  return Object.freeze({paymentId:id,method:'hosted_checkout' as const,replayed:Boolean(existing),executable:false as const,testOnly:true as const,commercialReady:false as const});
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
