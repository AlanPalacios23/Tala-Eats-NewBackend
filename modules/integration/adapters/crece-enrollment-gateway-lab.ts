/**
 * LAB-only end-to-end commercial-application boundary for Tala Eats Crece.
 *
 * M4 authenticates the ACTUAL session and current role, M6 independently
 * verifies the exact store owner, M9 consumes a one-use resource-bound grant,
 * M11 persists idempotent consent/interest/reviews/atomic quota.
 *
 * No HTTP entrypoint, no Stripe or LIVE payment permission. No actorId is
 * supplied by the caller. Production deliberately fails closed.
 */
import {randomUUID,createHmac} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {normalizeCreceDraft,type CreceFutureId} from './crece-future-contracts.js';
import type {Pool,PoolClient} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {readStore,updateStore,setBranchActive,getBranchAvailability} from '../../restaurants/src/stores.js';
import {readBranchSchedule,setBranchSchedule,type ScheduleDay} from '../../restaurants/src/schedule.js';
import {listBranchClosures,scheduleBranchClosure,cancelBranchClosure} from '../../restaurants/src/closures.js';
import {readCatalog,setVariantPrice,adjustStock} from '../../restaurants/src/catalog.js';
import {readBranchStock,adjustBranchStock} from '../../restaurants/src/branch-stock.js';
import {authorizeSecurityAction,type SecurityConfig} from
 '../../security/src/gate.js';
import {signHostGrant,type HostGrant,type SecurityAction} from
 '../../security/src/grants.js';
import {IntegrationError,validUuid} from '../src/events.js';
import {recordCreceInterestLab} from './crece-founders-lab.js';
import {previewCreceComboLab} from './crece-combo-preview-lab.js';
import {previewCreceScheduledPickupLab} from './crece-scheduled-preview-lab.js';
import {readCreceBranchOverviewLab} from './crece-branch-overview-lab.js';
import {readCreceBranchReportLab} from './crece-branch-report-lab.js';
// @ts-expect-error M3 owns its native ESM implementation without TS declarations.
import {readMerchantWalletSnapshot} from '../../finance/src/store.mjs';
import {previewCreceQualityLab} from './crece-quality-preview-lab.js';
import {createCreceCorporateLab} from './crece-corporate-lab.js';
import {createCreceLoyaltyLab} from './crece-loyalty-lab.js';
import {createMerchantIdentityBridgeLab} from './merchant-identity-bridge-lab.js';
import {createDriverIdentityBridgeLab} from './driver-identity-bridge-lab.js';
import {resolveLinkedBuyer,type LinkedPickupCart} from './catalog-checkout-lab.js';
import {createCoveredReservedLabDelivery} from './inventory-checkout-lab.js';
import {startCoveredStripeTestLabDelivery} from './stripe-test-checkout-lab.js';
import {issueLinkedStripeTestDeliveryPin} from './stripe-test-dispatch-lab.js';
import type {M8TestClient} from './m8-test-boundary.js';
import type {PrivateLocationCipher} from '../../locations/src/crypto.js';
import {issueBuyerHandoffPin,attestCash} from '../../../src/modules/orders/handoff.js';
import {OrderServiceError} from '../../../src/modules/orders/checkout.js';

const PILOT='crece-founder-pilot-2026-11-v1';
const ASSISTED_IDS=[
 'alta','fotos','kit','destacado','redes','comisiones','soporte'
] as const;
type AssistedId=(typeof ASSISTED_IDS)[number];
type AssistedStatus='requested'|'in_progress'|'reported_completed'|'declined';
const ASSISTED_STATUSES=['in_progress','reported_completed','declined'] as const;
const HASH=/^[a-f0-9]{64}$/;
const safeNote=(value:unknown,required:boolean)=>{
 if(value===undefined&&!required)return '';
 if(typeof value!=='string'||value.trim().length>(required?500:500)||
  value.trim().length<(required?8:0))
  throw new IntegrationError('M11_CRECE_SERVICE_NOTE_INVALID');
 return value.trim();
};

const LIST_RESOURCE='f070d0a1-0000-4000-8000-000000000010';
type Role='merchant'|'staff'|'owner'|'customer'|'courier';
type Decision='approved'|'declined';
type Reason='information_incomplete'|'not_eligible'|'pilot_full'|
 'owner_request'|'other';
const REASONS=new Set<Reason>([
 'information_incomplete','not_eligible','pilot_full','owner_request','other'
]);
type Config={
 usersPool:Pool;usersPasswordPepper:Buffer;
 restaurantsPool:Pool;integrationPool:Pool;
 security:SecurityConfig;grantKeyId:string;financePool?:Pool;analyticsPool?:Pool;ordersPool?:Pool;locationsPool?:Pool;locationCipher?:PrivateLocationCipher;paymentsPool?:Pool;stripeTestClient?:M8TestClient
};
type ReviewRow={
 application_id:string;operation_id:string;reviewer_id:string;
 decision:Decision;reason_code:Reason|null
};
type AdminStatus='interested'|Decision;
type AdminCursor={createdAt:string;applicationId:string};
function listPage(input:{limit?:number;status?:AdminStatus;cursor?:AdminCursor}){
 const limit=input.limit??25;
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)
  throw new IntegrationError('M11_CRECE_PAGE_LIMIT_INVALID');
 if(input.status!==undefined&&
    !['interested','approved','declined'].includes(input.status))
  throw new IntegrationError('M11_CRECE_STATUS_FILTER_INVALID');
 const cursor=input.cursor;
 if(cursor!==undefined){
  if(!cursor||typeof cursor.createdAt!=='string'||
   !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(cursor.createdAt)||
   !Number.isFinite(Date.parse(cursor.createdAt))||
   new Date(cursor.createdAt).toISOString()!==cursor.createdAt)
   throw new IntegrationError('M11_CRECE_CURSOR_INVALID');
  try{validUuid(cursor.applicationId);}
  catch{throw new IntegrationError('M11_CRECE_CURSOR_INVALID');}
 }
 return {limit,status:input.status??null,cursor:cursor??null};
}

