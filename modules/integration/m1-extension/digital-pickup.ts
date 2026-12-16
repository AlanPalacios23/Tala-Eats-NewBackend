/** Temporary M1 lab extension; preserves the pinned M1 source tree.
 * Reuses the canonical order state machine. Not a public or production port.
 */
import {createHash,randomBytes,randomInt,scrypt as scryptCb,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import type {Pool,PoolClient} from 'pg';
import {OrderServiceError} from '../../../src/modules/orders/checkout.ts';
import {transitionOrder,OrderTransitionError} from '../../../src/modules/orders/order-machine.ts';
import type {OrderStatus,Fulfillment,PaymentMethod} from '../../../src/modules/orders/order-machine.ts';

const scrypt=promisify(scryptCb);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const keyPattern=/^[a-zA-Z0-9_.:-]{16,128}$/;
type Role='customer'|'merchant';
type Row={id:string;buyer_id:string;restaurant_id:string;fulfillment:Fulfillment;
  status:OrderStatus;payment_method:PaymentMethod;payment_status:string;
  total_minor:string;version:string};
type Command={orderId:string;actorId:string;commandKey:string;expectedVersion:bigint};
type Result={orderId:string;status:OrderStatus;version:bigint;replayed:boolean};
const codeKey=(kind:string,cmd:Command)=>createHash('sha256')
  .update([kind,cmd.orderId.toLowerCase(),cmd.actorId.toLowerCase(),cmd.commandKey].join('|')).digest('hex');
function validateCommand(cmd:Command):void{
  if(!uuid.test(cmd.orderId)||!uuid.test(cmd.actorId)||
    !keyPattern.test(cmd.commandKey)||typeof cmd.expectedVersion!=='bigint'||
    cmd.expectedVersion<1n)throw new OrderServiceError('COMMAND_INVALID');
}
async function begin(client:PoolClient){
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout='3000ms'");
  await client.query("SET LOCAL statement_timeout='10000ms'");
  await client.query("SET LOCAL idle_in_transaction_session_timeout='15000ms'");
}
async function lockedOrder(client:PoolClient,orderId:string):Promise<Row>{
  const r=await client.query<Row>(
    'SELECT id,buyer_id,restaurant_id,fulfillment,status,payment_method,payment_status,total_minor,version FROM tala_core_v2.orders WHERE id=$1::uuid FOR UPDATE',
    [orderId]);
  if(!r.rows[0])throw new OrderServiceError('ORDER_NOT_FOUND');
  return r.rows[0];
}
async function authorized(client:PoolClient,order:Row,id:string,role:Role){
  const actor=await client.query('SELECT 1 FROM tala_core_v2.accounts WHERE id=$1::uuid AND role=$2 AND is_active=true FOR SHARE',[id,role]);
  if(!actor.rowCount)throw new OrderServiceError('ORDER_NOT_FOUND');
  if(role==='customer'){
    if(order.buyer_id!==id)throw new OrderServiceError('ORDER_NOT_FOUND');
  }else if(role==='merchant'){
    const m=await client.query(`
      SELECT 1 FROM tala_core_v2.restaurant_memberships
      WHERE restaurant_id=$1::uuid AND member_id=$2::uuid AND is_active=true FOR SHARE`,
      [order.restaurant_id,id]);
    if(!m.rowCount)throw new OrderServiceError('ORDER_NOT_FOUND');
  }
}
async function event(client:PoolClient,order:Row,eventKey:string,kind:string,
  from:OrderStatus,to:OrderStatus,role:Role,id:string,data:Record<string,unknown>){
  await client.query(`
    INSERT INTO tala_core_v2.order_events
      (order_id,event_key,previous_status,new_status,actor_role,actor_id,data)
    VALUES($1::uuid,$2,$3,$4,$5,$6::uuid,$7::jsonb)`,
    [order.id,eventKey,from,to,role,id,JSON.stringify(data)]);
  await client.query(`
    INSERT INTO tala_core_v2.outbox(aggregate_id,event_key,event_type,payload)
    VALUES($1::uuid,$2,$3,$4::jsonb)`,
    [order.id,eventKey,kind,JSON.stringify({
      orderId:order.id,from,to,version:data.version??order.version
    })]);
}
async function checkReplay(client:PoolClient,order:Row,k:string,
  cmd:Command,target:OrderStatus):Promise<{status:OrderStatus;version:bigint}|null>{
  const r=await client.query<{actor_id:string;new_status:OrderStatus;
    data:{expectedVersion?:string;version?:string}}>(`
    SELECT actor_id,new_status,data FROM tala_core_v2.order_events
    WHERE order_id=$1::uuid AND event_key=$2`,[order.id,k]);
  if(!r.rows[0])return null;
  if(r.rows[0].actor_id!==cmd.actorId||r.rows[0].new_status!==target||
     r.rows[0].data?.expectedVersion!==String(cmd.expectedVersion)||
     !r.rows[0].data.version||!/^[1-9]\d*$/.test(r.rows[0].data.version))
    throw new OrderServiceError('IDEMPOTENCY_CONFLICT');
  return {status:r.rows[0].new_status,version:BigInt(r.rows[0].data.version)};
}
function checkVersion(order:Row,cmd:Command){
  if(BigInt(order.version)!==cmd.expectedVersion)
    throw new OrderServiceError('ORDER_VERSION_CONFLICT');
}
function transit(order:Row,to:OrderStatus,role:'system'|'driver'|'merchant',
  proof:{paymentVerified?:boolean;pickupProofVerified?:boolean;deliveryPinVerified?:boolean}={}){
  try{transitionOrder({
    current:order.status,target:to,fulfillment:order.fulfillment,
    paymentMethod:order.payment_method,actor:role,...proof
  });}catch(error){
    if(error instanceof OrderTransitionError)
      throw new OrderServiceError(error.code);
    throw error;
  }
}

/** Digital pickup is isolated LAB only. Caller must independently verify M8
 * Stripe TEST payment and M6 hold before calling; never use cash evidence. */
async function digitalPickupGate(client:PoolClient){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_DIGITAL_HANDOFF_APPROVAL!=='I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_ONLY')throw new OrderServiceError('DIGITAL_HANDOFF_LAB_ONLY');
 const r=await client.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(r.rows[0]?.name!=='tala_core_v2_test'||r.rows[0]?.local!==true)throw new OrderServiceError('DIGITAL_HANDOFF_LAB_ONLY');
}
type DigitalPin={pin_salt:string;pin_hash:string;expired:boolean;failures:number;consumed_at:Date|null};
export async function issueLabDigitalPickupPin(pool:Pool,buyerId:string,orderId:string){
 if(!uuid.test(buyerId)||!uuid.test(orderId))throw new OrderServiceError('COMMAND_INVALID');
 const client=await pool.connect();
 try{
  await begin(client);await digitalPickupGate(client);
  const order=await lockedOrder(client,orderId);
  await authorized(client,order,buyerId,'customer');
  if(order.fulfillment!=='pickup'||order.status!=='ready'||order.payment_method!=='stripe'||order.payment_status!=='paid')throw new OrderServiceError('DIGITAL_HANDOFF_NOT_READY');
  // Check budget under the same order lock before doing expensive scrypt.
  const budget=await client.query('SELECT 1 FROM tala_core_v2.digital_pickup_pins WHERE order_id=$1::uuid AND (consumed_at IS NOT NULL OR (generation_count>=6 AND window_started_at>clock_timestamp()-interval \'10 minutes\'))',[orderId]);
  if(budget.rowCount)throw new OrderServiceError('PIN_GENERATION_RATE_LIMITED');
  const pin=String(randomInt(10000000,100000000)),salt=randomBytes(16).toString('hex');
  const digest=(await scrypt(pin,salt,64) as Buffer).toString('hex');
  const saved=await client.query("INSERT INTO tala_core_v2.digital_pickup_pins(order_id,pin_salt,pin_hash,expires_at) VALUES($1::uuid,$2,$3,clock_timestamp()+interval '10 minutes') ON CONFLICT(order_id) DO UPDATE SET pin_salt=EXCLUDED.pin_salt,pin_hash=EXCLUDED.pin_hash,expires_at=EXCLUDED.expires_at,failures=0,generation_count=CASE WHEN digital_pickup_pins.window_started_at<=clock_timestamp()-interval '10 minutes' THEN 1 ELSE digital_pickup_pins.generation_count+1 END,window_started_at=CASE WHEN digital_pickup_pins.window_started_at<=clock_timestamp()-interval '10 minutes' THEN clock_timestamp() ELSE digital_pickup_pins.window_started_at END WHERE digital_pickup_pins.consumed_at IS NULL AND (digital_pickup_pins.generation_count<6 OR digital_pickup_pins.window_started_at<=clock_timestamp()-interval '10 minutes') RETURNING order_id",[orderId,salt,digest]);
  if(saved.rowCount!==1)throw new OrderServiceError('PIN_GENERATION_RATE_LIMITED');
  await event(client,order,createHash('sha256').update('digital-pin-issued|'+orderId+'|'+salt).digest('hex'),'order.digital_pin.issued.test',order.status,order.status,'customer',buyerId,{expiresInSeconds:600,testOnly:true});
  await client.query('COMMIT');return {orderId,pin,expiresInSeconds:600,testOnly:true as const};
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
export async function finishLabDigitalPickup(pool:Pool,cmd:Command,pin:string):Promise<Result>{
 validateCommand(cmd);
 if(typeof pin!=='string'||!/^\d{8}$/.test(pin))throw new OrderServiceError('PIN_INVALID');
 const client=await pool.connect();let committed=false;
 try{
  await begin(client);await digitalPickupGate(client);
  const order=await lockedOrder(client,cmd.orderId);
  await authorized(client,order,cmd.actorId,'merchant');
  if(order.fulfillment!=='pickup'||order.payment_method!=='stripe'||order.payment_status!=='paid')throw new OrderServiceError('DIGITAL_HANDOFF_NOT_READY');
  const k=codeKey('order.digital_pickup.test.v1',cmd);
  const replay=await checkReplay(client,order,k,cmd,'delivered');
  const h=(await client.query<DigitalPin>('SELECT pin_salt,pin_hash,expires_at<=clock_timestamp() AS expired,failures,consumed_at FROM tala_core_v2.digital_pickup_pins WHERE order_id=$1::uuid FOR UPDATE',[order.id])).rows[0];
  if(replay){
   if(!h?.consumed_at||!timingSafeEqual(await scrypt(pin,h.pin_salt,64) as Buffer,Buffer.from(h.pin_hash,'hex')))throw new OrderServiceError('IDEMPOTENCY_CONFLICT');
   await client.query('COMMIT');committed=true;return {orderId:order.id,...replay,replayed:true};
  }
  checkVersion(order,cmd);
  if(order.status!=='ready')throw new OrderServiceError('DIGITAL_HANDOFF_NOT_READY');
  if(!h||h.consumed_at||h.expired)throw new OrderServiceError('PIN_MISSING_OR_EXPIRED');
  if(h.failures>=5)throw new OrderServiceError('PIN_ATTEMPTS_EXCEEDED');
  if(!timingSafeEqual(await scrypt(pin,h.pin_salt,64) as Buffer,Buffer.from(h.pin_hash,'hex'))){
   await client.query('UPDATE tala_core_v2.digital_pickup_pins SET failures=failures+1 WHERE order_id=$1::uuid',[order.id]);
   await client.query('COMMIT');committed=true;throw new OrderServiceError('PIN_INVALID');
  }
  transit(order,'delivered','merchant',{paymentVerified:true,pickupProofVerified:true});
  const next=await client.query<{version:string}>("UPDATE tala_core_v2.orders SET status='delivered',version=version+1,updated_at=now() WHERE id=$1::uuid RETURNING version",[order.id]);
  await client.query('UPDATE tala_core_v2.digital_pickup_pins SET consumed_at=clock_timestamp() WHERE order_id=$1::uuid',[order.id]);
  await event(client,order,k,'order.digital_pickup.delivered.test',order.status,'delivered','merchant',cmd.actorId,{expectedVersion:String(cmd.expectedVersion),version:next.rows[0]!.version,pinVerified:true,testOnly:true,paymentMethod:'stripe',settlementPerformed:false});
  await client.query('COMMIT');committed=true;return {orderId:order.id,status:'delivered',version:BigInt(next.rows[0]!.version),replayed:false};
 }catch(e){if(!committed)await client.query('ROLLBACK');throw e;}finally{client.release();}
}
