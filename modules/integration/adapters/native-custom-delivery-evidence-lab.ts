/** Record only an independently verified configured delivery plan.
 * Read after restart is evidence, not authorization to create an order.
 * The live review must still be revalidated at reservation. */
import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {resolveLinkedBuyer} from './catalog-checkout-lab.js';
import {createNativeFoodDeliveryPreviewLab} from './telegram-native-food-delivery-preview-lab.js';
import {validUuid} from '../src/events.js';
type Config=Parameters<typeof createNativeFoodDeliveryPreviewLab>[0];
type Prepare=ReturnType<typeof createNativeFoodDeliveryPreviewLab>['prepareCustomizedCheckout'];
type Plan=Awaited<ReturnType<Prepare>>;
type Snapshot=Omit<Plan,'reviewExpires'>;
type Row={operation_id:string;m4_customer_id:string;m1_buyer_id:string;fingerprint:string;snapshot_digest:string;snapshot:Snapshot;reviewed_until:Date;recorded_at:Date};
function stable(v:unknown):unknown{
 if(Array.isArray(v))return v.map(stable);
 if(v!==null&&typeof v==='object')return Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,stable(x)]));
 return v;
}
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(stable(v))).digest('hex');
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_PLAN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_PLAN_ONLY'||process.env.TALA_NATIVE_FOOD_CUSTOM_DELIVERY_EVIDENCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_CUSTOM_DELIVERY_EVIDENCE_ONLY')throw Error('NATIVE_CUSTOM_DELIVERY_EVIDENCE_DISABLED');
}
async function owner(c:Config,db:PoolClient,token:string){
 const actor=await requireLabAccountRole(c.usersPool,{sessionToken:token,secret:c.usersPasswordPepper,allowedRoles:['customer']});
 const buyer=await resolveLinkedBuyer(c,token,db);
 return {actor:actor.userId,buyer};
}
async function tx<T>(c:Config,work:(db:PoolClient)=>Promise<T>){
 guard();
 for(const [pool,name] of [[c.integrationPool,'tala_integration_v2_test'],[c.usersPool,'tala_users_v2_test'],[c.ordersPool,'tala_core_v2_test']] as const){
 const r=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(r?.db!==name||r.local!==true)throw Error('NATIVE_CUSTOM_DELIVERY_EVIDENCE_DB_ONLY');
 }
 const db=await c.integrationPool.connect();
 try{await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='12000ms'");
 const result=await work(db);await db.query('COMMIT');return result;
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}
const select='SELECT * FROM tala_integration_v2.native_food_custom_delivery_evidence ';
function receipt(r:Row,replayed:boolean){
 if(r.operation_id!==r.snapshot.operationId||r.snapshot.customization.evidenceId!==r.operation_id||r.snapshot_digest!==digest(r.snapshot))throw Error('NATIVE_CUSTOM_DELIVERY_EVIDENCE_CONFLICT');
 return {operationId:r.operation_id,snapshot:r.snapshot,recordedAt:r.recorded_at.toISOString(),firstReviewedUntil:r.reviewed_until.toISOString(),replayed,executable:false as const,commercialReady:false as const,testOnly:true as const};
}
export function createNativeCustomDeliveryEvidenceLab(c:Config){
 const preview=createNativeFoodDeliveryPreviewLab(c);
 return {
 async record(sessionToken:string,input:Parameters<Prepare>[1],review:Parameters<Prepare>[2],expectedTotalMinor:string){
  guard();
  // No integration connection held while preview independently reads M1/M6/M7.
  const plan=await preview.prepareCustomizedCheckout(sessionToken,input,review,expectedTotalMinor);
  const {reviewExpires,...snapshot}=plan;
  const hash=digest(snapshot);
  return tx(c,async db=>{
   const {actor,buyer}=await owner(c,db,sessionToken);
   const inserted=await db.query<Row>(`INSERT INTO tala_integration_v2.native_food_custom_delivery_evidence(operation_id,m4_customer_id,m1_buyer_id,fingerprint,snapshot_digest,snapshot,reviewed_until)
    SELECT $1,$2,$3,$4,$5,$6::jsonb,$7::timestamptz WHERE clock_timestamp()<$7::timestamptz AND $7::timestamptz<=clock_timestamp()+interval '5 minutes'
    ON CONFLICT DO NOTHING RETURNING *`,[plan.operationId,actor,buyer,review.fingerprint,hash,JSON.stringify(snapshot),new Date(reviewExpires)]);
   if(inserted.rows[0])return receipt(inserted.rows[0],false);
   const row=(await db.query<Row>(select+'WHERE operation_id=$1 AND m4_customer_id=$2 AND m1_buyer_id=$3',[plan.operationId,actor,buyer])).rows[0];
   if(!row||reviewExpires<=Date.now()||row.fingerprint!==review.fingerprint||row.snapshot_digest!==hash)throw Error('NATIVE_CUSTOM_DELIVERY_EVIDENCE_CONFLICT');
   return receipt(row,true);
  });
 },
 async read(sessionToken:string,operationId:string){
  guard();validUuid(operationId);
  return tx(c,async db=>{
   const {actor,buyer}=await owner(c,db,sessionToken);
   const row=(await db.query<Row>(select+'WHERE operation_id=$1 AND m4_customer_id=$2 AND m1_buyer_id=$3',[operationId,actor,buyer])).rows[0];
   return row?receipt(row,true):null;
  });
 }
 };
}