function labOnly(){
 if(process.env.NODE_ENV==='production'||
  process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
  process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')
  throw new IntegrationError('M11_CRECE_COMMERCIAL_DISABLED');
}
function configCheck(config:Config){
 labOnly();
 if(!config||!config.integrationPool||!config.restaurantsPool||
  !config.usersPool||!Buffer.isBuffer(config.usersPasswordPepper)||
  config.usersPasswordPepper.length<32||!config.security||
  typeof config.grantKeyId!=='string')
  throw new IntegrationError('M11_CRECE_CONFIG_INVALID');
}
async function correctDb(pool:Pool,expected:string){
 const row=await pool.query<{db:string}>('SELECT current_database() AS db');
 if(row.rows[0]?.db!==expected)
  throw new IntegrationError('M11_CRECE_LAB_ONLY');
}
async function authenticated(config:Config,sessionToken:string,
 roles:readonly Role[]){
 labOnly();
 try{
  const claims=await requireLabAccountRole(config.usersPool,{
   sessionToken,secret:config.usersPasswordPepper,allowedRoles:roles
  });
  return validUuid(claims.userId);
 }catch{
  throw new IntegrationError('M11_CRECE_SESSION_OR_ROLE_DENIED');
 }
}
async function grant(config:Config,subjectId:string,
 action:SecurityAction,resourceId:string){
 labOnly();
 const now=Math.floor(Date.now()/1000);
 // The role-gated M4 session is independently revalidated every call.
 // In particular, privileged accounts must already have MFA at login.
 const claim:HostGrant={
  version:1,issuer:'tala-trusted-gateway-lab',
  audience:'m9-security-lab',grantId:randomUUID(),
  subjectId,resourceId,action,
  assurance:'session',assuranceAt:null,
  issuedAt:now-1,expiresAt:now+40
 };
 const signed=signHostGrant(claim,config.grantKeyId,config.security.keyring);
 const result=await authorizeSecurityAction(config.security,{
  grant:signed,action,resourceId
 });
 if(!result.allowed)
  throw new IntegrationError('M11_CRECE_M9_DENIED');
}
async function tx<T>(pool:Pool,run:(client:PoolClient)=>Promise<T>,
 readonly=false):Promise<T>{
 const c=await pool.connect();
 try{
  await c.query(readonly?'BEGIN READ ONLY':'BEGIN');
  await c.query("SET LOCAL statement_timeout='12000ms'");
  await c.query("SET LOCAL lock_timeout='3000ms'");
  const db=await c.query<{db:string}>('SELECT current_database() AS db');
  if(db.rows[0]?.db!=='tala_integration_v2_test')
   throw new IntegrationError('M11_CRECE_LAB_ONLY');
  const result=await run(c);
  await c.query('COMMIT');
  return result;
 }catch(error){
  await c.query('ROLLBACK').catch(()=>{});
  throw error;
 }finally{c.release();}
}

/** Reuse the existing customer link resolver; the domain M1 checks buyer
 * ownership again under its own order lock. No raw subject/buyer ID accepted.
 * The link and role checks span separate databases, not a commercial atomic auth.
 */
async function withLinkedDeliveryBuyer<T>(config:Config,input:{sessionToken:string;orderId:string},
 action:'customer.delivery.pin.issue'|'customer.delivery.cash.attest',
 run:(pool:Pool,buyerId:string,orderId:string)=>Promise<T>){
 configCheck(config);
 const orderId=validUuid(input.orderId),actor=await authenticated(config,input.sessionToken,['customer']);
 const ordersPool=config.ordersPool;
 if(!ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
 await Promise.all([correctDb(ordersPool,'tala_core_v2_test'),correctDb(config.usersPool,'tala_users_v2_test')]);
 await grant(config,actor,action,orderId);
 return tx(config.integrationPool,async c=>{
  const buyerId=await resolveLinkedBuyer({...config,ordersPool},input.sessionToken,c);
  const found=await ordersPool.query("SELECT 1 FROM tala_core_v2.orders WHERE id=$1 AND buyer_id=$2 AND fulfillment='delivery' AND payment_method='cash'",[orderId,buyerId]);
  if(!found.rowCount)throw new IntegrationError('M11_CUSTOMER_DELIVERY_NOT_FOUND');
  try{return await run(ordersPool,buyerId,orderId);}
  catch(e){if(e instanceof OrderServiceError)throw new IntegrationError('M11_CUSTOMER_'+e.code);throw e;}
 },true);
}
async function catalogWriteOwner(config:Config,input:{sessionToken:string;storeId:string;variantId:string},action:'merchant.catalog.price.write'|'merchant.catalog.stock.write'){
 configCheck(config);
 if(process.env.NODE_ENV!=='test'||process.env.TALA_CRECE_CATALOG_WRITE_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw new IntegrationError('M11_CRECE_CATALOG_WRITE_DISABLED');
 const storeId=validUuid(input.storeId),variantId=validUuid(input.variantId);
 await Promise.all([correctDb(config.usersPool,'tala_users_v2_test'),correctDb(config.restaurantsPool,'tala_restaurants_v2_test')]);
 const actor=await authenticated(config,input.sessionToken,['merchant']);
 const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
 if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
 await grant(config,actor,action,variantId);
 if(process.env.TALA_CRECE_CATALOG_WRITE_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY')throw new IntegrationError('M11_CRECE_CATALOG_WRITE_DISABLED');
 return {storeId,variantId,actor};
}
async function scheduleOwner(config:Config,input:{sessionToken:string;storeId:string;branchId:string},action:'crece.draft.read'|'merchant.branch.schedule.write'|'merchant.branch.availability.write'){
 configCheck(config);
 const approved=()=>process.env.NODE_ENV==='test'&&process.env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL==='I_APPROVE_ISOLATED_CRECE_SCHEDULE_ONLY'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED==='false'&&process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED==='false';
 if(action!=='crece.draft.read'&&!approved())throw new IntegrationError('M11_CRECE_SCHEDULE_WRITE_DISABLED');
 const storeId=validUuid(input.storeId),branchId=validUuid(input.branchId);
 await Promise.all([correctDb(config.usersPool,'tala_users_v2_test'),correctDb(config.restaurantsPool,'tala_restaurants_v2_test')]);
 const actor=await authenticated(config,input.sessionToken,['merchant']);
 const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
 if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
 await grant(config,actor,action,branchId);
 if(action!=='crece.draft.read'&&!approved())throw new IntegrationError('M11_CRECE_SCHEDULE_WRITE_DISABLED');
 return {storeId,branchId,actor};
}
async function assertAssistedOperationUnused(c:PoolClient,op:string){
 const used=await c.query('SELECT operation_id FROM tala_integration_v2.crece_assisted_events WHERE operation_id=$1 UNION ALL SELECT operation_id FROM tala_integration_v2.crece_assisted_owner_responses WHERE operation_id=$1 UNION ALL SELECT operation_id FROM tala_integration_v2.crece_assisted_remediations WHERE operation_id=$1 UNION ALL SELECT operation_id FROM tala_integration_v2.crece_assisted_remediation_responses WHERE operation_id=$1',[op]);
 if(used.rowCount)throw new IntegrationError('M11_CRECE_BENEFIT_OPERATION_CONFLICT');
}
function publicationEnabled(){
 return process.env.NODE_ENV==='test'&&process.env.TALA_CRECE_PUBLICATION_APPROVAL==='I_APPROVE_ISOLATED_CRECE_PUBLICATION_ONLY'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED==='false'&&process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED==='false'&&process.env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab';
}
function publicationLab(config:Config){
 configCheck(config);
 if(!publicationEnabled())throw new IntegrationError('M11_CRECE_PUBLICATION_DISABLED');
}
async function catalogProjection(config:Config,storeId:string,actor:string,afterProductId?:string){
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   const catalog=await readCatalog(config.restaurantsPool,{actorId:actor},storeId);
   const variants=catalog.variants.filter(v=>v.is_active);
   const products=catalog.products.filter(p=>p.archived_at===null&&p.is_active&&variants.some(v=>v.product_id===p.id)).sort((a,b)=>a.id.localeCompare(b.id));
   const cursor=afterProductId===undefined?null:validUuid(afterProductId);
   if(cursor&&!products.some(p=>p.id===cursor))throw new IntegrationError('M11_CRECE_CATALOG_CURSOR_INVALID');
   const remaining=products.filter(p=>cursor===null||p.id.localeCompare(cursor)>0),page=remaining.slice(0,10);
   const latest=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(latest?.store.owner_id!==actor||latest.store.version!==owned.store.version)throw new IntegrationError('M11_CRECE_PROFILE_SCOPE_CHANGED');
   const blockers:string[]=[];
   if(owned.store.status!=='ready')blockers.push('STORE_NOT_READY');
   if(!owned.store.description?.trim())blockers.push('DESCRIPTION_MISSING');
   if(!products.length)blockers.push('ACTIVE_CATALOG_MISSING');
   if(catalog.products.length===500||catalog.variants.length===2000||products.some(p=>variants.filter(v=>v.product_id===p.id).length>20))blockers.push('CATALOG_MAY_BE_TRUNCATED');
   return {profileVersion:owned.store.version,publicationPreflight:{blockers,basicContentReady:blockers.length===0,publicationAuthorized:false as const,atomicSnapshotVerified:false as const},name:owned.store.display_name,description:owned.store.description,currency:'MXN' as const,products:page.map(p=>{
    const rows=variants.filter(v=>v.product_id===p.id).sort((a,b)=>a.id.localeCompare(b.id));
    return {name:p.name,description:p.description,category:p.category,variants:rows.slice(0,20).map(v=>({name:v.label,priceMinor:String(v.price_cents)})),variantsTruncated:rows.length>20};
   }),nextCursor:remaining.length>10?page.at(-1)!.id:null,sourceMayBeTruncated:catalog.products.length===500||catalog.variants.length===2000,availabilityConfirmed:false as const,publicPublished:false as const,shareUrl:null,commercialReady:false as const,financialWrites:false as const};
}
async function publicationOwner(config:Config,input:{sessionToken:string;storeId:string}){
 publicationLab(config);
 await Promise.all([correctDb(config.usersPool,'tala_users_v2_test'),correctDb(config.restaurantsPool,'tala_restaurants_v2_test')]);
 const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['merchant']);
 const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
 if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
 await grant(config,actor,'crece.draft.write',storeId);
 return {storeId,actor};
}
async function lockApprovedPublication(c:PoolClient,storeId:string){
 const row=await c.query<{application_id:string}>(
  "SELECT i.application_id FROM tala_integration_v2.crece_founder_interest i JOIN tala_integration_v2.crece_founder_reviews r USING(application_id) JOIN tala_integration_v2.crece_founder_consents x USING(application_id) WHERE i.m6_store_id=$1 AND r.decision='approved' FOR UPDATE OF i",[storeId]);
 if(row.rowCount!==1)throw new IntegrationError('M11_CRECE_PUBLICATION_NOT_APPROVED');
 return row.rows[0]!.application_id;
}
function scheduledCapacityLab(config:Config){
 configCheck(config);
 if(process.env.NODE_ENV!=='test'||process.env.TALA_CRECE_SCHEDULED_CAPACITY_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_SCHEDULED_CAPACITY_ONLY'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw new IntegrationError('M11_CRECE_SCHEDULED_CAPACITY_DISABLED');
}
type CapacityRow={hold_id:string;store_id:string;branch_id:string;customer_ref:string;draft_id:string;revision:number;prep_starts_at:Date;pickup_at:Date;expires_at:Date;configured_capacity:number;cancelled:boolean;expired:boolean};
async function capacityRead(c:PoolClient,holdId:string){
 return (await c.query<CapacityRow>(
  'SELECT h.*,h.expires_at<=clock_timestamp() AS expired,EXISTS(SELECT 1 FROM tala_integration_v2.crece_scheduled_capacity_cancellations x WHERE x.hold_id=h.hold_id) AS cancelled FROM tala_integration_v2.crece_scheduled_capacity_holds h WHERE h.hold_id=$1',[holdId])).rows[0];
}
function capacityView(row:CapacityRow,replayed=false){
 const status=row.cancelled?'cancelled' as const:row.expired?'expired' as const:'held' as const;
 return {holdId:row.hold_id,status,storeId:row.store_id,branchId:row.branch_id,prepStartsAt:row.prep_starts_at.toISOString(),pickupAt:row.pickup_at.toISOString(),expiresAt:row.expires_at.toISOString(),configuredMaxConcurrent:row.configured_capacity,capacityHeld:status==='held',replayed,stockReserved:false as const,bookingCreated:false as const,paymentCreated:false as const,commercialReady:false as const};
}
async function capacityCustomer(config:Config,sessionToken:string){
 scheduledCapacityLab(config);
 await Promise.all([correctDb(config.usersPool,'tala_users_v2_test'),correctDb(config.restaurantsPool,'tala_restaurants_v2_test')]);
 return authenticated(config,sessionToken,['customer']);
}
export function createCreceEnrollmentLab(config:Config){
 configCheck(config);
 return Object.freeze({
  /** A real authenticated merchant and M6 owner can agree to terms.
   * Marketing opt-in must be presented as a distinct optional control.
   */
  submit:async(input:{
   sessionToken:string;storeId:string;operationId:string;
   termsAccepted:true;agreementVersion:string;marketingOptIn:boolean
  })=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),
    operationId=validUuid(input.operationId);
   if(input.termsAccepted!==true||input.agreementVersion!==PILOT||
     typeof input.marketingOptIn!=='boolean')
    throw new IntegrationError('M11_CRECE_EXPLICIT_TERMS_REQUIRED');
   const subjectId=await authenticated(config,input.sessionToken,['merchant']);
   // M6 is the only authoritative owner registry; a valid merchant role
   // alone never grants rights over arbitrary foreign stores.
   const store=await readStore(config.restaurantsPool,{actorId:subjectId},storeId)
    .catch(()=>null);
   if(store?.store?.owner_id!==subjectId)
    throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,subjectId,'crece.interest.submit',storeId);
   const result=await recordCreceInterestLab(config,{
    storeId,staffActorId:subjectId,operationId,
    termsAccepted:true,termsVersion:input.agreementVersion,
    marketingOptIn:input.marketingOptIn
   });
   return Object.freeze({...result,merchantId:storeId,
    consentRecorded:true as const,
    founderSeatGranted:false as const});
  },
  /** Paged admin query contains only safe IDs and status (no PII).
   * Cursor is keyset-based and never skips over 100+ applicants.
   * Access remains M4 MFA staff/owner + M9 scoped one-use grant.
   */
  listForAdmin:async(input:{
   sessionToken:string;limit?:number;status?:AdminStatus;
   cursor?:AdminCursor
  })=>{
   configCheck(config);
   const {limit,status,cursor}=listPage(input);
   const actorId=await authenticated(config,input.sessionToken,['staff','owner']);
   await grant(config,actorId,'crece.founder.list',LIST_RESOURCE);
   return tx(config.integrationPool,async c=>{
    const rows=await c.query<{
     application_id:string;m6_store_id:string;
     created_at:Date;decision:Decision|null;
    }>(
     'SELECT i.application_id,i.m6_store_id,i.created_at,'+
     'r.decision FROM tala_integration_v2.crece_founder_interest i '+
     'LEFT JOIN tala_integration_v2.crece_founder_reviews r '+
     'ON r.application_id=i.application_id '+
     'JOIN tala_integration_v2.crece_founder_consents consent '+
     'ON consent.application_id=i.application_id '+
     'WHERE ($1::timestamptz IS NULL OR '+
     '(date_trunc(\'milliseconds\',i.created_at),i.application_id)>'+
     '($1::timestamptz,$2::uuid)) '+
     'AND ($3::text IS NULL OR COALESCE(r.decision,\'interested\')=$3) '+
     'ORDER BY date_trunc(\'milliseconds\',i.created_at) ASC,'+
     'i.application_id ASC LIMIT $4',
     [cursor?.createdAt??null,cursor?.applicationId??null,status,limit+1]);
    const quota=await c.query<{capacity:number;approved_count:number}>(
     'SELECT capacity,approved_count FROM tala_integration_v2.crece_founder_quota '+
     'WHERE program_id=$1',[PILOT]);
    const cap=quota.rows[0];
    if(!cap)throw new IntegrationError('M11_CRECE_QUOTA_UNAVAILABLE');
    const visible=rows.rows.slice(0,limit);
    const last=visible.at(-1);
    const nextCursor=rows.rows.length>limit&&last?
     Object.freeze({createdAt:new Date(last.created_at).toISOString(),
      applicationId:last.application_id}):null;
    return Object.freeze({capacity:cap.capacity,
     seatsApproved:cap.approved_count,
     seatsRemaining:cap.capacity-cap.approved_count,
     nextCursor,
     applicants:visible.map(r=>Object.freeze({
      applicationId:r.application_id,storeId:r.m6_store_id,
      createdAt:new Date(r.created_at).toISOString(),
      status:r.decision??'interested'
     }))});
   },true);
  },
  /** An authenticated, MFA-enabled M4 staff/owner can decide once.
   * M9 resource scope is the *application*, not an app-provided actor ID.
   * M11 trigger allocates one of exactly ten seats atomically.
   */
  review:async(input:{
   sessionToken:string;applicationId:string;operationId:string;
   decision:Decision;reasonCode?:Reason
  })=>{
   configCheck(config);
   const applicationId=validUuid(input.applicationId),
    operationId=validUuid(input.operationId);
   if(input.decision!=='approved'&&input.decision!=='declined')
    throw new IntegrationError('M11_CRECE_DECISION_INVALID');
   if(input.reasonCode!==undefined&&!REASONS.has(input.reasonCode))
    throw new IntegrationError('M11_CRECE_REASON_INVALID');
   if(input.decision==='declined'&&!input.reasonCode)
    throw new IntegrationError('M11_CRECE_REASON_REQUIRED');
   const actorId=await authenticated(config,input.sessionToken,
    ['staff','owner']);
   await grant(config,actorId,'crece.founder.review',applicationId);
   return tx(config.integrationPool,async c=>{
    const interest=await c.query<{
     application_id:string;m6_store_id:string;m6_staff_actor_id:string
    }>(
     'SELECT application_id,m6_store_id,m6_staff_actor_id '+
     'FROM tala_integration_v2.crece_founder_interest '+
     'WHERE application_id=$1::uuid FOR UPDATE',[applicationId]);
    if(!interest.rows[0])
     throw new IntegrationError('M11_CRECE_APPLICATION_NOT_FOUND');
    const prior=await c.query<ReviewRow>(
     'SELECT application_id,operation_id,reviewer_id,decision,reason_code '+
     'FROM tala_integration_v2.crece_founder_reviews '+
     'WHERE application_id=$1::uuid FOR UPDATE',[applicationId]);
    const existing=prior.rows[0];
    if(existing){
     if(existing.operation_id!==operationId||
        existing.reviewer_id!==actorId||
        existing.decision!==input.decision||
        existing.reason_code!==(input.reasonCode??null))
      throw new IntegrationError('M11_CRECE_ALREADY_REVIEWED');
     return Object.freeze({applicationId,decision:existing.decision,
      replayed:true,founderSeatGranted:existing.decision==='approved'});
    }
    if(input.decision==='approved'){
     // Review may happen days after application. Recheck the applicant's
     // CURRENT M4 account role and active status, plus CURRENT M6 owner.
     // This denies revoked/changed business owners, even when original
     // consent was valid. Never trust the stale interest row as authority.
     const applicant=interest.rows[0]!;
     const state=await config.usersPool.query<{
      role:string;status:string;verified:boolean
     }>(
      'SELECT roles.role,a.status,'+
      '(a.email_verified_at IS NOT NULL) AS verified '+
      'FROM tala_users_v2.accounts a '+
      'JOIN tala_users_v2.account_roles roles ON roles.account_id=a.id '+
      'WHERE a.id=$1::uuid',[applicant.m6_staff_actor_id]);
     if(state.rows[0]?.role!=='merchant'||
        state.rows[0]?.status!=='active'||
        state.rows[0]?.verified!==true)
      throw new IntegrationError('M11_CRECE_APPLICANT_NO_LONGER_ELIGIBLE');
     const owned=await readStore(config.restaurantsPool,
      {actorId:applicant.m6_staff_actor_id},applicant.m6_store_id)
      .catch(()=>null);
     if(owned?.store?.owner_id!==applicant.m6_staff_actor_id)
      throw new IntegrationError('M11_CRECE_APPLICANT_NO_LONGER_ELIGIBLE');
    }
    try{
     await c.query(
      'INSERT INTO tala_integration_v2.crece_founder_reviews '+
      '(application_id,operation_id,reviewer_id,decision,reason_code) '+
      'VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5)',
      [applicationId,operationId,actorId,input.decision,
       input.reasonCode??null]);
    }catch(error){
     if(error&&typeof error==='object'&&'message' in error&&
       String(error.message).includes('CRECE_FOUNDER_CAPACITY_FULL'))
      throw new IntegrationError('M11_CRECE_CAPACITY_FULL');
     if(error&&typeof error==='object'&&'message' in error&&
       String(error.message).includes('CRECE_TERMS_REQUIRED'))
      throw new IntegrationError('M11_CRECE_TERMS_REQUIRED');
     throw error;
    }
    await c.query(
     'INSERT INTO tala_integration_v2.crece_founder_review_events '+
     '(application_id,decision,reviewer_id) VALUES($1::uuid,$2,$3::uuid)',
     [applicationId,input.decision,actorId]);
    return Object.freeze({applicationId,decision:input.decision,
     replayed:false,founderSeatGranted:input.decision==='approved'});
   });
  },
  /** Optional advertising contact is revocable without rewriting the
   * original signed terms. Owner M4/M6 + one-use M9 grants are mandatory.
   * A change writes one immutable M11 audit event with a unique operation.
   */
  updateMarketingPreference:async(input:{
   sessionToken:string;storeId:string;operationId:string;
   marketingOptIn:boolean
  })=>{
   configCheck(config);
   const storeId=validUuid(input.storeId);
   const operationId=validUuid(input.operationId);
   if(typeof input.marketingOptIn!=='boolean')
    throw new IntegrationError('M11_CRECE_MARKETING_VALUE_INVALID');
   const actorId=await authenticated(config,input.sessionToken,['merchant']);
   const store=await readStore(config.restaurantsPool,{actorId},storeId)
    .catch(()=>null);
   if(store?.store?.owner_id!==actorId)
    throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actorId,'crece.marketing.preference',storeId);
   return tx(config.integrationPool,async c=>{
    const row=await c.query<{
     application_id:string;m6_staff_actor_id:string
    }>(
     'SELECT application_id,m6_staff_actor_id '+
     'FROM tala_integration_v2.crece_founder_interest '+
     'WHERE m6_store_id=$1::uuid FOR UPDATE',[storeId]);
    const application=row.rows[0];
    if(!application)throw new IntegrationError('M11_CRECE_APPLICATION_NOT_FOUND');
    if(application.m6_staff_actor_id!==actorId)
     throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
    const previous=await c.query<{
     application_id:string;actor_id:string;opted_in:boolean
    }>(
     'SELECT application_id,actor_id,opted_in '+
     'FROM tala_integration_v2.crece_founder_marketing_events '+
     'WHERE operation_id=$1::uuid',[operationId]);
    if(previous.rows[0]){
     const prior=previous.rows[0];
     if(prior.application_id!==application.application_id||
        prior.actor_id!==actorId||prior.opted_in!==input.marketingOptIn)
      throw new IntegrationError('M11_CRECE_OPERATION_CONFLICT');
     return Object.freeze({marketingOptIn:prior.opted_in,replayed:true});
    }
    try{
     await c.query(
      'INSERT INTO tala_integration_v2.crece_founder_marketing_events '+
      '(application_id,operation_id,actor_id,opted_in) '+
      'VALUES($1::uuid,$2::uuid,$3::uuid,$4)',
      [application.application_id,operationId,actorId,input.marketingOptIn]);
    }catch(error){
     if(error&&typeof error==='object'&&'code' in error&&
        error.code==='23505')
      throw new IntegrationError('M11_CRECE_OPERATION_CONFLICT');
     throw error;
    }
    return Object.freeze({
     marketingOptIn:input.marketingOptIn,replayed:false
    });
   });
  },
  /** Request an actual HUMAN assisted service, not an automatic credit.
   * One request per benefit+store in the initial pilot, safely idempotent.
   */
  requestAssistance:async(input:{
   sessionToken:string;storeId:string;operationId:string;
   benefitId:AssistedId
  })=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),op=validUuid(input.operationId);
   if(!ASSISTED_IDS.includes(input.benefitId))
    throw new IntegrationError('M11_CRECE_BENEFIT_INVALID');
   const actor=await authenticated(config,input.sessionToken,['merchant']);
   const store=await readStore(config.restaurantsPool,{actorId:actor},storeId)
    .catch(()=>null);
   if(store?.store?.owner_id!==actor)
    throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.benefit.request',storeId);
   return tx(config.integrationPool,async c=>{
    // Serialize by operation before locking the resource. Different benefits
    // and ADMIN reviews share the assisted-event operation namespace.
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
     ['crece.assisted.operation|'+op]);
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
     ['crece.assisted|'+storeId+'|'+input.benefitId]);
    const old=await c.query<{
     id:string;operation_id:string;requested_by:string
    }>('SELECT id,operation_id,requested_by FROM '+
     'tala_integration_v2.crece_assisted_requests '+
     'WHERE store_id=$1::uuid AND benefit_id=$2 FOR UPDATE',
     [storeId,input.benefitId]);
    if(old.rows[0]){
     if(old.rows[0].operation_id!==op||
        old.rows[0].requested_by!==actor)
      throw new IntegrationError('M11_CRECE_BENEFIT_ALREADY_REQUESTED');
     const current=await c.query<{status:AssistedStatus}>(
      'SELECT status FROM tala_integration_v2.crece_assisted_events '+
      'WHERE request_id=$1::uuid ORDER BY id DESC LIMIT 1',[old.rows[0].id]);
     if(!current.rows[0])
      throw new IntegrationError('M11_CRECE_BENEFIT_WRITE_FAILED');
     return Object.freeze({requestId:old.rows[0].id,
      status:current.rows[0].status,replayed:true});
    }
    await assertAssistedOperationUnused(c,op);
    const res=await c.query<{id:string}>(
     'INSERT INTO tala_integration_v2.crece_assisted_requests '+
     '(store_id,requested_by,benefit_id,operation_id) '+
     'VALUES($1::uuid,$2::uuid,$3,$4::uuid) RETURNING id',
     [storeId,actor,input.benefitId,op]);
    const id=res.rows[0]?.id;
    if(!id)throw new IntegrationError('M11_CRECE_BENEFIT_WRITE_FAILED');
    await c.query(
     'INSERT INTO tala_integration_v2.crece_assisted_events '+
     '(request_id,operation_id,actor_id,status) '+
     "VALUES($1::uuid,$2::uuid,$3::uuid,'requested')",
     [id,op,actor]);
    return Object.freeze({requestId:id,
     status:'requested' as const,replayed:false});
   });
  },
  /** Owner confirms or disputes the exact reported deliverable; no automatic service activation. */
  respondToAssistance:async(input:{sessionToken:string;storeId:string;requestId:string;operationId:string;decision:'accepted'|'disputed';note?:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),requestId=validUuid(input.requestId),op=validUuid(input.operationId);
   if(input.decision!=='accepted'&&input.decision!=='disputed')throw new IntegrationError('M11_CRECE_BENEFIT_RESPONSE_INVALID');
   const note=safeNote(input.note,input.decision==='disputed');
   const actor=await authenticated(config,input.sessionToken,['merchant']);
   const store=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(store?.store?.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.benefit.request',storeId);
   return tx(config.integrationPool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['crece.assisted.operation|'+op]);
    const owned=await c.query('SELECT id FROM tala_integration_v2.crece_assisted_requests WHERE id=$1 AND store_id=$2 FOR UPDATE',[requestId,storeId]);
    if(!owned.rowCount)throw new IntegrationError('M11_CRECE_BENEFIT_NOT_FOUND');
    const old=await c.query<{request_id:string;operation_id:string;actor_id:string;decision:string;note:string}>('SELECT * FROM tala_integration_v2.crece_assisted_owner_responses WHERE request_id=$1 OR operation_id=$2',[requestId,op]);
    if(old.rows.length){
     const row=old.rows[0]!;
     if(old.rows.length!==1||row.request_id!==requestId||row.operation_id!==op||row.actor_id!==actor||row.decision!==input.decision||row.note!==note)throw new IntegrationError('M11_CRECE_BENEFIT_OPERATION_CONFLICT');
     return {requestId,decision:input.decision,replayed:true,commerceActivated:false as const};
    }
    await assertAssistedOperationUnused(c,op);
    const current=await c.query<{status:AssistedStatus;evidence_sha256:string|null}>('SELECT status,evidence_sha256 FROM tala_integration_v2.crece_assisted_events WHERE request_id=$1 ORDER BY id DESC LIMIT 1',[requestId]);
    const row=current.rows[0];
    if(row?.status!=='reported_completed'||!row.evidence_sha256)throw new IntegrationError('M11_CRECE_BENEFIT_TRANSITION_INVALID');
    await c.query('INSERT INTO tala_integration_v2.crece_assisted_owner_responses (request_id,operation_id,actor_id,decision,note,evidence_sha256) VALUES($1,$2,$3,$4,$5,$6)',[requestId,op,actor,input.decision,note,row.evidence_sha256]);
    return {requestId,decision:input.decision,replayed:false,commerceActivated:false as const};
   });
  },
  /** A correction never erases the original dispute or automatically closes a case. */
  remediateAssistance:async(input:{sessionToken:string;requestId:string;operationId:string;note:string;evidenceSha256:string})=>{
   configCheck(config);
   const id=validUuid(input.requestId),op=validUuid(input.operationId),note=safeNote(input.note,true);
   if(typeof input.evidenceSha256!=='string'||!HASH.test(input.evidenceSha256))
    throw new IntegrationError('M11_CRECE_EVIDENCE_INVALID');
   const actor=await authenticated(config,input.sessionToken,['staff','owner']);
   await grant(config,actor,'crece.benefit.review',id);
   return tx(config.integrationPool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['crece.assisted.operation|'+op]);
    const locked=await c.query('SELECT id FROM tala_integration_v2.crece_assisted_requests WHERE id=$1 FOR UPDATE',[id]);
    if(!locked.rowCount)throw new IntegrationError('M11_CRECE_BENEFIT_NOT_FOUND');
    const old=await c.query<{request_id:string;operation_id:string;actor_id:string;note:string;evidence_sha256:string}>('SELECT * FROM tala_integration_v2.crece_assisted_remediations WHERE request_id=$1 OR operation_id=$2',[id,op]);
    if(old.rows.length){
     const r=old.rows[0]!;
     if(old.rows.length!==1||r.request_id!==id||r.operation_id!==op||r.actor_id!==actor||r.note!==note||r.evidence_sha256!==input.evidenceSha256)
      throw new IntegrationError('M11_CRECE_BENEFIT_OPERATION_CONFLICT');
     return {requestId:id,replayed:true,commerceActivated:false as const};
    }
    await assertAssistedOperationUnused(c,op);
    const response=(await c.query<{decision:string;evidence_sha256:string}>('SELECT decision,evidence_sha256 FROM tala_integration_v2.crece_assisted_owner_responses WHERE request_id=$1',[id])).rows[0];
    if(response?.decision!=='disputed')throw new IntegrationError('M11_CRECE_BENEFIT_TRANSITION_INVALID');
    if(response.evidence_sha256===input.evidenceSha256)throw new IntegrationError('M11_CRECE_EVIDENCE_INVALID');
    await c.query('INSERT INTO tala_integration_v2.crece_assisted_remediations (request_id,operation_id,actor_id,note,evidence_sha256) VALUES($1,$2,$3,$4,$5)',[id,op,actor,note,input.evidenceSha256]);
    return {requestId:id,replayed:false,commerceActivated:false as const};
   });
  },
  respondToRemediation:async(input:{sessionToken:string;storeId:string;requestId:string;operationId:string;decision:'accepted'|'disputed';note?:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),id=validUuid(input.requestId),op=validUuid(input.operationId);
   if(input.decision!=='accepted'&&input.decision!=='disputed')throw new IntegrationError('M11_CRECE_BENEFIT_RESPONSE_INVALID');
   const note=safeNote(input.note,input.decision==='disputed'),actor=await authenticated(config,input.sessionToken,['merchant']);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.benefit.request',storeId);
   return tx(config.integrationPool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['crece.assisted.operation|'+op]);
    const locked=await c.query('SELECT id FROM tala_integration_v2.crece_assisted_requests WHERE id=$1 AND store_id=$2 FOR UPDATE',[id,storeId]);
    if(!locked.rowCount)throw new IntegrationError('M11_CRECE_BENEFIT_NOT_FOUND');
    const old=await c.query<{request_id:string;operation_id:string;actor_id:string;note:string;decision:string}>('SELECT * FROM tala_integration_v2.crece_assisted_remediation_responses WHERE request_id=$1 OR operation_id=$2',[id,op]);
    if(old.rows.length){
     const r=old.rows[0]!;
     if(old.rows.length!==1||r.request_id!==id||r.operation_id!==op||r.actor_id!==actor||r.note!==note||r.decision!==input.decision)
      throw new IntegrationError('M11_CRECE_BENEFIT_OPERATION_CONFLICT');
     return {requestId:id,decision:input.decision,replayed:true,commerceActivated:false as const};
    }
    await assertAssistedOperationUnused(c,op);
    const correction=(await c.query<{evidence_sha256:string}>('SELECT evidence_sha256 FROM tala_integration_v2.crece_assisted_remediations WHERE request_id=$1',[id])).rows[0];
    if(!correction)throw new IntegrationError('M11_CRECE_BENEFIT_TRANSITION_INVALID');
    await c.query('INSERT INTO tala_integration_v2.crece_assisted_remediation_responses (request_id,operation_id,actor_id,decision,note,evidence_sha256) VALUES($1,$2,$3,$4,$5,$6)',[id,op,actor,input.decision,note,correction.evidence_sha256]);
    return {requestId:id,decision:input.decision,replayed:false,commerceActivated:false as const};
   });
  },
  listMyAssistance:async(input:{sessionToken:string;storeId:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId);
   const actor=await authenticated(config,input.sessionToken,['merchant']);
   const store=await readStore(config.restaurantsPool,{actorId:actor},storeId)
    .catch(()=>null);
   if(store?.store?.owner_id!==actor)
    throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.benefit.list',storeId);
   return tx(config.integrationPool,async c=>{
    const data=await c.query<{
     id:string;benefit_id:AssistedId;status:AssistedStatus;
     created_at:Date;owner_decision:'accepted'|'disputed'|null;remediation_state:'awaiting_owner'|'accepted'|'escalation_required'|null
    }>(
     'SELECT r.id,r.benefit_id,e.status,r.created_at,o.decision AS owner_decision,CASE WHEN m.request_id IS NULL THEN NULL WHEN rr.decision IS NULL THEN \'awaiting_owner\' WHEN rr.decision=\'accepted\' THEN \'accepted\' ELSE \'escalation_required\' END AS remediation_state '+
     'FROM tala_integration_v2.crece_assisted_requests r '+
     'JOIN LATERAL (SELECT status FROM '+
     'tala_integration_v2.crece_assisted_events '+
     'WHERE request_id=r.id ORDER BY id DESC LIMIT 1) e ON true '+
     'LEFT JOIN tala_integration_v2.crece_assisted_owner_responses o ON o.request_id=r.id '+
     'LEFT JOIN tala_integration_v2.crece_assisted_remediations m ON m.request_id=r.id '+
     'LEFT JOIN tala_integration_v2.crece_assisted_remediation_responses rr ON rr.request_id=r.id '+
     'WHERE r.store_id=$1::uuid ORDER BY r.created_at,r.id',
     [storeId]);
    return data.rows.map(row=>({
     requestId:row.id,benefitId:row.benefit_id,status:row.status,ownerDecision:row.owner_decision,remediationState:row.remediation_state,
     createdAt:new Date(row.created_at).toISOString()
    }));
   },true);
  },
  /** The current M6 owner may read the exact audit timeline of a service
   * case for their shop. No staff IDs, emails, storage keys or financial data.
   */
  readMyAssistanceTimeline:async(input:{
   sessionToken:string;storeId:string;requestId:string
  })=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),requestId=validUuid(input.requestId);
   const actor=await authenticated(config,input.sessionToken,['merchant']);
   const store=await readStore(config.restaurantsPool,{actorId:actor},storeId)
    .catch(()=>null);
   if(store?.store?.owner_id!==actor)
    throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.benefit.list',storeId);
   return tx(config.integrationPool,async c=>{
    const owned=await c.query<{id:string;benefit_id:AssistedId}>(
     'SELECT id,benefit_id FROM tala_integration_v2.crece_assisted_requests '+
     'WHERE id=$1::uuid AND store_id=$2::uuid',[requestId,storeId]);
    if(!owned.rows[0])
     throw new IntegrationError('M11_CRECE_BENEFIT_NOT_FOUND');
    const data=await c.query<{
     status:AssistedStatus;note:string;
     created_at:Date;evidence_sha256:string|null
    }>(
     'SELECT status,note,created_at,evidence_sha256 '+
     'FROM tala_integration_v2.crece_assisted_events '+
     'WHERE request_id=$1::uuid ORDER BY id ASC',[requestId]);
    const response=await c.query<{decision:'accepted'|'disputed';note:string;created_at:Date}>('SELECT decision,note,created_at FROM tala_integration_v2.crece_assisted_owner_responses WHERE request_id=$1',[requestId]);
    const ownerResponse=response.rows[0];
    const correction=(await c.query<{note:string;created_at:Date;decision:'accepted'|'disputed'|null;response_note:string|null;responded_at:Date|null}>('SELECT m.note,m.created_at,r.decision,r.note AS response_note,r.created_at AS responded_at FROM tala_integration_v2.crece_assisted_remediations m LEFT JOIN tala_integration_v2.crece_assisted_remediation_responses r ON r.request_id=m.request_id WHERE m.request_id=$1',[requestId])).rows[0];
    return Object.freeze({
     requestId,benefitId:owned.rows[0].benefit_id,
     remediation:correction?{note:correction.note,reportedAt:new Date(correction.created_at).toISOString(),decision:correction.decision,responseNote:correction.response_note,respondedAt:correction.responded_at?new Date(correction.responded_at).toISOString():null}:null,
     ownerResponse:ownerResponse?{decision:ownerResponse.decision,note:ownerResponse.note,occurredAt:new Date(ownerResponse.created_at).toISOString()}:null,
     events:data.rows.map(row=>Object.freeze({
      status:row.status,note:row.note,
      occurredAt:new Date(row.created_at).toISOString(),
      evidenceRecorded:row.evidence_sha256!==null
     }))
    });
   },true);
  },
  /** M11 assisted services admin inbox, paged without leaking merchant PII.
   * Latest state is read from immutable events, not a mutable status column.
   */
  listAdminAssistance:async(input:{
   sessionToken:string;limit?:number;
   status?:AssistedStatus;
   cursor?:{createdAt:string;requestId:string}
  })=>{
   configCheck(config);
   const limit=input.limit??50;
   if(!Number.isSafeInteger(limit)||limit<1||limit>100)
    throw new IntegrationError('M11_CRECE_PAGE_LIMIT_INVALID');
   if(input.status!==undefined&&
     !['requested','in_progress','reported_completed','declined'].includes(input.status))
    throw new IntegrationError('M11_CRECE_BENEFIT_STATUS_INVALID');
   const cursor=input.cursor;
   if(cursor!==undefined){
    if(!cursor||typeof cursor.createdAt!=='string'||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(cursor.createdAt)||
      !Number.isFinite(Date.parse(cursor.createdAt))||
      new Date(cursor.createdAt).toISOString()!==cursor.createdAt)
     throw new IntegrationError('M11_CRECE_CURSOR_INVALID');
    try{validUuid(cursor.requestId);}
    catch{throw new IntegrationError('M11_CRECE_CURSOR_INVALID');}
   }
   const admin=await authenticated(config,input.sessionToken,['staff','owner']);
   await grant(config,admin,'crece.benefit.list',LIST_RESOURCE);
   return tx(config.integrationPool,async c=>{
    const results=await c.query<{
     id:string;store_id:string;benefit_id:AssistedId;
     status:AssistedStatus;created_at:Date;owner_decision:'accepted'|'disputed'|null;remediation_state:'awaiting_owner'|'accepted'|'escalation_required'|null
    }>(
     'SELECT r.id,r.store_id,r.benefit_id,e.status,r.created_at,o.decision AS owner_decision,CASE WHEN m.request_id IS NULL THEN NULL WHEN rr.decision IS NULL THEN \'awaiting_owner\' WHEN rr.decision=\'accepted\' THEN \'accepted\' ELSE \'escalation_required\' END AS remediation_state '+
     'FROM tala_integration_v2.crece_assisted_requests r '+
     'JOIN LATERAL (SELECT status FROM '+
     'tala_integration_v2.crece_assisted_events '+
     'WHERE request_id=r.id ORDER BY id DESC LIMIT 1) e ON true '+
     'LEFT JOIN tala_integration_v2.crece_assisted_owner_responses o ON o.request_id=r.id '+
     'LEFT JOIN tala_integration_v2.crece_assisted_remediations m ON m.request_id=r.id '+
     'LEFT JOIN tala_integration_v2.crece_assisted_remediation_responses rr ON rr.request_id=r.id '+
     'WHERE ($1::timestamptz IS NULL OR '+
     '(date_trunc(\'milliseconds\',r.created_at),r.id) > '+
     '($1::timestamptz,$2::uuid)) '+
     'AND ($3::text IS NULL OR e.status=$3) '+
     'ORDER BY date_trunc(\'milliseconds\',r.created_at),r.id LIMIT $4',
     [cursor?.createdAt??null,cursor?.requestId??null,
      input.status??null,limit+1]);
    const page=results.rows.slice(0,limit);
    const last=page.at(-1);
    const nextCursor=results.rows.length>limit&&last?
     Object.freeze({createdAt:new Date(last.created_at).toISOString(),
      requestId:last.id}):null;
    return Object.freeze({
     requests:page.map(row=>Object.freeze({
      requestId:row.id,storeId:row.store_id,
      benefitId:row.benefit_id,status:row.status,ownerDecision:row.owner_decision,remediationState:row.remediation_state,
      createdAt:new Date(row.created_at).toISOString()
     })),
     nextCursor
    });
   },true);
  },
  /** Human service proof is a reported record, NEVER marketplace activation.
   * A SHA256 of an externally reviewed deliverable is required for reporting.
   * A future admin portal must confirm the real deliverable exists.
   */
  reviewAssistance:async(input:{
   sessionToken:string;requestId:string;operationId:string;
   status:(typeof ASSISTED_STATUSES)[number];note?:string;
   evidenceSha256?:string
  })=>{
   configCheck(config);
   const requestId=validUuid(input.requestId),op=validUuid(input.operationId);
   if(!ASSISTED_STATUSES.includes(input.status))
    throw new IntegrationError('M11_CRECE_BENEFIT_STATUS_INVALID');
   const note=safeNote(input.note,
    input.status==='declined'||input.status==='reported_completed');
   const hash=input.evidenceSha256??null;
   if(hash!==null&&!HASH.test(hash))
    throw new IntegrationError('M11_CRECE_EVIDENCE_INVALID');
   if(input.status==='reported_completed'&&hash===null)
    throw new IntegrationError('M11_CRECE_EVIDENCE_REQUIRED');
   const admin=await authenticated(config,input.sessionToken,['staff','owner']);
   await grant(config,admin,'crece.benefit.review',requestId);
   return tx(config.integrationPool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
     ['crece.assisted.operation|'+op]);
    const row=await c.query<{id:string}>(
     'SELECT id FROM tala_integration_v2.crece_assisted_requests '+
     'WHERE id=$1::uuid FOR UPDATE',[requestId]);
    if(!row.rows[0])
     throw new IntegrationError('M11_CRECE_BENEFIT_NOT_FOUND');
    const idempotent=await c.query<{
     status:AssistedStatus;note:string;actor_id:string;
     evidence_sha256:string|null;request_id:string
    }>(
     'SELECT status,note,actor_id,evidence_sha256,request_id '+
     'FROM tala_integration_v2.crece_assisted_events '+
     'WHERE operation_id=$1::uuid',[op]);
    if(idempotent.rows[0]){
     const prev=idempotent.rows[0];
     if(prev.request_id!==requestId||prev.actor_id!==admin||
        prev.status!==input.status||prev.note!==note||
        prev.evidence_sha256!==hash)
      throw new IntegrationError('M11_CRECE_BENEFIT_OPERATION_CONFLICT');
     return {status:prev.status,replayed:true,commerceActivated:false};
    }
    await assertAssistedOperationUnused(c,op);
    const previous=await c.query<{status:AssistedStatus}>(
     'SELECT status FROM tala_integration_v2.crece_assisted_events '+
     'WHERE request_id=$1::uuid ORDER BY id DESC LIMIT 1',[requestId]);
    const current=previous.rows[0]?.status;
    if(!current||
      !((current==='requested'&&
        ['in_progress','declined'].includes(input.status))||
        (current==='in_progress'&&
        ['reported_completed','declined'].includes(input.status))))
      throw new IntegrationError('M11_CRECE_BENEFIT_TRANSITION_INVALID');
    await c.query('INSERT INTO tala_integration_v2.crece_assisted_events '+
     '(request_id,operation_id,actor_id,status,note,evidence_sha256) '+
     'VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)',
     [requestId,op,admin,input.status,note,hash]);
    return {status:input.status,replayed:false,commerceActivated:false};
   });
  },
  /** Dedicated M9 order read action, scoped to the requested branch. No writes. */
  listLinkedMerchantOrders:async(input:{sessionToken:string;storeId:string;branchId:string;limit?:number;cursor?:{createdAt:string;orderId:string}})=>{
   configCheck(config);
   const branch=validUuid(input.branchId),actor=await authenticated(config,input.sessionToken,['merchant']);
   if(!config.ordersPool)throw new IntegrationError('M11_MERCHANT_ORDERS_UNAVAILABLE');
   await grant(config,actor,'merchant.orders.read',branch);
   return createMerchantIdentityBridgeLab({...config,ordersPool:config.ordersPool}).listOrders(input);
  },
  readLinkedMerchantOrder:async(input:{sessionToken:string;storeId:string;branchId:string;orderId:string})=>{
   configCheck(config);
   const branch=validUuid(input.branchId),actor=await authenticated(config,input.sessionToken,['merchant']);
   if(!config.ordersPool)throw new IntegrationError('M11_MERCHANT_ORDERS_UNAVAILABLE');
   await grant(config,actor,'merchant.orders.read',branch);
   return createMerchantIdentityBridgeLab({...config,ordersPool:config.ordersPool}).readOrder(input);
  },
  advanceLinkedMerchantKitchenOrder:async(input:{sessionToken:string;storeId:string;branchId:string;orderId:string;operationId:string;expectedVersion:string;target:'confirmed'|'preparing'|'ready'})=>{
   configCheck(config);
   const order=validUuid(input.orderId),actor=await authenticated(config,input.sessionToken,['merchant']);
   if(!config.ordersPool)throw new IntegrationError('M11_MERCHANT_ORDERS_UNAVAILABLE');
   // Dedicated kitchen action; M1 still checks membership under its order lock.
   await grant(config,actor,'merchant.orders.kitchen.advance',order);
   return createMerchantIdentityBridgeLab({...config,ordersPool:config.ordersPool}).advanceKitchenOrder(input);
  },
  readLinkedDriverLogistics:async(input:{sessionToken:string})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   await grant(config,actor,'driver.logistics.read',actor);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).readLogistics(input);
  },
  listLinkedDriverAssignments:async(input:{sessionToken:string})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   await grant(config,actor,'driver.assignments.list',actor);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).listAssigned(input);
  },
  changeLinkedDriverPresence:async(input:{sessionToken:string;online:boolean;operationId:string;expectedVersion:string})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   await grant(config,actor,'driver.presence.change',actor);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).changePresence(input);
  },
  heartbeatLinkedDriver:async(input:{sessionToken:string})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   await grant(config,actor,'driver.presence.heartbeat',actor);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).heartbeat(input);
  },
  listLinkedDriverOffers:async(input:{sessionToken:string})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   await grant(config,actor,'driver.offers.list',actor);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).listOffers(input);
  },
  acceptLinkedDriverOffer:async(input:{sessionToken:string;offerId:string})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']),offerId=validUuid(input.offerId);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   await grant(config,actor,'driver.offers.accept',offerId);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).acceptOffer(input);
  },
  declineLinkedDriverOffer:async(input:{sessionToken:string;offerId:string})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']),offerId=validUuid(input.offerId);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   await grant(config,actor,'driver.offers.decline',offerId);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).declineOffer(input);
  },
  readLinkedDriverDelivery:async(input:{sessionToken:string;orderId:string})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']),order=validUuid(input.orderId);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   await grant(config,actor,'driver.delivery.read',order);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).readActiveDelivery(input);
  },
  advanceLinkedDriverDelivery:async(input:{sessionToken:string;orderId:string;operationId:string;expectedVersion:string;target:'picked_up'|'on_the_way'})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']),order=validUuid(input.orderId);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   await grant(config,actor,'driver.delivery.advance',order);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).advanceAssignedDelivery(input);
  },
  recordLinkedDriverLocation:async(input:{sessionToken:string;latitude:number;longitude:number;accuracyMeters:number;sequence:string;observedAt:string})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   // Separate GPS rate bucket; cadence remains a provisional LAB limit.
   await grant(config,actor,'driver.location.record',actor);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).recordLocation(input);
  },
  createLinkedCoveredDelivery:async(input:{sessionToken:string;cart:LinkedPickupCart;idempotencyKey:string;placeId:string;expectedPlaceVersion:number})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['customer']),branch=validUuid(input.cart?.branchId);
   if(!config.ordersPool||!config.locationsPool||!config.locationCipher)throw new IntegrationError('M11_DELIVERY_CHECKOUT_UNAVAILABLE');
   await grant(config,actor,'customer.delivery.checkout',branch);
   return createCoveredReservedLabDelivery({...config,ordersPool:config.ordersPool,locationsPool:config.locationsPool,locationCipher:config.locationCipher},input);
  },
  /** Explicitly enabled local TEST path. No caller-supplied payment facts or addresses. */
  createLinkedStripeTestDelivery:async(input:{sessionToken:string;cart:LinkedPickupCart;idempotencyKey:string;placeId:string;expectedPlaceVersion:number})=>{
   configCheck(config);
   if(process.env.CORE_V2_CRECE_STRIPE_TEST_ENABLED!=='true'||!config.paymentsPool||!config.stripeTestClient||!config.ordersPool||!config.locationsPool||!config.locationCipher)
    throw new IntegrationError('M11_STRIPE_CUSTOMER_GATEWAY_DISABLED');
   const actor=await authenticated(config,input.sessionToken,['customer']),branch=validUuid(input.cart?.branchId);
   await grant(config,actor,'customer.delivery.checkout',branch);
   return startCoveredStripeTestLabDelivery({...config,ordersPool:config.ordersPool,paymentsPool:config.paymentsPool,locationsPool:config.locationsPool,locationCipher:config.locationCipher},config.stripeTestClient,{m4SessionToken:input.sessionToken,cart:input.cart,idempotencyKey:input.idempotencyKey,placeId:input.placeId,expectedPlaceVersion:input.expectedPlaceVersion});
  },
  issueLinkedStripeTestCustomerPin:async(input:{sessionToken:string;orderId:string})=>{
   configCheck(config);
   if(process.env.CORE_V2_CRECE_STRIPE_TEST_ENABLED!=='true'||!config.paymentsPool||!config.ordersPool)
    throw new IntegrationError('M11_STRIPE_CUSTOMER_GATEWAY_DISABLED');
   const actor=await authenticated(config,input.sessionToken,['customer']),orderId=validUuid(input.orderId);
   await grant(config,actor,'customer.delivery.pin.issue',orderId);
   try{
    return await issueLinkedStripeTestDeliveryPin({...config,ordersPool:config.ordersPool,paymentsPool:config.paymentsPool},{sessionToken:input.sessionToken,orderId});
   }catch(e){if(e instanceof OrderServiceError)throw new IntegrationError('M11_CUSTOMER_'+e.code);throw e;}
  },
  issueLinkedCustomerDeliveryPin:async(input:{sessionToken:string;orderId:string})=>
   withLinkedDeliveryBuyer(config,input,'customer.delivery.pin.issue',async(pool,buyer,order)=>({
    ...await issueBuyerHandoffPin(pool,buyer,order),commercialReady:false as const
   })),
  attestLinkedCustomerDeliveryCash:async(input:{sessionToken:string;orderId:string})=>
   withLinkedDeliveryBuyer(config,input,'customer.delivery.cash.attest',async(pool,buyer,order)=>({
    ...await attestCash(pool,order,buyer,'customer'),custodySettled:false as const,commercialReady:false as const
   })),
  attestLinkedDriverDeliveryCash:async(input:{sessionToken:string;orderId:string})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']),order=validUuid(input.orderId);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   await grant(config,actor,'driver.delivery.cash.attest',order);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).attestDeliveryCash(input);
  },
  completeLinkedDriverDelivery:async(input:{sessionToken:string;orderId:string;operationId:string;expectedVersion:string;pin:string})=>{
   configCheck(config);const actor=await authenticated(config,input.sessionToken,['courier']),order=validUuid(input.orderId);
   if(!config.ordersPool)throw new IntegrationError('M11_DRIVER_ORDERS_UNAVAILABLE');
   // Existing dedicated M9 action: do not add another security permission.
   await grant(config,actor,'driver.delivery.complete',order);
   return createDriverIdentityBridgeLab({...config,ordersPool:config.ordersPool}).finishAssignedDelivery(input);
  },
  /** Private previews authenticate M4, verify the current owner and scoped M9 grant. */
  previewCombo:async(input:{sessionToken:string;storeId:string;branchId:string;draftId:string;revision:number;quantity:number})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['merchant']);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.read',storeId);
   return previewCreceComboLab(config,input);
  },
  previewScheduledPickup:async(input:{sessionToken:string;storeId:string;branchId:string;draftId:string;revision:number;pickupAt:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['merchant']);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.read',storeId);
   return previewCreceScheduledPickupLab(config,input);
  },
  holdScheduledPickup:async(input:{sessionToken:string;storeId:string;branchId:string;draftId:string;revision:number;pickupAt:string;holdId:string})=>{
   const actor=await capacityCustomer(config,input.sessionToken);
   const storeId=validUuid(input.storeId),branchId=validUuid(input.branchId),draftId=validUuid(input.draftId),holdId=validUuid(input.holdId);
   if(!Number.isSafeInteger(input.revision)||input.revision<1||input.revision>100||typeof input.pickupAt!=='string'||!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(input.pickupAt)||!Number.isFinite(Date.parse(input.pickupAt))||new Date(input.pickupAt).toISOString()!==input.pickupAt)throw new IntegrationError('M11_CRECE_SCHEDULE_INPUT_INVALID');
   return tx(config.integrationPool,async c=>{
    // Lock operation, current proposal, then the specific branch. Draft edits
    // share the existing proposal lock; capacity is serialized across revisions.
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['crece.scheduled.operation|'+holdId]);
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['crece.draft|'+storeId+'|programados']);
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['crece.scheduled.branch|'+storeId+'|'+branchId]);
    const old=await capacityRead(c,holdId);
    if(old){
     if(old.customer_ref!==actor||old.store_id!==storeId||old.branch_id!==branchId||old.draft_id!==draftId||old.revision!==input.revision||old.pickup_at.toISOString()!==input.pickupAt)throw new IntegrationError('M11_CRECE_SCHEDULED_CAPACITY_CONFLICT');
     return capacityView(old,true);
    }
    const eligible=await c.query("SELECT 1 FROM tala_integration_v2.crece_founder_interest i JOIN tala_integration_v2.crece_founder_reviews r USING(application_id) JOIN tala_integration_v2.crece_founder_consents x USING(application_id) WHERE i.m6_store_id=$1 AND r.decision='approved'",[storeId]);
    if(eligible.rowCount!==1)throw new IntegrationError('M11_CRECE_SCHEDULED_NOT_APPROVED');
    const plan=await previewCreceScheduledPickupLab(config,{storeId,branchId,draftId,revision:input.revision,pickupAt:input.pickupAt},c);
    const active=await c.query("SELECT 1 FROM tala_integration_v2.crece_scheduled_capacity_holds h WHERE h.store_id=$1 AND h.branch_id=$2 AND h.customer_ref=$3 AND h.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.crece_scheduled_capacity_cancellations x WHERE x.hold_id=h.hold_id) LIMIT 1",[storeId,branchId,actor]);
    if(active.rowCount)throw new IntegrationError('M11_CRECE_SCHEDULED_CUSTOMER_ALREADY_HELD');
    // Check peak simultaneous occupancy rather than counting unrelated
    // overlaps. Endpoints are inclusive, matching the current M6 preview.
    const peak=(await c.query<{peak:number}>(
     "WITH active AS (SELECT prep_starts_at,pickup_at FROM tala_integration_v2.crece_scheduled_capacity_holds h WHERE h.store_id=$1 AND h.branch_id=$2 AND h.expires_at>clock_timestamp() AND h.prep_starts_at<=$4 AND h.pickup_at>=$3 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.crece_scheduled_capacity_cancellations x WHERE x.hold_id=h.hold_id)), points AS (SELECT $3::timestamptz AS at UNION SELECT prep_starts_at FROM active WHERE prep_starts_at>=$3) SELECT COALESCE(max((SELECT count(*) FROM active a WHERE a.prep_starts_at<=p.at AND a.pickup_at>=p.at)),0)::int AS peak FROM points p",[storeId,branchId,plan.prepStartsAt,plan.pickupAt])).rows[0]?.peak;
    if(peak===undefined||peak>=plan.configuredMaxConcurrent)throw new IntegrationError('M11_CRECE_SCHEDULED_CAPACITY_FULL');
    if(await authenticated(config,input.sessionToken,['customer'])!==actor)throw new IntegrationError('M11_CRECE_SESSION_OR_ROLE_DENIED');
    scheduledCapacityLab(config);
    const inserted=await c.query("WITH stamp AS (SELECT clock_timestamp() AS at) INSERT INTO tala_integration_v2.crece_scheduled_capacity_holds(hold_id,store_id,branch_id,customer_ref,draft_id,revision,prep_starts_at,pickup_at,configured_capacity,created_at,expires_at) SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,at,LEAST(at+interval '10 minutes',$7::timestamptz) FROM stamp WHERE at<$7::timestamptz",[holdId,storeId,branchId,actor,draftId,input.revision,plan.prepStartsAt,plan.pickupAt,plan.configuredMaxConcurrent]);
    if(inserted.rowCount!==1)throw new IntegrationError('M11_CRECE_SCHEDULE_NOTICE_INVALID');
    const row=await capacityRead(c,holdId);
    if(!row)throw new IntegrationError('M11_CRECE_SCHEDULED_CAPACITY_UNAVAILABLE');
    return capacityView(row);
   });
  },
  readScheduledPickupHold:async(input:{sessionToken:string;holdId:string})=>{
   const actor=await capacityCustomer(config,input.sessionToken),holdId=validUuid(input.holdId);
   return tx(config.integrationPool,async c=>{
    const row=await capacityRead(c,holdId);
    if(!row||row.customer_ref!==actor)throw new IntegrationError('M11_CRECE_SCHEDULED_HOLD_NOT_FOUND');
    if(await authenticated(config,input.sessionToken,['customer'])!==actor)throw new IntegrationError('M11_CRECE_SESSION_OR_ROLE_DENIED');
    scheduledCapacityLab(config);
    return capacityView(row);
   },true);
  },
  cancelScheduledPickupHold:async(input:{sessionToken:string;holdId:string})=>{
   const actor=await capacityCustomer(config,input.sessionToken),holdId=validUuid(input.holdId);
   return tx(config.integrationPool,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['crece.scheduled.operation|'+holdId]);
    const row=await capacityRead(c,holdId);
    if(!row||row.customer_ref!==actor)throw new IntegrationError('M11_CRECE_SCHEDULED_HOLD_NOT_FOUND');
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['crece.scheduled.branch|'+row.store_id+'|'+row.branch_id]);
    if(row.cancelled||row.expired)return capacityView(row,true);
    if(await authenticated(config,input.sessionToken,['customer'])!==actor)throw new IntegrationError('M11_CRECE_SESSION_OR_ROLE_DENIED');
    scheduledCapacityLab(config);
    await c.query('INSERT INTO tala_integration_v2.crece_scheduled_capacity_cancellations(hold_id) VALUES($1)',[holdId]);
    return capacityView({...row,cancelled:true});
   });
  },
  setOwnerCatalogPrice:async(input:{sessionToken:string;storeId:string;variantId:string;expectedVersion:number;priceCents:number})=>{
   const scope=await catalogWriteOwner(config,input,'merchant.catalog.price.write');
   const result=await setVariantPrice(config.restaurantsPool,{actorId:scope.actor},{storeId:scope.storeId,variantId:scope.variantId,expectedVersion:input.expectedVersion,priceCents:input.priceCents});
   return {...result,testOnly:true as const,commercialReady:false as const};
  },
  adjustOwnerCatalogStock:async(input:{sessionToken:string;storeId:string;variantId:string;operationId:string;delta:number;reason:'restock'|'correction'|'waste'})=>{
   const scope=await catalogWriteOwner(config,input,'merchant.catalog.stock.write');
   const result=await adjustStock(config.restaurantsPool,{actorId:scope.actor},{storeId:scope.storeId,variantId:scope.variantId,operationId:validUuid(input.operationId),delta:input.delta,reason:input.reason});
   return {...result,testOnly:true as const,commercialReady:false as const};
  },
  previewOwnerPublicCatalog:async(input:{sessionToken:string;storeId:string;afterProductId?:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['merchant']);
   await Promise.all([correctDb(config.usersPool,'tala_users_v2_test'),correctDb(config.restaurantsPool,'tala_restaurants_v2_test')]);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.read',storeId);
   const result=await catalogProjection(config,storeId,actor,input.afterProductId);
   if(await authenticated(config,input.sessionToken,['merchant'])!==actor)throw new IntegrationError('M11_CRECE_PROFILE_SCOPE_CHANGED');
   return result;
  },
  /** Private TEST publication only. UUID is a destination identifier, not authentication. */
  publishOwnerCatalog:async(input:{sessionToken:string;storeId:string;publicationId:string;expectedVersion:number})=>{
   const {storeId,actor}=await publicationOwner(config,input),publicationId=validUuid(input.publicationId);
   if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1)throw new IntegrationError('M11_CRECE_PUBLICATION_VERSION_INVALID');
   return tx(config.integrationPool,async c=>{
    const applicationId=await lockApprovedPublication(c,storeId);
    const view=await catalogProjection(config,storeId,actor);
    if(view.profileVersion!==input.expectedVersion||!view.publicationPreflight.basicContentReady)throw new IntegrationError('M11_CRECE_PUBLICATION_NOT_READY');
    const existing=await c.query<{publication_id:string;owner_id:string;profile_version:number;revoked:boolean}>(
     'SELECT p.publication_id,p.owner_id,p.profile_version,EXISTS(SELECT 1 FROM tala_integration_v2.crece_catalog_revocations r WHERE r.publication_id=p.publication_id) AS revoked FROM tala_integration_v2.crece_catalog_publications p WHERE p.store_id=$1 AND (p.publication_id=$2 OR NOT EXISTS(SELECT 1 FROM tala_integration_v2.crece_catalog_revocations r WHERE r.publication_id=p.publication_id))',[storeId,publicationId]);
    const replay=existing.rows.find(p=>p.publication_id===publicationId);
    if(replay&&(replay.revoked||replay.owner_id!==actor||replay.profile_version!==input.expectedVersion))throw new IntegrationError('M11_CRECE_PUBLICATION_CONFLICT');
    if(existing.rows.some(p=>!p.revoked&&p.publication_id!==publicationId))throw new IntegrationError('M11_CRECE_PUBLICATION_ALREADY_ACTIVE');
    if(await authenticated(config,input.sessionToken,['merchant'])!==actor)throw new IntegrationError('M11_CRECE_PROFILE_SCOPE_CHANGED');
    publicationLab(config);
    if(!replay)await c.query('INSERT INTO tala_integration_v2.crece_catalog_publications(publication_id,application_id,store_id,owner_id,profile_version) VALUES($1,$2,$3,$4,$5)',[publicationId,applicationId,storeId,actor,input.expectedVersion]);
    return {publicationId,isolatedPublished:true as const,replayed:!!replay,publicPublished:false as const,commercialReady:false as const};
   });
  },
  revokeOwnerCatalog:async(input:{sessionToken:string;storeId:string;publicationId:string})=>{
   const {storeId,actor}=await publicationOwner(config,input),publicationId=validUuid(input.publicationId);
   return tx(config.integrationPool,async c=>{
    await lockApprovedPublication(c,storeId);
    const row=await c.query('SELECT 1 FROM tala_integration_v2.crece_catalog_publications WHERE publication_id=$1 AND store_id=$2 AND owner_id=$3',[publicationId,storeId,actor]);
    if(row.rowCount!==1)throw new IntegrationError('M11_CRECE_PUBLICATION_NOT_FOUND');
    if(await authenticated(config,input.sessionToken,['merchant'])!==actor)throw new IntegrationError('M11_CRECE_PROFILE_SCOPE_CHANGED');
    publicationLab(config);
    const result=await c.query('INSERT INTO tala_integration_v2.crece_catalog_revocations(publication_id) VALUES($1) ON CONFLICT(publication_id) DO NOTHING',[publicationId]);
    return {revoked:true as const,replayed:result.rowCount===0,publicPublished:false as const};
   });
  },
  resolvePublishedCatalog:async(input:{sessionToken:string;publicationId:string;afterProductId?:string})=>{
   publicationLab(config);
   await Promise.all([correctDb(config.usersPool,'tala_users_v2_test'),correctDb(config.restaurantsPool,'tala_restaurants_v2_test')]);
   const actor=await authenticated(config,input.sessionToken,['customer']),publicationId=validUuid(input.publicationId);
   return tx(config.integrationPool,async c=>{
    const read=()=>c.query<{store_id:string;owner_id:string;profile_version:number}>(
     "SELECT p.store_id,p.owner_id,p.profile_version FROM tala_integration_v2.crece_catalog_publications p JOIN tala_integration_v2.crece_founder_reviews r USING(application_id) WHERE p.publication_id=$1 AND r.decision='approved' AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.crece_catalog_revocations x WHERE x.publication_id=p.publication_id)",[publicationId]);
    const found=(await read()).rows[0];
    if(!found)throw new IntegrationError('M11_CRECE_PUBLICATION_NOT_FOUND');
    const view=await catalogProjection(config,found.store_id,found.owner_id,input.afterProductId);
    if(view.profileVersion!==found.profile_version||!view.publicationPreflight.basicContentReady||!(await read()).rowCount||await authenticated(config,input.sessionToken,['customer'])!==actor)throw new IntegrationError('M11_CRECE_PUBLICATION_NOT_FOUND');
    publicationLab(config);
    return {name:view.name,description:view.description,currency:view.currency,products:view.products,nextCursor:view.nextCursor,availabilityConfirmed:false as const,isolatedPublished:true as const,commercialReady:false as const};
   },true);
  },
  readOwnerProfile:async(input:{sessionToken:string;storeId:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['merchant']);
   await Promise.all([correctDb(config.usersPool,'tala_users_v2_test'),correctDb(config.restaurantsPool,'tala_restaurants_v2_test')]);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.read',storeId);
   const store=owned.store;
   let isolatedPublication:{activePublicationId:string|null;profileVersion:number|null;current:boolean}|undefined;
   if(publicationEnabled()){
    isolatedPublication=await tx(config.integrationPool,async c=>{
     const q=await c.query<{publication_id:string|null;profile_version:number|null}>(
      "SELECT p.publication_id,p.profile_version FROM tala_integration_v2.crece_founder_interest i JOIN tala_integration_v2.crece_founder_reviews r USING(application_id) JOIN tala_integration_v2.crece_founder_consents x USING(application_id) LEFT JOIN tala_integration_v2.crece_catalog_publications p ON p.application_id=i.application_id AND p.store_id=i.m6_store_id AND p.owner_id=$2 AND NOT EXISTS(SELECT 1 FROM tala_integration_v2.crece_catalog_revocations v WHERE v.publication_id=p.publication_id) WHERE i.m6_store_id=$1 AND r.decision='approved'",[storeId,actor]);
     if(q.rows.length>1)throw new IntegrationError('M11_CRECE_PUBLICATION_CONFLICT');
     const row=q.rows[0];
     return row?{activePublicationId:row.publication_id,profileVersion:row.profile_version,current:row.publication_id!==null&&row.profile_version===store.version&&store.status==='ready'}:undefined;
    },true);
    const latest=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
    if(latest?.store.owner_id!==actor||latest.store.version!==store.version||await authenticated(config,input.sessionToken,['merchant'])!==actor)throw new IntegrationError('M11_CRECE_PROFILE_SCOPE_CHANGED');
    if(!publicationEnabled())isolatedPublication=undefined;
   }
   return {name:store.display_name,description:store.description,slug:store.slug,kind:store.kind,status:store.status,version:store.version,publicPublished:false as const,shareUrl:null,commercialReady:false as const,financialWrites:false as const,...(isolatedPublication?{isolatedPublication}:{})};
  },
  updateOwnerProfile:async(input:{sessionToken:string;storeId:string;expectedVersion:number;name:string;description:string})=>{
   configCheck(config);
   const approved=()=>process.env.NODE_ENV==='test'&&process.env.TALA_CRECE_PROFILE_WRITE_APPROVAL==='I_APPROVE_ISOLATED_CRECE_PROFILE_ONLY'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED==='false'&&process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED==='false';
   if(!approved())throw new IntegrationError('M11_CRECE_PROFILE_WRITE_DISABLED');
   if(typeof input.name!=='string'||typeof input.description!=='string'||input.name.trim().length<2||input.name.trim().length>100||input.description.trim().length>1000)throw new IntegrationError('M11_CRECE_PROFILE_INVALID');
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['merchant']);
   await Promise.all([correctDb(config.usersPool,'tala_users_v2_test'),correctDb(config.restaurantsPool,'tala_restaurants_v2_test')]);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.write',storeId);
   if(!approved())throw new IntegrationError('M11_CRECE_PROFILE_WRITE_DISABLED');
   const result=await updateStore(config.restaurantsPool,{actorId:actor},{storeId,expectedVersion:input.expectedVersion,name:input.name,description:input.description});
   return {...result,testOnly:true as const,commercialReady:false as const,publicPublished:false as const};
  },
  readOwnerBranchClosures:async(input:{sessionToken:string;storeId:string;branchId:string})=>{
   const {storeId,branchId,actor}=await scheduleOwner(config,input,'crece.draft.read');
   const result=await listBranchClosures(config.restaurantsPool,{actorId:actor},{storeId,branchId});
   const recoveryScope=process.env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL==='I_APPROVE_ISOLATED_CRECE_SCHEDULE_ONLY'?createHmac('sha256',config.security.pseudonymKey).update('crece-closure-recovery:v1|'+actor+'|'+storeId+'|'+branchId).digest('hex'):null;
   return {branchId,recoveryScope,closures:result.closures.map(row=>({closureId:validUuid(row.id),startsAt:new Date(row.starts_at).toISOString(),endsAt:new Date(row.ends_at).toISOString(),reason:String(row.reason),cancelledAt:row.cancelled_at===null?null:new Date(row.cancelled_at).toISOString()})),sourceMayBeTruncated:result.closures.length===100,timeZone:'America/Mexico_City' as const,commercialReady:false as const,financialWrites:false as const};
  },
  createOwnerBranchClosure:async(input:{sessionToken:string;storeId:string;branchId:string;operationId:string;startsAt:string;endsAt:string;reason:'holiday'|'maintenance'|'emergency'|'other'})=>{
   const {storeId,branchId,actor}=await scheduleOwner(config,input,'merchant.branch.availability.write');
   const result=await scheduleBranchClosure(config.restaurantsPool,{actorId:actor},{storeId,branchId,operationId:validUuid(input.operationId),startsAt:input.startsAt,endsAt:input.endsAt,reason:input.reason});
   return {...result,branchId,testOnly:true as const,commercialReady:false as const,existingOrdersCancelled:false as const};
  },
  cancelOwnerBranchClosure:async(input:{sessionToken:string;storeId:string;branchId:string;closureId:string})=>{
   const {storeId,branchId,actor}=await scheduleOwner(config,input,'merchant.branch.availability.write');
   const result=await cancelBranchClosure(config.restaurantsPool,{actorId:actor},{storeId,branchId,closureId:validUuid(input.closureId)});
   return {...result,branchId,testOnly:true as const,commercialReady:false as const,existingOrdersCancelled:false as const};
  },
  readOwnerBranchSchedule:async(input:{sessionToken:string;storeId:string;branchId:string})=>{
   const {storeId,branchId,actor}=await scheduleOwner(config,input,'crece.draft.read');
   const schedule=await readBranchSchedule(config.restaurantsPool,{actorId:actor},{storeId,branchId});
   const availability=await getBranchAvailability(config.restaurantsPool,{storeId,branchId});
   return {...schedule,availability,commercialReady:false as const,financialWrites:false as const,capacityConfirmed:false as const};
  },
  setOwnerBranchSchedule:async(input:{sessionToken:string;storeId:string;branchId:string;expectedVersion:number;days:ScheduleDay[]})=>{
   const {storeId,branchId,actor}=await scheduleOwner(config,input,'merchant.branch.schedule.write');
   if(!Array.isArray(input.days)||input.days.length!==7)throw new IntegrationError('M11_CRECE_SCHEDULE_WEEK_REQUIRED');
   for(const day of input.days){
    if(!day||typeof day!=='object'||Array.isArray(day)||!Number.isInteger(day.weekday)||typeof day.closed!=='boolean'||Object.keys(day).some(k=>!['weekday','closed','intervals'].includes(k))||(!day.closed&&!Array.isArray(day.intervals))||(day.closed&&day.intervals!==undefined&&(!Array.isArray(day.intervals)||day.intervals.length!==0)))throw new IntegrationError('M11_CRECE_SCHEDULE_INVALID');
    for(const interval of day.intervals??[]){
     if(!interval||typeof interval!=='object'||Array.isArray(interval)||Object.keys(interval).length!==2||!Object.hasOwn(interval,'openMinute')||!Object.hasOwn(interval,'closeMinute')||!Number.isInteger(interval.openMinute)||!Number.isInteger(interval.closeMinute))throw new IntegrationError('M11_CRECE_SCHEDULE_INVALID');
    }
   }
   const result=await setBranchSchedule(config.restaurantsPool,{actorId:actor},{storeId,branchId,expectedVersion:input.expectedVersion,days:input.days});
   return {...result,testOnly:true as const,commercialReady:false as const};
  },
  setOwnerBranchActive:async(input:{sessionToken:string;storeId:string;branchId:string;expectedVersion:number;active:boolean})=>{
   const {storeId,branchId,actor}=await scheduleOwner(config,input,'merchant.branch.availability.write');
   const result=await setBranchActive(config.restaurantsPool,{actorId:actor},{storeId,branchId,expectedVersion:input.expectedVersion,active:input.active});
   return {...result,testOnly:true as const,commercialReady:false as const,existingOrdersCancelled:false as const};
  },
  readOwnerBranchStock:async(input:{sessionToken:string;storeId:string;branchId:string;afterVariantId?:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),branchId=validUuid(input.branchId);
   const actor=await authenticated(config,input.sessionToken,['merchant']);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.read',branchId);
   const balance=await readBranchStock(config.restaurantsPool,{actorId:actor},{storeId,branchId});
   const catalog=await readCatalog(config.restaurantsPool,{actorId:actor},storeId);
   const variants=new Map(catalog.variants.map(v=>[v.id,v]));
   const products=new Map(catalog.products.filter(p=>p.archived_at===null).map(p=>[p.id,p]));
   const rows=[...balance.balances].sort((a,b)=>a.variant_id.localeCompare(b.variant_id));
   const cursor=input.afterVariantId===undefined?null:validUuid(input.afterVariantId);
   if(cursor&&!rows.some(v=>v.variant_id===cursor))throw new IntegrationError('M11_CRECE_BRANCH_STOCK_CURSOR_INVALID');
   const remaining=rows.filter(v=>cursor===null||v.variant_id.localeCompare(cursor)>0),page=remaining.slice(0,20);
   return {branchId,balances:page.map(row=>{
    const variant=variants.get(row.variant_id),product=variant&&products.get(variant.product_id);
    return {variantId:row.variant_id,quantity:row.quantity,version:row.version,productName:product?.name??null,variantName:variant?.label??null,active:product?.is_active===true&&variant?.is_active===true};
   }),nextCursor:remaining.length>20?page.at(-1)!.variant_id:null,sourceMayBeTruncated:balance.balances.length===500||catalog.products.length===500||catalog.variants.length===2000,sharedStockIncluded:false as const,commercialReady:false as const,financialWrites:false as const};
  },
  adjustOwnerBranchStock:async(input:{sessionToken:string;storeId:string;branchId:string;variantId:string;operationId:string;delta:number;reason:'restock'|'correction'|'waste'})=>{
   const branchId=validUuid(input.branchId);
   const scope=await catalogWriteOwner(config,input,'merchant.catalog.stock.write');
   // Same variant-scoped stock permission; M6 checks the exact store, branch
   // and inventory mode within its transaction and binds them to the receipt.
   const result=await adjustBranchStock(config.restaurantsPool,{actorId:scope.actor},{storeId:scope.storeId,branchId,variantId:scope.variantId,operationId:validUuid(input.operationId),delta:input.delta,reason:input.reason});
   return {...result,testOnly:true as const,commercialReady:false as const};
  },
  readOwnerCatalog:async(input:{sessionToken:string;storeId:string;afterProductId?:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['merchant']);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.read',storeId);
   const catalog=await readCatalog(config.restaurantsPool,{actorId:actor},storeId);
   // The canonical M6 read is capped at 500 products and 2000 variants.
   // Do not claim completeness when either cap is reached.
   const products=catalog.products.filter(p=>p.archived_at===null).sort((a,b)=>a.id.localeCompare(b.id));
   const cursor=input.afterProductId===undefined?null:validUuid(input.afterProductId);
   if(cursor&&!products.some(p=>p.id===cursor))throw new IntegrationError('M11_CRECE_CATALOG_CURSOR_INVALID');
   const remaining=products.filter(p=>cursor===null||p.id.localeCompare(cursor)>0);
   const page=remaining.slice(0,10);
   const recoveryScope=process.env.TALA_CRECE_CATALOG_WRITE_APPROVAL==='I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY'?createHmac('sha256',config.security.pseudonymKey).update('crece-stock-recovery:v1|'+actor+'|'+storeId).digest('hex'):null;
   return {recoveryScope,products:page.map(p=>{
    const variants=catalog.variants.filter(v=>v.product_id===p.id).sort((a,b)=>a.id.localeCompare(b.id));
    return {productId:p.id,name:p.name,category:p.category,active:p.is_active,variants:variants.slice(0,20).map(v=>{
     if(!('branch_stock_enabled' in v)||typeof v.branch_stock_enabled!=='boolean')throw new IntegrationError('M11_CRECE_CATALOG_SOURCE_INVALID');
     return {...(process.env.TALA_CRECE_CATALOG_WRITE_APPROVAL==='I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY'?{variantId:v.id,version:v.version}:{}),name:v.label,priceMinor:String(v.price_cents),active:v.is_active,stockMode:v.track_stock?(v.branch_stock_enabled?'branch':'shared'):'untracked',sharedStock:v.track_stock&&!v.branch_stock_enabled?v.stock_quantity:null};
    }),variantsTruncated:variants.length>20};
   }),nextCursor:remaining.length>10?page.at(-1)!.id:null,sourceMayBeTruncated:catalog.products.length===500||catalog.variants.length===2000,commercialReady:false as const,financialWrites:false as const};
  },
  readBranchOverview:async(input:{sessionToken:string;storeId:string;limit?:number;afterBranchId?:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['merchant']);
   await grant(config,actor,'crece.draft.read',storeId);
   const result=await readCreceBranchOverviewLab(config,input);
   return {...result,reportAvailable:Boolean(config.analyticsPool&&process.env.NODE_ENV==='test'&&process.env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED==='false'&&process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED==='false')};
  },
  readOwnerBranchWallet:async(input:{sessionToken:string;storeId:string;branchId:string})=>{
   configCheck(config);
   if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw new IntegrationError('M11_CRECE_COMMERCIAL_DISABLED');
   const storeId=validUuid(input.storeId),branchId=validUuid(input.branchId);
   const actor=await authenticated(config,input.sessionToken,['merchant']);
   if(!config.financePool)throw new IntegrationError('M11_CRECE_WALLET_SOURCE_UNAVAILABLE');
   await Promise.all([correctDb(config.usersPool,'tala_users_v2_test'),correctDb(config.restaurantsPool,'tala_restaurants_v2_test'),correctDb(config.integrationPool,'tala_integration_v2_test'),correctDb(config.financePool,'tala_finance_v2_test')]);
   const owner=async()=>{const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');};
   await owner();
   await grant(config,actor,'crece.draft.read',storeId);
   const link=async()=> (await config.integrationPool.query<{m1_restaurant_id:string}>('SELECT m1_restaurant_id FROM tala_integration_v2.branch_catalog_links WHERE m6_store_id=$1 AND m6_branch_id=$2',[storeId,branchId])).rows[0];
   const before=await link();
   if(!before)throw new IntegrationError('M11_CRECE_WALLET_BRANCH_NOT_LINKED');
   const merchantId=validUuid(before.m1_restaurant_id);
   const snapshot=await readMerchantWalletSnapshot(config.financePool,merchantId) as {singleSnapshotVerified:boolean;balance:{restaurantId:string;currency:string;source:string;pendingMinor:string;availableMinor:string;withdrawable:boolean};statement:{restaurantId:string;currency:string;source:string;balanceAvailableMinor:string;withdrawalsAuthorized:boolean;hasMore:boolean;entries:Array<{kind:string;pendingDeltaMinor:string;recordedAt:string}>}};
   const {balance,statement}=snapshot;
   if(snapshot.singleSnapshotVerified!==true||balance.restaurantId!==merchantId||statement.restaurantId!==merchantId||balance.currency!=='MXN'||statement.currency!=='MXN'||balance.source!=='internal_accounting_only'||statement.source!=='internal_accounting_only'||balance.availableMinor!=='0'||balance.withdrawable!==false||statement.balanceAvailableMinor!=='0'||statement.withdrawalsAuthorized!==false||typeof balance.pendingMinor!=='string'||!/^[0-9]+$/.test(balance.pendingMinor)||typeof statement.hasMore!=='boolean'||!Array.isArray(statement.entries)||statement.entries.length>25)throw new IntegrationError('M11_CRECE_WALLET_SOURCE_INVALID');
   const entries=statement.entries.map(entry=>{
    if(!['allocation_held','full_held_reversal','merchant_cash_remittance'].includes(entry.kind)||typeof entry.pendingDeltaMinor!=='string'||!/^-?[0-9]+$/.test(entry.pendingDeltaMinor)||typeof entry.recordedAt!=='string'||!Number.isFinite(Date.parse(entry.recordedAt)))throw new IntegrationError('M11_CRECE_WALLET_SOURCE_INVALID');
    return {kind:entry.kind,pendingDeltaMinor:entry.pendingDeltaMinor,recordedAt:entry.recordedAt};
   });
   await owner();
   if(await authenticated(config,input.sessionToken,['merchant'])!==actor||(await link())?.m1_restaurant_id!==merchantId)throw new IntegrationError('M11_CRECE_WALLET_SCOPE_CHANGED');
   return {branchId,currency:'MXN' as const,pendingMinor:balance.pendingMinor,availableMinor:'0' as const,entries,hasMore:statement.hasMore,source:'M3' as const,internalAccountingOnly:true as const,singleSnapshotVerified:true as const,stripeReconciled:false as const,withdrawalsAuthorized:false as const,financialWrites:false as const,commercialReady:false as const};
  },
  readOwnerBranchReport:async(input:{sessionToken:string;storeId:string;branchId:string;from:string;to:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),branchId=validUuid(input.branchId),actor=await authenticated(config,input.sessionToken,['merchant']);
   if(!config.analyticsPool)throw new IntegrationError('M11_CRECE_REPORT_SOURCE_UNAVAILABLE');
   await Promise.all([correctDb(config.usersPool,'tala_users_v2_test'),correctDb(config.restaurantsPool,'tala_restaurants_v2_test')]);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.read',storeId);
   return readCreceBranchReportLab({...config,analyticsPool:config.analyticsPool},{actorId:actor,storeId,branchId,from:input.from,to:input.to});
  },
  previewQuality:async(input:{sessionToken:string;storeId:string;branchId:string;draftId:string;revision:number})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['merchant']);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.read',storeId);
   if(!config.analyticsPool)throw new IntegrationError('M11_CRECE_QUALITY_EVIDENCE_UNAVAILABLE');
   return previewCreceQualityLab({...config,analyticsPool:config.analyticsPool},input);
  },
  /** Store-scoped coupon/campaign summaries; never expose customer refs or central fund balances. */
  readCouponRules:async(input:{sessionToken:string;storeId:string;limit?:number;afterRuleId?:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['merchant']);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.read',storeId);
   const limit=input.limit??25,cursor=input.afterRuleId===undefined?null:validUuid(input.afterRuleId);
   if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new IntegrationError('M11_CRECE_PAGE_LIMIT_INVALID');
   return tx(config.integrationPool,async c=>{
    const rows=await c.query<{id:string;code:string;percent_bps:number;max_uses:number;expires_on:string;held:number}>(
     'SELECT r.id,r.code,r.percent_bps,r.max_uses,r.expires_on::text, '+
     '(SELECT count(*)::int FROM tala_integration_v2.crece_coupon_lab_holds h '+
     'WHERE h.rule_id=r.id AND h.expires_at>clock_timestamp() AND NOT EXISTS '+
     '(SELECT 1 FROM tala_integration_v2.crece_coupon_lab_releases e WHERE e.hold_id=h.id)) AS held '+
     'FROM tala_integration_v2.crece_coupon_lab_rules r WHERE r.store_id=$1 AND ($2::uuid IS NULL OR r.id>$2) ORDER BY r.id LIMIT $3',
     [storeId,cursor,limit+1]);
    const page=rows.rows.slice(0,limit);
    return {rules:page.map(r=>({ruleId:r.id,code:r.code,percentBps:r.percent_bps,maxUses:r.max_uses,
     expiresOn:r.expires_on,held:r.held,published:false as const})),nextCursor:rows.rows.length>limit?page.at(-1)!.id:null,commercialReady:false as const};
   },true);
  },
  readCampaigns:async(input:{sessionToken:string;storeId:string;limit?:number;afterCampaignId?:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['merchant']);
   const owned=await readStore(config.restaurantsPool,{actorId:actor},storeId).catch(()=>null);
   if(owned?.store.owner_id!==actor)throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.read',storeId);
   const limit=input.limit??25,cursor=input.afterCampaignId===undefined?null:validUuid(input.afterCampaignId);
   if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw new IntegrationError('M11_CRECE_PAGE_LIMIT_INVALID');
   return tx(config.integrationPool,async c=>{
    const rows=await c.query<{id:string;budget_minor:string;starts_on:string;ends_on:string;held:string;spent:string}>(
     'SELECT p.id,p.budget_minor,p.starts_on::text,p.ends_on::text, amounts.* '+
     'FROM tala_integration_v2.crece_marketing_lab_campaigns p CROSS JOIN LATERAL (SELECT '+
     "coalesce(sum(h.subsidy_minor) FILTER(WHERE o.outcome IS NULL AND h.expires_at>clock_timestamp()),0)::text AS held,"+
     "coalesce(sum(h.subsidy_minor) FILTER(WHERE o.outcome='simulated_spent'),0)::text AS spent "+
     'FROM tala_integration_v2.crece_marketing_lab_holds h LEFT JOIN tala_integration_v2.crece_marketing_lab_outcomes o ON o.hold_id=h.id '+
     'WHERE h.campaign_id=p.id) amounts WHERE p.store_id=$1 AND ($2::uuid IS NULL OR p.id>$2) ORDER BY p.id LIMIT $3',
     [storeId,cursor,limit+1]);
    const page=rows.rows.slice(0,limit);
    return {campaigns:page.map(p=>({campaignId:p.id,budgetMinor:p.budget_minor,startsOn:p.starts_on,endsOn:p.ends_on,
     heldMinor:p.held,simulatedSpentMinor:p.spent,financing:'tala_eats' as const,published:false as const})),
     nextCursor:rows.rows.length>limit?page.at(-1)!.id:null,commercialReady:false as const};
   },true);
  },
  readMyLoyalty:async(input:{sessionToken:string;storeId:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['customer']);
   await grant(config,actor,'crece.benefit.list',storeId);
   // The account identity is always the verified M4 subject, never user input.
   return createCreceLoyaltyLab(config.integrationPool).readBalance({storeId,customerRef:actor});
  },
  submitCorporate:async(input:{sessionToken:string;operationId:string;storeId:string;branchId:string;draftId:string;revision:number;people:number;pickupAt:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),actor=await authenticated(config,input.sessionToken,['customer']);
   await grant(config,actor,'crece.benefit.request',storeId);
   return createCreceCorporateLab(config).submit(input);
  },
  offerCorporate:async(input:{sessionToken:string;requestId:string;operationId:string;unitMinor:number})=>{
   configCheck(config);
   const id=validUuid(input.requestId),actor=await authenticated(config,input.sessionToken,['merchant']);
   await grant(config,actor,'crece.benefit.review',id);
   return createCreceCorporateLab(config).offer(input);
  },
  respondCorporate:async(input:{sessionToken:string;requestId:string;operationId:string;decision:'accepted'|'declined'|'cancelled'})=>{
   configCheck(config);
   const id=validUuid(input.requestId),actor=await authenticated(config,input.sessionToken,['customer']);
   await grant(config,actor,'crece.benefit.request',id);
   return createCreceCorporateLab(config).respond(input);
  },
  readCorporate:async(input:{sessionToken:string;requestId:string;as:'customer'|'merchant'})=>{
   configCheck(config);
   if(input.as!=='customer'&&input.as!=='merchant')throw new IntegrationError('M11_CRECE_CORPORATE_INPUT_INVALID');
   const id=validUuid(input.requestId),actor=await authenticated(config,input.sessionToken,[input.as]);
   await grant(config,actor,'crece.benefit.list',id);
   return createCreceCorporateLab(config).read(input);
  },
  /** All eight previously planned features can persist STRICTLY VALIDATED
   * merchant-owned LAB proposals, never issue a public coupon, order, badge,
   * branch, loyalty point, financial write, or booking.
   */
  saveFutureDraft:async(input:{
   sessionToken:string;storeId:string;operationId:string;
   featureId:CreceFutureId;expectedRevision:number;proposal:unknown
  })=>{
   configCheck(config);
   const storeId=validUuid(input.storeId),op=validUuid(input.operationId);
   if(!Number.isSafeInteger(input.expectedRevision)||
     input.expectedRevision<0||input.expectedRevision>99)
    throw new IntegrationError('M11_CRECE_DRAFT_VERSION_INVALID');
   const proposal=normalizeCreceDraft(input.featureId,input.proposal);
   const actor=await authenticated(config,input.sessionToken,['merchant']);
   const store=await readStore(config.restaurantsPool,{actorId:actor},storeId)
    .catch(()=>null);
   if(store?.store?.owner_id!==actor)
    throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.write',storeId);
   return tx(config.integrationPool,async c=>{
    // A single operation ID cannot race across different stores/features.
    await c.query(
     'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
     ['crece.draft.operation|'+op]);
    await c.query(
     'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
     ['crece.draft|'+storeId+'|'+input.featureId]);
    const previousOperation=await c.query<{
     id:string;store_id:string;feature_id:string;actor_id:string;
     revision:number;proposal:unknown
    }>(
     'SELECT d.id,d.store_id,d.feature_id,v.actor_id,'+
     'v.revision,v.proposal FROM '+
     'tala_integration_v2.crece_feature_draft_versions v '+
     'JOIN tala_integration_v2.crece_feature_drafts d '+
     'ON d.id=v.draft_id WHERE v.operation_id=$1::uuid',[op]);
    const prev=previousOperation.rows[0];
    if(prev){
     if(prev.store_id!==storeId||prev.feature_id!==input.featureId||
       prev.actor_id!==actor||prev.revision!==input.expectedRevision+1||
       !isDeepStrictEqual(prev.proposal,proposal))
      throw new IntegrationError('M11_CRECE_DRAFT_OPERATION_CONFLICT');
     return Object.freeze({draftId:prev.id,revision:prev.revision,
      replayed:true,published:false as const});
    }
    const existing=await c.query<{id:string;owner_id:string}>(
     'SELECT id,owner_id FROM tala_integration_v2.crece_feature_drafts '+
     'WHERE store_id=$1::uuid AND feature_id=$2 FOR UPDATE',
     [storeId,input.featureId]);
    let draft=existing.rows[0]?.id;
    if(existing.rows[0]&&existing.rows[0].owner_id!==actor)
      throw new IntegrationError('M11_CRECE_DRAFT_OWNER_CHANGED');
    if(!draft){
     if(input.expectedRevision!==0)
      throw new IntegrationError('M11_CRECE_DRAFT_VERSION_CONFLICT');
     const inserted=await c.query<{id:string}>(
      'INSERT INTO tala_integration_v2.crece_feature_drafts '+
      '(store_id,owner_id,feature_id) '+
      'VALUES($1::uuid,$2::uuid,$3) RETURNING id',
      [storeId,actor,input.featureId]);
     draft=inserted.rows[0]?.id;
    }
    if(!draft)throw new IntegrationError('M11_CRECE_DRAFT_WRITE_FAILED');
    const current=await c.query<{revision:number}>(
     'SELECT revision FROM tala_integration_v2.crece_feature_draft_versions '+
     'WHERE draft_id=$1::uuid ORDER BY revision DESC LIMIT 1',[draft]);
    const latest=current.rows[0]?.revision??0;
    if(latest!==input.expectedRevision)
     throw new IntegrationError('M11_CRECE_DRAFT_VERSION_CONFLICT');
    const revision=latest+1;
    if(revision>100)
     throw new IntegrationError('M11_CRECE_DRAFT_REVISION_LIMIT');
    await c.query(
     'INSERT INTO tala_integration_v2.crece_feature_draft_versions '+
     '(draft_id,operation_id,actor_id,revision,proposal) '+
     'VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5::jsonb)',
     [draft,op,actor,revision,JSON.stringify(proposal)]);
    return Object.freeze({draftId:draft,revision,
     replayed:false,published:false as const});
   });
  },
  listMyFutureDrafts:async(input:{sessionToken:string;storeId:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId);
   const actor=await authenticated(config,input.sessionToken,['merchant']);
   const store=await readStore(config.restaurantsPool,{actorId:actor},storeId)
    .catch(()=>null);
   if(store?.store?.owner_id!==actor)
    throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   await grant(config,actor,'crece.draft.read',storeId);
   return tx(config.integrationPool,async c=>{
    const data=await c.query<{
     id:string;feature_id:CreceFutureId;
     revision:number;proposal:unknown
    }>(
     'SELECT d.id,d.feature_id,v.revision,v.proposal '+
     'FROM tala_integration_v2.crece_feature_drafts d '+
     'JOIN LATERAL (SELECT revision,proposal FROM '+
     'tala_integration_v2.crece_feature_draft_versions '+
     'WHERE draft_id=d.id ORDER BY revision DESC LIMIT 1) v ON true '+
     'WHERE d.store_id=$1::uuid AND d.owner_id=$2::uuid '+
     'ORDER BY d.feature_id',[storeId,actor]);
    return data.rows.map(x=>Object.freeze({
     draftId:x.id,featureId:x.feature_id,revision:x.revision,
     proposal:x.proposal,published:false as const
    }));
   },true);
  },
  /** Owner sees its own real decision, never another store's application. */
  readMyStatus:async(input:{sessionToken:string;storeId:string})=>{
   configCheck(config);
   const storeId=validUuid(input.storeId);
   const subjectId=await authenticated(config,input.sessionToken,['merchant']);
   const store=await readStore(config.restaurantsPool,
    {actorId:subjectId},storeId).catch(()=>null);
   if(store?.store?.owner_id!==subjectId)
    throw new IntegrationError('M11_CRECE_OWNER_REQUIRED');
   return tx(config.integrationPool,async c=>{
    const data=await c.query<{
     application_id:string;decision:Decision|null;
     agreement_version:string|null;marketing_opt_in:boolean
    }>(
     'SELECT i.application_id,r.decision,i.agreement_version,'+
     'COALESCE((SELECT e.opted_in '+
     'FROM tala_integration_v2.crece_founder_marketing_events e '+
     'WHERE e.application_id=i.application_id '+
     'ORDER BY e.id DESC LIMIT 1),c.marketing_opt_in,false) '+
     'AS marketing_opt_in '+
     'FROM tala_integration_v2.crece_founder_interest i '+
     'LEFT JOIN tala_integration_v2.crece_founder_reviews r '+
     'ON r.application_id=i.application_id '+
     'LEFT JOIN tala_integration_v2.crece_founder_consents c '+
     'ON c.application_id=i.application_id '+
     'WHERE i.m6_store_id=$1::uuid',[storeId]);
    const row=data.rows[0];
    if(!row)return Object.freeze({
     status:'not_requested' as const,
     founderSeatGranted:false as const,
     marketingOptIn:false as const});
    return Object.freeze({status:row.decision??'interested',
     founderSeatGranted:row.decision==='approved',
     agreementVersion:row.agreement_version,
     marketingOptIn:row.marketing_opt_in});
   },true);
  }
 });
}
