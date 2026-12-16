/** Channel-neutral table/session service. M1 remains the sole order owner.
 * Internal trusted host only. Auth ports MUST resolve real authenticated M4
 * identities and current M6 branch permissions; never accept chat-provided actor IDs.
 * No synthetic data, external sends, order or monetary writes.
 */
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {validUuid,IntegrationError} from './events.js';
type Scope={storeId:string;branchId:string};
type AuthPorts={
 authorizeStaff:(credential:unknown,scope:Scope)=>Promise<{actorId:string}>;
 authenticateCustomer:(credential:unknown)=>Promise<{customerId:string}>;
 /** Trusted host check of the canonical M1 orders, not a caller assertion. */
 assertCloseReady?:(input:Scope&{tableId:string;sessionId:string},connection:PoolClient)=>Promise<void>;
};
type TableRow={id:string;store_id:string;branch_id:string;label:string;capacity:number;version:number;enabled:boolean};
type SessionRow={id:string;capacity:number;version:number};
const fail=(code:string):never=>{throw new IntegrationError(code);};
const hash=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const tableLabel=(v:unknown)=>{
 if(typeof v!=='string'||v.trim().length<1||v.trim().length>80||/[\p{Cc}\p{Cf}]/u.test(v))return fail('DINE_IN_LABEL_INVALID');
 return v.trim().normalize('NFC');
};
const scope=(s:Scope):Scope=>({storeId:validUuid(s.storeId),branchId:validUuid(s.branchId)});
const capacity=(n:unknown):number=>{
 if(typeof n!=='number'||!Number.isInteger(n)||n<1||n>200)return fail('DINE_IN_CAPACITY_INVALID');
 return n;
};
export function dineInQrDigest(token:unknown):string{
 if(typeof token!=='string'||!/^t1_[A-Za-z0-9_-]{43}$/.test(token))return fail('DINE_IN_QR_INVALID');
 return hash(token);
}
export function issueDineInQrToken(key:Buffer,actorId:string,operationId:string,branch:Scope):string{
 if(!Buffer.isBuffer(key)||key.length!==32)return fail('DINE_IN_QR_KEY_INVALID');
 const s=scope(branch);
 return 't1_'+createHmac('sha256',key).update(JSON.stringify(['dine-in-qr:v1',validUuid(actorId),validUuid(operationId),s.storeId,s.branchId])).digest('base64url');
}
async function tx<T>(pool:Pool,work:(c:PoolClient)=>Promise<T>,readOnly=false):Promise<T>{
 const c=await pool.connect();
 try{
  await c.query(readOnly?'BEGIN READ ONLY':'BEGIN');
  await c.query("SET LOCAL statement_timeout='8000ms'");
  await c.query("SET LOCAL lock_timeout='3000ms'");
  const result=await work(c);await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
async function once<T extends Record<string,unknown>>(c:PoolClient,actor:string,operation:string,request:unknown,work:()=>Promise<T>):Promise<T>{
 const fingerprint=hash(JSON.stringify(request));
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,936))',[actor+':'+operation]);
 const prior=(await c.query<{request_digest:string;result:T}>('SELECT request_digest,result FROM tala_integration_v2.dine_in_operations WHERE actor_id=$1 AND operation_id=$2',[actor,operation])).rows[0];
 if(prior){if(prior.request_digest!==fingerprint)return fail('DINE_IN_IDEMPOTENCY_CONFLICT');return prior.result;}
 const result=await work();
 await c.query('INSERT INTO tala_integration_v2.dine_in_operations(actor_id,operation_id,request_digest,result) VALUES($1,$2,$3,$4::jsonb)',[actor,operation,fingerprint,JSON.stringify(result)]);
 return result;
}
const projection=(r:TableRow)=>({tableId:r.id,storeId:r.store_id,branchId:r.branch_id,label:r.label,capacity:r.capacity,version:r.version,enabled:r.enabled});
async function staffTable(c:PoolClient,s:Scope,id:string){
 const t=(await c.query<TableRow>('SELECT * FROM tala_integration_v2.dine_in_tables WHERE id=$1 AND store_id=$2 AND branch_id=$3 FOR UPDATE',[id,s.storeId,s.branchId])).rows[0];
 if(!t||!t.enabled)return fail('DINE_IN_TABLE_UNAVAILABLE');return t;
}
async function qrTable(c:PoolClient,digest:string,lock:boolean){
 const t=(await c.query<TableRow>('SELECT * FROM tala_integration_v2.dine_in_tables WHERE qr_digest=$1 AND enabled'+(lock?' FOR UPDATE':''),[digest])).rows[0];
 if(!t)return fail('DINE_IN_TABLE_UNAVAILABLE');return t;
}
async function activeSession(c:PoolClient,tableId:string){
 return (await c.query<SessionRow>('SELECT id,capacity,version FROM tala_integration_v2.dine_in_sessions WHERE table_id=$1 AND closed_at IS NULL',[tableId])).rows[0];
}
// Host-only self-service proof. It authenticates the scanned visit, not physical presence.
const admissionTtlMs=120_000;
function admissionMac(key:Buffer,actor:string,table:TableRow,session:SessionRow,digest:string,operationId:string,expiresAt:number){
 return createHmac('sha256',key).update(JSON.stringify(['dine-in-self-service-admission:v1',actor,table.store_id,table.branch_id,table.id,table.version,session.id,session.version,digest,operationId,expiresAt])).digest('hex');
}
function issueAdmission(key:Buffer,actor:string,table:TableRow,session:SessionRow,digest:string,now:number){
 const operationId=randomUUID(),expiresAt=now+admissionTtlMs;
 return {admissionOperationId:operationId,admissionProof:expiresAt+'.'+admissionMac(key,actor,table,session,digest,operationId,expiresAt)};
}
function verifyAdmission(key:Buffer,actor:string,table:TableRow,session:SessionRow,digest:string,op:string,proof:unknown,now:number){
 if(typeof proof!=='string'||!/^\d{13}\.[a-f0-9]{64}$/.test(proof))return false;
 const [raw,mac]=proof.split('.'),expiresAt=Number(raw);
 if(!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt>now+admissionTtlMs)return false;
 return timingSafeEqual(Buffer.from(mac!,'hex'),Buffer.from(admissionMac(key,actor,table,session,digest,op,expiresAt),'hex'));
}
export function createDineInTableService(config:{pool:Pool;qrKey:Buffer;auth:AuthPorts;requireAdmissionProof?:boolean}){
 if(!Buffer.isBuffer(config.qrKey)||config.qrKey.length!==32||typeof config.auth?.authorizeStaff!=='function'||typeof config.auth?.authenticateCustomer!=='function')return fail('DINE_IN_CONFIG_INVALID');
 const {pool,auth}=config,key=Buffer.from(config.qrKey);
 return Object.freeze({
 async registerTable(credential:unknown,input:Scope&{operationId:string;label:string;capacity:number}){
  const s=scope(input),op=validUuid(input.operationId),label=tableLabel(input.label),seats=capacity(input.capacity);
  const actor=validUuid((await auth.authorizeStaff(credential,s)).actorId);
  const token=issueDineInQrToken(key,actor,op,s),digest=dineInQrDigest(token);
  return tx(pool,async c=>{
   const result=await once(c,actor,op,['register-table',s,label,seats,digest],async()=>{
    const row=(await c.query<TableRow>('INSERT INTO tala_integration_v2.dine_in_tables(id,store_id,branch_id,label,capacity,qr_digest) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[randomUUID(),s.storeId,s.branchId,label,seats,digest])).rows[0];
    if(!row)return fail('DINE_IN_TABLE_UNAVAILABLE');return projection(row);
   });
   const current=await staffTable(c,s,result.tableId);
   // A historical operation must not disclose a revoked QR.
   const match=await c.query('SELECT 1 FROM tala_integration_v2.dine_in_tables WHERE id=$1 AND qr_digest=$2',[current.id,digest]);
   if(!match.rowCount)return fail('DINE_IN_QR_REVOKED');
   return {...projection(current),qrToken:token};
  });
 },
 async rotateQr(credential:unknown,input:Scope&{operationId:string;tableId:string;expectedVersion:number}){
  const s=scope(input),id=validUuid(input.tableId),op=validUuid(input.operationId);
  if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1)return fail('DINE_IN_VERSION_INVALID');
  const actor=validUuid((await auth.authorizeStaff(credential,s)).actorId);
  const token=issueDineInQrToken(key,actor,op,s),digest=dineInQrDigest(token);
  return tx(pool,async c=>{
   await once(c,actor,op,['rotate-qr',s,id,input.expectedVersion,digest],async()=>{
    const current=await staffTable(c,s,id);
    if(current.version!==input.expectedVersion)return fail('DINE_IN_VERSION_CONFLICT');
    await c.query('UPDATE tala_integration_v2.dine_in_tables SET qr_digest=$2,version=version+1 WHERE id=$1',[id,digest]);
    return {tableId:id};
   });
   const current=await staffTable(c,s,id);
   if(!(await c.query('SELECT 1 FROM tala_integration_v2.dine_in_tables WHERE id=$1 AND qr_digest=$2',[id,digest])).rowCount)return fail('DINE_IN_QR_REVOKED');
   return {...projection(current),qrToken:token};
  });
 },
 async openSession(credential:unknown,input:Scope&{tableId:string;operationId:string}){
  const s=scope(input),id=validUuid(input.tableId),op=validUuid(input.operationId);
  const actor=validUuid((await auth.authorizeStaff(credential,s)).actorId);
  return tx(pool,c=>once(c,actor,op,['open-session',s,id],async()=>{
   const table=await staffTable(c,s,id);
   if(await activeSession(c,id))return fail('DINE_IN_SESSION_ALREADY_OPEN');
   const sessionId=randomUUID();
   await c.query('INSERT INTO tala_integration_v2.dine_in_sessions(id,store_id,branch_id,table_id,capacity,opened_by) VALUES($1,$2,$3,$4,$5,$6)',[sessionId,s.storeId,s.branchId,id,table.capacity,actor]);
   return {sessionId,tableId:id,capacity:table.capacity};
  }));
 },
 // QR is only a locator, never proof of physical presence or role.
 async previewTable(credential:unknown,token:string){
  const actor=validUuid((await auth.authenticateCustomer(credential)).customerId);
  const digest=dineInQrDigest(token);
  return tx(pool,async c=>{
   const table=await qrTable(c,digest,false),session=await activeSession(c,table.id);
   return {...projection(table),sessionId:session?.id??null,sessionCapacity:session?.capacity??null,...(config.requireAdmissionProof===true&&session?issueAdmission(key,actor,table,session,digest,Date.now()):{})};
  },true);
 },
 async joinSession(credential:unknown,input:{qrToken:string;confirmedSessionId:string;operationId:string;admissionProof?:string}){
  const actor=validUuid((await auth.authenticateCustomer(credential)).customerId);
  const digest=dineInQrDigest(input.qrToken),sessionId=validUuid(input.confirmedSessionId),op=validUuid(input.operationId);
  return tx(pool,async c=>{
   // Keep operation-before-table lock order identical to staff operations.
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,936))',[actor+':'+op]);
   // Serializes all joins and session changes for this table across processes.
   const table=await qrTable(c,digest,true),session=await activeSession(c,table.id);
   if(!session||session.id!==sessionId)return fail('DINE_IN_SESSION_CHANGED');
   if(config.requireAdmissionProof===true&&!verifyAdmission(key,actor,table,session,digest,op,input.admissionProof,Date.now()))return fail('DINE_IN_ADMISSION_REQUIRED');
   return once(c,actor,op,['join-session',table.id,sessionId,digest],async()=>{
    const prior=await c.query('SELECT 1 FROM tala_integration_v2.dine_in_participants WHERE session_id=$1 AND customer_id=$2',[sessionId,actor]);
    if(!prior.rowCount){
     const count=(await c.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.dine_in_participants WHERE session_id=$1',[sessionId])).rows[0]?.n;
     if(count===undefined||count>=session.capacity)return fail('DINE_IN_SESSION_FULL');
     await c.query('INSERT INTO tala_integration_v2.dine_in_participants(session_id,customer_id) VALUES($1,$2)',[sessionId,actor]);
    }
    return {sessionId,tableId:table.id,storeId:table.store_id,branchId:table.branch_id,joined:true as const};
   });
  });
 },
 /** Durable context, only for the authenticated participant of this active visit.
  * No QR required after joining; no other customer identifiers are returned.
  */
 async readCustomerSession(credential:unknown,rawSessionId:string){
  const customerId=validUuid((await auth.authenticateCustomer(credential)).customerId);
  const sessionId=validUuid(rawSessionId);
  return tx(pool,async c=>{
   const row=(await c.query<{session_id:string;table_id:string;store_id:string;branch_id:string;label:string;capacity:number;version:number}>(
    'SELECT s.id AS session_id,t.id AS table_id,s.store_id,s.branch_id,t.label,s.capacity,s.version FROM tala_integration_v2.dine_in_sessions s JOIN tala_integration_v2.dine_in_tables t ON t.id=s.table_id JOIN tala_integration_v2.dine_in_participants p ON p.session_id=s.id WHERE s.id=$1 AND p.customer_id=$2 AND s.closed_at IS NULL AND t.enabled',[sessionId,customerId])).rows[0];
   if(!row)return fail('DINE_IN_SESSION_UNAVAILABLE');
   return {sessionId:row.session_id,tableId:row.table_id,storeId:row.store_id,branchId:row.branch_id,label:row.label,capacity:row.capacity,sessionVersion:row.version};
  },true);
 },
 /** Compact staff view: table/session and guest count, not private identities.
  * Cursor is scoped to the requested branch; no QR secret in the projection.
  */
 async listStaffTables(credential:unknown,input:Scope&{limit?:number;afterTableId?:string}){
  const s=scope(input),limit=input.limit??25,after=input.afterTableId===undefined?null:validUuid(input.afterTableId);
  if(!Number.isSafeInteger(limit)||limit<1||limit>50)return fail('DINE_IN_PAGE_INVALID');
  validUuid((await auth.authorizeStaff(credential,s)).actorId);
  return tx(pool,async c=>{
   if(after&&!(await c.query('SELECT 1 FROM tala_integration_v2.dine_in_tables WHERE id=$1 AND store_id=$2 AND branch_id=$3 AND enabled',[after,s.storeId,s.branchId])).rowCount)return fail('DINE_IN_CURSOR_INVALID');
   const rows=(await c.query<TableRow&{session_id:string|null;session_capacity:number|null;session_version:number|null;guest_count:number}>(
    'SELECT t.id,t.store_id,t.branch_id,t.label,t.capacity,t.version,t.enabled,s.id AS session_id,s.capacity AS session_capacity,s.version AS session_version,(SELECT count(*)::int FROM tala_integration_v2.dine_in_participants p WHERE p.session_id=s.id) AS guest_count FROM tala_integration_v2.dine_in_tables t LEFT JOIN tala_integration_v2.dine_in_sessions s ON s.table_id=t.id AND s.closed_at IS NULL WHERE t.store_id=$1 AND t.branch_id=$2 AND t.enabled AND ($3::uuid IS NULL OR t.id>$3) ORDER BY t.id LIMIT $4',[s.storeId,s.branchId,after,limit+1])).rows;
   const page=rows.slice(0,limit);
   return {tables:page.map(r=>({...projection(r),sessionId:r.session_id,sessionCapacity:r.session_capacity,sessionVersion:r.session_version,guestCount:r.guest_count})),nextCursor:rows.length>limit?page.at(-1)!.id:null};
  },true);
 }
 ,
 /** Serialize with checkout binding and joins; all unresolved intents block.
  * A host without the canonical M1 check can never close a visit. */
 async closeSession(credential:unknown,input:Scope&{tableId:string;sessionId:string;expectedVersion:number;operationId:string}){
  if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_CLOSE_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_CLOSE_ONLY'||typeof auth.assertCloseReady!=='function')return fail('DINE_IN_CLOSE_DISABLED');
  const s=scope(input),id=validUuid(input.tableId),sessionId=validUuid(input.sessionId),op=validUuid(input.operationId);
  if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1)return fail('DINE_IN_VERSION_INVALID');
  const actor=validUuid((await auth.authorizeStaff(credential,s)).actorId);
  return tx(pool,c=>once(c,actor,op,['close-session',s,id,sessionId,input.expectedVersion],async()=>{
   const local=(await c.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(local?.db!=='tala_integration_v2_test'||local.local!==true)return fail('DINE_IN_CLOSE_DISABLED');
   await staffTable(c,s,id);
   const visit=(await c.query<{version:number}>('SELECT version FROM tala_integration_v2.dine_in_sessions WHERE id=$1 AND table_id=$2 AND store_id=$3 AND branch_id=$4 AND closed_at IS NULL FOR UPDATE',[sessionId,id,s.storeId,s.branchId])).rows[0];
   if(!visit)return fail('DINE_IN_SESSION_CHANGED');
   if(visit.version!==input.expectedVersion)return fail('DINE_IN_VERSION_CONFLICT');
   const blocked=await c.query(`SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings b
    JOIN tala_integration_v2.stripe_test_checkout_intents i ON i.intent_id=b.intent_id
    WHERE b.session_id=$1 AND (i.state NOT IN ('verified','expired')
    OR (i.state='verified' AND (i.m1_order_id IS NULL OR i.m8_payment_id IS NULL))) LIMIT 1`,[sessionId]);
   if(blocked.rowCount)return fail('DINE_IN_CLOSE_PENDING_CHECKOUT');
   await auth.assertCloseReady!({...s,tableId:id,sessionId},c);
   const result=await c.query('UPDATE tala_integration_v2.dine_in_sessions SET closed_at=clock_timestamp(),closed_by=$2,version=version+1 WHERE id=$1 AND closed_at IS NULL AND version=$3',[sessionId,actor,input.expectedVersion]);
   if(result.rowCount!==1)return fail('DINE_IN_SESSION_CHANGED');
   return {sessionId,tableId:id,closed:true as const,sessionVersion:input.expectedVersion+1,testOnly:true as const,commercialReady:false as const};
  }));
 }
 });
}
