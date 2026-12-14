/** Close only when verified intents have distinct, matching terminal M1
 * orders. The host must query the exact table/session and paid/refunded states.
 * No payment or inventory mutations are performed.
 */
import {IntegrationError} from '../src/events.js';
type Scope={storeId:string;branchId:string};
type Verified={order_id:string|null;buyer_id:string;store_id:string;branch_id:string};
type Terminal={id:string;buyer_id:string};
export function assertVerifiedCloseOrders(scope:Scope,verified:readonly Verified[],terminal:readonly Terminal[]){
 const orders=new Map(terminal.map(row=>[row.id,row.buyer_id]));
 const seen=new Set<string>();
 for(const row of verified){
  if(!row.order_id||row.store_id!==scope.storeId||row.branch_id!==scope.branchId||seen.has(row.order_id)||orders.get(row.order_id)!==row.buyer_id)
   throw new IntegrationError('DINE_IN_CLOSE_PENDING_ORDER');
  seen.add(row.order_id);
 }
 // Every paid/refunded terminal order in the visit needs its verified intent.
 if(seen.size!==terminal.length||orders.size!==terminal.length)throw new IntegrationError('DINE_IN_CLOSE_PENDING_ORDER');
}
