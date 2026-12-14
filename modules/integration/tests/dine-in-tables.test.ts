import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {writeOwnGroupDraft} from '../adapters/dine-in-group-draft-write.js';
import {createDineInTableService,dineInQrDigest,issueDineInQrToken} from '../src/dine-in-tables.js';
const id=():string=>randomUUID();
test('dine-in QR is opaque, channel-safe, operation-scoped and deterministic for replay',()=>{
 const key=randomBytes(32),actor=id(),op=id(),scope={storeId:id(),branchId:id()};
 const token=issueDineInQrToken(key,actor,op,scope);
 assert.match(token,/^t1_[A-Za-z0-9_-]{43}$/);
 assert.equal(token.length,46);
 assert.equal(issueDineInQrToken(key,actor,op,scope),token);
 assert.notEqual(issueDineInQrToken(key,actor,id(),scope),token);
 assert.notEqual(issueDineInQrToken(key,actor,op,{...scope,branchId:id()}),token);
 assert.notEqual(issueDineInQrToken(randomBytes(32),actor,op,scope),token);
 assert.match(dineInQrDigest(token),/^[a-f0-9]{64}$/);
 assert.throws(()=>dineInQrDigest('https://example.test/'+token),/DINE_IN_QR_INVALID/);
 assert.throws(()=>issueDineInQrToken(Buffer.alloc(31),actor,op,scope),/DINE_IN_QR_KEY_INVALID/);
});
const url=process.env.INTEGRATION_CI_URL??'';
test('dine-in permanent registry admits 20 concurrent guests, rejects excess and cross-branch operations, replays without duplicates and revokes QR',{skip:!url.includes('/tala_integration_v2_test'),timeout:60000},async()=>{
 const pool=new pg.Pool({connectionString:url,max:10});
 const staff=id(),s={storeId:id(),branchId:id()},other={storeId:id(),branchId:id()};
 const guests=Array.from({length:21},id);
 // Trusted host contract fixture. Does not certify M4/M6 production authentication.
 const auth={
  authorizeStaff:async(credential:unknown,scope:typeof s)=>{
   if(credential!==staff||scope.storeId!==s.storeId||scope.branchId!==s.branchId)throw Error('STAFF_FORBIDDEN');
   return {actorId:staff};
  },
  authenticateCustomer:async(credential:unknown)=>{
   if(typeof credential!=='string'||!guests.includes(credential))throw Error('CUSTOMER_FORBIDDEN');
   return {customerId:credential};
  }
 };
 const key=randomBytes(32),service=createDineInTableService({pool,qrKey:key,auth});
 const registration={...s,operationId:id(),label:'Mesa grupo',capacity:20};
 try{
  await assert.rejects(service.registerTable(staff,{...registration,...other}),/STAFF_FORBIDDEN/);
  await assert.rejects(service.registerTable(staff,{...registration,capacity:0}),/CAPACITY_INVALID/);
  const table=await service.registerTable(staff,registration);
  assert.deepEqual(await service.registerTable(staff,registration),table);
  await assert.rejects(service.registerTable(staff,{...registration,capacity:19}),/IDEMPOTENCY_CONFLICT/);
  assert.equal((await pool.query('SELECT 1 FROM tala_integration_v2.dine_in_tables WHERE id=$1 AND qr_digest=$2',[table.tableId,dineInQrDigest(table.qrToken)])).rowCount,1);
  const preview=await service.previewTable(guests[0],table.qrToken);assert.equal(preview.sessionId,null);
  await assert.rejects(service.previewTable(staff,table.qrToken),/CUSTOMER_FORBIDDEN/);
  const openInput={...s,tableId:table.tableId,operationId:id()};
  const session=await service.openSession(staff,openInput);
  assert.deepEqual(await service.openSession(staff,openInput),session);
  await assert.rejects(service.openSession(staff,{...openInput,operationId:id()}),/SESSION_ALREADY_OPEN/);
  const attempts=guests.map(customerId=>({customerId,input:{qrToken:table.qrToken,confirmedSessionId:session.sessionId,operationId:id()}}));
  await assert.rejects(service.joinSession(guests[0],{...attempts[0]!.input,confirmedSessionId:id()}),/SESSION_CHANGED/);
  const results=await Promise.allSettled(attempts.map(a=>service.joinSession(a.customerId,a.input)));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,20);
  const rejected=results.filter(x=>x.status==='rejected');assert.equal(rejected.length,1);assert.match(String(rejected[0]!.reason),/SESSION_FULL/);
  const winner=attempts[results.findIndex(x=>x.status==='fulfilled')]!;
  assert.equal((await service.joinSession(winner.customerId,winner.input)).joined,true);
  assert.equal((await service.joinSession(winner.customerId,{...winner.input,operationId:id()})).joined,true);
  // Database-level version fences: stale inserts/updates cannot replace a
  // participant's newer draft, and two participants have independent versions.
  const draftClient=await pool.connect();
  try{
   await draftClient.query('BEGIN');
   const participants=attempts.filter((_,index)=>results[index]?.status==='fulfilled');
   const own={sessionId:session.sessionId,customerId:winner.customerId,expectedVersion:0,lines:[],customLines:[]};
   assert.equal(await writeOwnGroupDraft(draftClient,own),1);
   await assert.rejects(writeOwnGroupDraft(draftClient,own),/VERSION_CONFLICT/);
   await assert.rejects(writeOwnGroupDraft(draftClient,{...own,expectedVersion:2}),/VERSION_CONFLICT/);
   assert.equal(await writeOwnGroupDraft(draftClient,{...own,expectedVersion:1}),2);
   const independent={...own,customerId:participants.find(x=>x.customerId!==winner.customerId)!.customerId};
   assert.equal(await writeOwnGroupDraft(draftClient,independent),1);
   await assert.rejects(writeOwnGroupDraft(draftClient,{...own,expectedVersion:1}),/VERSION_CONFLICT/);
   const drafts=(await draftClient.query<{customer_id:string;version:number}>('SELECT customer_id,version FROM tala_integration_v2.dine_in_group_cart_contributions WHERE session_id=$1',[session.sessionId])).rows;
   assert.equal(drafts.length,2);
   assert.equal(drafts.find(x=>x.customer_id===own.customerId)?.version,2);
   assert.equal(drafts.find(x=>x.customer_id===independent.customerId)?.version,1);
  }finally{await draftClient.query('ROLLBACK');draftClient.release();}
  const count=await pool.query<{n:number}>('SELECT count(*)::int AS n FROM tala_integration_v2.dine_in_participants WHERE session_id=$1',[session.sessionId]);
  assert.equal(count.rows[0]?.n,20);
  const rotation={...s,tableId:table.tableId,operationId:id(),expectedVersion:table.version};
  const rotated=await service.rotateQr(staff,rotation);
  assert.notEqual(rotated.qrToken,table.qrToken);
  assert.deepEqual(await service.rotateQr(staff,rotation),rotated);
  await assert.rejects(service.rotateQr(staff,{...rotation,operationId:id()}),/VERSION_CONFLICT/);
  await assert.rejects(service.previewTable(winner.customerId,table.qrToken),/TABLE_UNAVAILABLE/);
  await assert.rejects(service.registerTable(staff,registration),/QR_REVOKED/);
  // A new service instance reads the same permanent state, no process-local session.
  const restarted=createDineInTableService({pool,qrKey:key,auth});
  const restored=await restarted.previewTable(winner.customerId,rotated.qrToken);
  assert.equal(restored.sessionId,session.sessionId);
  assert.equal(restored.sessionCapacity,20);
  const context=await restarted.readCustomerSession(winner.customerId,session.sessionId);
  assert.equal(context.tableId,table.tableId);
  const loser=attempts[results.findIndex(x=>x.status==='rejected')]!;
  await assert.rejects(restarted.readCustomerSession(loser.customerId,session.sessionId),/SESSION_UNAVAILABLE/);
  const staffPage=await restarted.listStaffTables(staff,s);
  assert.equal(staffPage.tables.length,1);
  assert.equal(staffPage.tables[0]?.guestCount,20);
  assert.equal(staffPage.tables[0]?.sessionId,session.sessionId);
  assert.equal(Object.hasOwn(staffPage.tables[0]!,'qrToken'),false);
  assert.equal(Object.hasOwn(staffPage.tables[0]!,'customerId'),false);
  await assert.rejects(restarted.listStaffTables(staff,other),/STAFF_FORBIDDEN/);
  // Independent, legitimately authorized staff must not be able to use foreign
  // table IDs or pagination cursors within their own valid branch.
  const otherStaff=id();
  const otherService=createDineInTableService({pool,qrKey:key,auth:{
   ...auth,authorizeStaff:async(credential,scope)=>{
    if(credential!==otherStaff||scope.storeId!==other.storeId||scope.branchId!==other.branchId)throw Error('STAFF_FORBIDDEN');
    return {actorId:otherStaff};
   }
  }});
  const foreign=await otherService.registerTable(otherStaff,{...other,operationId:id(),label:'Mesa otro comercio',capacity:6});
  const foreignSession=await otherService.openSession(otherStaff,{...other,tableId:foreign.tableId,operationId:id()});
  await assert.rejects(otherService.openSession(otherStaff,{...other,tableId:table.tableId,operationId:id()}),/TABLE_UNAVAILABLE/);
  await assert.rejects(otherService.rotateQr(otherStaff,{...other,tableId:table.tableId,operationId:id(),expectedVersion:rotated.version}),/TABLE_UNAVAILABLE/);
  await assert.rejects(otherService.listStaffTables(otherStaff,{...other,afterTableId:table.tableId}),/CURSOR_INVALID/);
  assert.deepEqual((await otherService.listStaffTables(otherStaff,other)).tables.map(x=>x.tableId),[foreign.tableId]);
  await assert.rejects(restarted.joinSession(winner.customerId,{qrToken:rotated.qrToken,confirmedSessionId:foreignSession.sessionId,operationId:id()}),/SESSION_CHANGED/);
  await assert.rejects(restarted.readCustomerSession(winner.customerId,foreignSession.sessionId),/SESSION_UNAVAILABLE/);

  assert.equal((await restarted.joinSession(winner.customerId,{qrToken:rotated.qrToken,confirmedSessionId:session.sessionId,operationId:id()})).joined,true);
 }finally{await pool.end();}
});
