/** Host-only local evidence for a completed hosted Menú Inteligente order.
 * Reuses the exact held-allocation proof; never calls the allocation writer. */
import {isDeepStrictEqual} from 'node:util';
import {validUuid} from '../src/events.js';
import {readCompletedDineInHeldProofLab} from './completed-digital-pickup-finance-lab.js';
import {requireNativeHostedAuditLab,type NativeHostedAuditConfig} from './native-food-hosted-audit-lab.js';
// @ts-expect-error M3 native ESM contract.
import {auditInternalLedger} from '../../finance/src/reconciliation.mjs';
const deny=():never=>{throw Error('DINE_IN_WALLET_AUDIT_DENIED');};
function one<T>(rows:T[]):T{if(rows.length!==1)return deny();return rows[0]!;}
export async function auditCompletedDineInWalletLab(c:NativeHostedAuditConfig,input:{orderId:string;restaurantId:string;storeId:string;branchId:string}){
 await requireNativeHostedAuditLab(c);
 if(process.env.CORE_V2_WRITES_ENABLED==='true'||process.env.CORE_V2_INTEGRATION_WRITES_ENABLED==='true')return deny();
 const id=validUuid(input.orderId),merchant=validUuid(input.restaurantId),store=validUuid(input.storeId),branch=validUuid(input.branchId);
 const readOrder=async()=>one((await c.ordersPool.query<{version:string;dine_in_session_id:string;dine_in_table_id:string}>(
  "SELECT version::text,dine_in_session_id,dine_in_table_id FROM tala_core_v2.orders WHERE id=$1 AND restaurant_id=$2 AND dine_in_store_id=$3 AND dine_in_branch_id=$4 AND fulfillment='dine_in' AND status='delivered' AND payment_method='stripe' AND payment_status='paid'",[id,merchant,store,branch])).rows);
 const o=await readOrder();
 const readProof=async()=>{
  const db=await c.integrationPool.connect();
  try{
   await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   await db.query("SET LOCAL statement_timeout='10000ms'");
   const proof=await readCompletedDineInHeldProofLab(c,db,id);
   const {i,hold}=proof;
   if(proof.o.restaurant_id!==merchant||i.store_id!==store||i.branch_id!==branch)return deny();
   const bound=await db.query(`SELECT 1 FROM tala_integration_v2.dine_in_checkout_bindings b
    JOIN tala_integration_v2.dine_in_sessions s ON s.id=b.session_id AND s.store_id=b.store_id AND s.branch_id=b.branch_id
    JOIN tala_integration_v2.hosted_checkout_claims q ON q.intent_id=b.intent_id
    WHERE b.intent_id=$1 AND b.session_id=$2 AND s.table_id=$3 AND b.store_id=$4 AND b.branch_id=$5`,[i.intent_id,o.dine_in_session_id,o.dine_in_table_id,store,branch]);
   const scoped=await c.restaurantsPool.query("SELECT 1 FROM tala_restaurants_v2.order_stock_holds WHERE hold_id=$1 AND store_id=$2 AND branch_id=$3 AND state='confirmed' AND m1_order_id=$4",[i.intent_id,store,branch,id]);
   if(bound.rowCount!==1||scoped.rowCount!==1)return deny();
   // Configured plans already independently compare each modifier, M1 line
   // and M6 hold. Ordinary table orders still need exact mapped stock lines.
   if(!i.idempotency_key.startsWith('configured-review-')){
    const links=(await db.query<{m6_variant_id:string;m1_product_id:string}>("SELECT m6_variant_id,m1_product_id FROM tala_integration_v2.variant_catalog_links WHERE m6_store_id=$1 AND m6_branch_id=$2 AND m1_restaurant_id=$3 AND m6_variant_id=ANY($4::uuid[])",[store,branch,merchant,hold.lines.map(x=>x.variantId)])).rows;
    const lines=proof.o.price_snapshot.lines;
    if(!Array.isArray(lines)||lines.length!==hold.lines.length||links.length!==hold.lines.length)return deny();
    for(const h of hold.lines){
     const l=one(links.filter(x=>x.m6_variant_id===h.variantId));
     const frozen=one(lines.filter(x=>x?.productId===l.m1_product_id));
     if(frozen.quantity!==h.quantity||frozen.unitMinor!==h.priceMinor||frozen.name!==h.name)return deny();
    }
   }
   await db.query('COMMIT');return proof;
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}
  finally{db.release();}
 };
 const proof=await readProof();
 const j=one((await c.financePool.query<{id:string;matches:boolean}>("SELECT id,snapshot=$2::jsonb AS matches FROM tala_finance_v2.journals WHERE order_id=$1 AND kind='allocation_held' AND restaurant_id=$3",[id,JSON.stringify(proof.snapshot),merchant])).rows);
 if(!j.matches||proof.snapshot.driverPayableMinor!=='0')return deny();
 // Dining-in has no driver or charge-posting settlement contract.
 const incompatible=await c.financePool.query("SELECT 1 FROM tala_finance_v2.driver_held_claims WHERE order_id=$1 UNION ALL SELECT 1 FROM tala_finance_v2.stripe_test_charge_postings WHERE original_journal_id=$2",[id,j.id]);
 if(incompatible.rowCount!==0)return deny();
 const audit=await auditInternalLedger(c.financePool,{orderIds:[id],limit:2});
 if(audit.examined!==1||audit.consistent!==1||audit.reversed!==0||audit.needsReview!==0||audit.withdrawalsAuthorized!==false||audit.entries[0]?.state!=='held_internally_consistent'||audit.entries[0]?.availableMinor!=='0'||audit.entries[0]?.journalId!==j.id)return deny();
 // Read again after finance. This is deliberately not a cross-DB atomic snapshot.
 if(!isDeepStrictEqual(await readProof(),proof)||!isDeepStrictEqual(await readOrder(),o))return deny();
 return Object.freeze({status:'HOSTED_DINE_IN_INTERNAL_AUDIT_PASS' as const,availableMinor:'0' as const,remoteStripeTestCertified:false as const,testOnly:true as const,commercialReady:false as const});
}
