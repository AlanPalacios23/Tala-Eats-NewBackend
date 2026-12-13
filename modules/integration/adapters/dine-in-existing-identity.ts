/** Connect the permanent dine-in registry to existing M4/M1/M6/M11 authority.
 * Internal host only. Session credentials must be obtained by the trusted host,
 * never from chat text. Current legacy identity bridges remain isolated.
 * The merchant bridge verifies ownership and active branch membership; it does
 * not grant general mutation permissions. Only the new table operations below
 * are enabled by this explicit opt-in.
 */
import type {Pool} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {createMerchantIdentityBridgeLab} from './merchant-identity-bridge-lab.js';
import {getBranchAvailability} from '../../restaurants/src/stores.js';
import {resolveLinkedBuyer,normalizedCart,previewLinkedDineInQuote,dineInQuoteDigest,type LinkedPickupCart,type CatalogLabConfig} from './catalog-checkout-lab.js';
import {createDineInTableService} from '../src/dine-in-tables.js';
import {IntegrationError,validUuid} from '../src/events.js';
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DINE_IN_TABLES_APPROVAL!=='I_APPROVE_ISOLATED_DINE_IN_TABLES_ONLY')
  throw new IntegrationError('DINE_IN_IDENTITY_DISABLED');
}
function token(credential:unknown):string{
 if(typeof credential!=='string'||credential.length<16||credential.length>512)throw new IntegrationError('DINE_IN_SESSION_REQUIRED');
 return credential;
}
async function local(pool:Pool,name:string){
 const d=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(d?.db!==name||d.local!==true)throw new IntegrationError('DINE_IN_DB_ONLY');
}
export function createDineInExistingIdentityService(config:CatalogLabConfig&{qrKey:Buffer}){
 guard();
 const merchant=createMerchantIdentityBridgeLab(config);
 async function boundary(){
  guard();
  await Promise.all([local(config.integrationPool,'tala_integration_v2_test'),local(config.usersPool,'tala_users_v2_test'),local(config.ordersPool,'tala_core_v2_test'),local(config.restaurantsPool,'tala_restaurants_v2_test')]);
 }
 const tables=createDineInTableService({pool:config.integrationPool,qrKey:config.qrKey,auth:{
  async authorizeStaff(credential,scope){
   await boundary();
   const sessionToken=token(credential);
   const actor=await requireLabAccountRole(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,allowedRoles:['merchant']});
   await merchant.resolveReadScope({...scope,sessionToken});
   return {actorId:validUuid(actor.userId)};
  },
  async assertCloseReady(scope){
   await boundary();
   // The table lock prevents new bindings; M11 terminal intents cannot create
   // fresh orders. Inspect M1 independently and fail closed on any unfinished
   // or inconsistent payment state. Closing never changes money or stock.
   const result=await config.ordersPool.query(`SELECT 1 FROM tala_core_v2.orders
    WHERE fulfillment='dine_in' AND dine_in_session_id=$1
     AND (dine_in_store_id IS DISTINCT FROM $2::uuid OR dine_in_branch_id IS DISTINCT FROM $3::uuid
      OR dine_in_table_id IS DISTINCT FROM $4::uuid OR NOT (
       (status='delivered' AND payment_status='paid') OR (status='cancelled' AND payment_status IN ('failed','refunded')))) LIMIT 1`,
    [scope.sessionId,scope.storeId,scope.branchId,scope.tableId]);
   if(result.rowCount)throw new IntegrationError('DINE_IN_CLOSE_PENDING_ORDER');
  },
  async authenticateCustomer(credential){
   await boundary();
   const sessionToken=token(credential);
   const actor=await requireLabAccountRole(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
   const c=await config.integrationPool.connect();
   try{await resolveLinkedBuyer(config,sessionToken,c);}finally{c.release();}
   return {customerId:validUuid(actor.userId)};
  }
 }});
 const checkoutContext=async(credential:unknown,input:{sessionId:string;cart:LinkedPickupCart})=>{
  /** Read-only preflight. Canonical cart normalization and live M6 opening
   * hours are reused; this is NOT a quote, stock hold, payment or order.
   * A future checkout must revalidate membership and acquire a session fence.
   */

   const cart=normalizedCart(input.cart);
   const session=await tables.readCustomerSession(credential,input.sessionId);
   if(cart.storeId!==session.storeId||cart.branchId!==session.branchId)throw new IntegrationError('DINE_IN_CART_SCOPE_MISMATCH');
   const availability=await getBranchAvailability(config.restaurantsPool,{storeId:session.storeId,branchId:session.branchId});
   if(!availability.isOpen)throw new IntegrationError('DINE_IN_BRANCH_CLOSED');
   return {session,cart,fulfillment:'dine_in' as const,checkoutAuthorized:false as const};
 };
 return Object.freeze({...tables,resolveCheckoutContext:checkoutContext,
  async previewQuote(credential:unknown,input:{sessionId:string;cart:LinkedPickupCart}){
   const context=await checkoutContext(credential,input);
   const quote=await previewLinkedDineInQuote(config,context.cart);
   const current=await tables.readCustomerSession(credential,context.session.sessionId);
   if(current.sessionVersion!==context.session.sessionVersion)throw new IntegrationError('DINE_IN_SESSION_CHANGED');
   return {session:current,quote,reviewDigest:dineInQuoteDigest(current,quote),checkoutAuthorized:false as const};
  }
 });
}
