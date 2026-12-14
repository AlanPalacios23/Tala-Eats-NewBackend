import test from 'node:test';
import assert from 'node:assert/strict';
import {assertVerifiedCloseOrders} from '../adapters/dine-in-close-evidence.js';
test('close requires a one-to-one match of terminal orders and verified intents in the visit',()=>{
 const scope={storeId:'store',branchId:'branch'};
 const a={order_id:'order-a',buyer_id:'buyer-a',store_id:scope.storeId,branch_id:scope.branchId};
 const b={...a,order_id:'order-b',buyer_id:'buyer-b'};
 const terminal=[{id:'order-a',buyer_id:'buyer-a'},{id:'order-b',buyer_id:'buyer-b'}];
 assert.doesNotThrow(()=>assertVerifiedCloseOrders(scope,[],[]));
 assert.doesNotThrow(()=>assertVerifiedCloseOrders(scope,[a,b],terminal));
 for(const verified of [[a],[a,a],[a,{...b,order_id:null}],[a,{...b,buyer_id:'other'}],[a,{...b,store_id:'other'}],[a,{...b,branch_id:'other'}],[a,{...b,order_id:'unknown'}]])assert.throws(()=>assertVerifiedCloseOrders(scope,verified,terminal),/DINE_IN_CLOSE_PENDING_ORDER/);
 assert.throws(()=>assertVerifiedCloseOrders(scope,[a,b],[]),/DINE_IN_CLOSE_PENDING_ORDER/);
 assert.throws(()=>assertVerifiedCloseOrders(scope,[a,b],[terminal[0]!,terminal[0]!]),/DINE_IN_CLOSE_PENDING_ORDER/);
});
