import test from 'node:test';
import assert from 'node:assert/strict';
import {readScopedDineInOrder} from '../modules/integration/adapters/dine-in-order-scope.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
test('dine-in order lookup binds all six identity and visit fields and fails closed',async()=>{
 const buyer=id(2),intent={m1_order_id:id(1),session_id:id(3),store_id:id(4),branch_id:id(5),table_id:id(6)};
 const canonical=[id(1),buyer,id(3),id(4),id(5),id(6)],record={id:id(1),status:'received'};
 let calls=0;
 const pool={async query(sql,values){
  calls++;
  for(const [i,column] of ['id','buyer_id','dine_in_session_id','dine_in_store_id','dine_in_branch_id','dine_in_table_id'].entries())assert.ok(sql.includes(column+'=$'+(i+1)));
  assert.ok(sql.includes("fulfillment='dine_in'"));
  return {rows:values.every((v,i)=>v===canonical[i])?[record]:[]};
 }};
 assert.deepEqual(await readScopedDineInOrder(pool,buyer,intent),record);
 assert.equal(await readScopedDineInOrder(pool,id(99),intent),null);
 for(const key of Object.keys(intent))assert.equal(await readScopedDineInOrder(pool,buyer,{...intent,[key]:id(99)}),null);
 const before=calls;
 assert.equal(await readScopedDineInOrder(pool,buyer,{...intent,table_id:undefined}),null);
 assert.equal(calls,before);
 assert.equal(await readScopedDineInOrder({query:async()=>({rows:[record,record]})},buyer,intent),null);
});
