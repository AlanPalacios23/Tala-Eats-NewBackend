/** Private loopback-only Crece transport. No public commerce routes.
 * Auth, resource ownership, idempotency and persistence remain in M4/M6/M9/M11.
 * The host must inject the real LAB gateway; no browser-supplied actor IDs.
 */
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {createCreceEnrollmentLab} from '../adapters/crece-enrollment-gateway-lab.js';
import {IntegrationError} from './events.js';

type Gate=ReturnType<typeof createCreceEnrollmentLab>;
type Route={method:keyof Gate;required:readonly string[];optional?:readonly string[]};
const routes:Readonly<Record<string,Route>>=Object.freeze({
 '/v1/integration/crece/founders/submit':{method:'submit',required:['storeId','operationId','termsAccepted','agreementVersion','marketingOptIn']},
 '/v1/integration/crece/founders/status':{method:'readMyStatus',required:['storeId']},
 '/v1/integration/crece/founders/admin/list':{method:'listForAdmin',required:[],optional:['limit','status','cursor']},
 '/v1/integration/crece/founders/admin/review':{method:'review',required:['applicationId','operationId','decision'],optional:['reasonCode']},
 '/v1/integration/crece/marketing/preference':{method:'updateMarketingPreference',required:['storeId','operationId','marketingOptIn']},
 '/v1/integration/crece/assistance/request':{method:'requestAssistance',required:['storeId','operationId','benefitId']},
 '/v1/integration/crece/assistance/list':{method:'listMyAssistance',required:['storeId']},
 '/v1/integration/crece/assistance/timeline':{method:'readMyAssistanceTimeline',required:['storeId','requestId']},
 '/v1/integration/crece/assistance/admin/list':{method:'listAdminAssistance',required:[],optional:['limit','status','cursor']},
 '/v1/integration/crece/assistance/admin/review':{method:'reviewAssistance',required:['requestId','operationId','status'],optional:['note','evidenceSha256']},
 '/v1/integration/crece/assistance/admin/remediate':{method:'remediateAssistance',required:['requestId','operationId','note','evidenceSha256']},
 '/v1/integration/crece/assistance/remediation/respond':{method:'respondToRemediation',required:['storeId','requestId','operationId','decision'],optional:['note']},
 '/v1/integration/crece/assistance/respond':{method:'respondToAssistance',required:['storeId','requestId','operationId','decision'],optional:['note']},
 '/v1/integration/crece/advanced/combo':{method:'previewCombo',required:['storeId','branchId','draftId','revision','quantity']},
 '/v1/integration/crece/advanced/scheduled':{method:'previewScheduledPickup',required:['storeId','branchId','draftId','revision','pickupAt']},
 '/v1/integration/crece/advanced/scheduled/hold':{method:'holdScheduledPickup',required:['storeId','branchId','draftId','revision','pickupAt','holdId']},
 '/v1/integration/crece/advanced/scheduled/hold/read':{method:'readScheduledPickupHold',required:['holdId']},
 '/v1/integration/crece/advanced/scheduled/hold/cancel':{method:'cancelScheduledPickupHold',required:['holdId']},
 '/v1/integration/crece/catalog/price':{method:'setOwnerCatalogPrice',required:['storeId','variantId','expectedVersion','priceCents']},
 '/v1/integration/crece/catalog/stock':{method:'adjustOwnerCatalogStock',required:['storeId','variantId','operationId','delta','reason']},
 '/v1/integration/crece/catalog/branch-schedule':{method:'readOwnerBranchSchedule',required:['storeId','branchId']},
 '/v1/integration/crece/catalog/branch-schedule/set':{method:'setOwnerBranchSchedule',required:['storeId','branchId','expectedVersion','days']},
 '/v1/integration/crece/profile/catalog-preview':{method:'previewOwnerPublicCatalog',required:['storeId'],optional:['afterProductId']},
 '/v1/integration/crece/profile/owner':{method:'readOwnerProfile',required:['storeId']},
 '/v1/integration/crece/profile/owner/update':{method:'updateOwnerProfile',required:['storeId','expectedVersion','name','description']},
 '/v1/integration/crece/profile/catalog/publish':{method:'publishOwnerCatalog',required:['storeId','publicationId','expectedVersion']},
 '/v1/integration/crece/profile/catalog/revoke':{method:'revokeOwnerCatalog',required:['storeId','publicationId']},
 '/v1/integration/crece/profile/catalog/resolve':{method:'resolvePublishedCatalog',required:['publicationId'],optional:['afterProductId']},
 '/v1/integration/crece/catalog/branch-closures':{method:'readOwnerBranchClosures',required:['storeId','branchId']},
 '/v1/integration/crece/catalog/branch-closures/create':{method:'createOwnerBranchClosure',required:['storeId','branchId','operationId','startsAt','endsAt','reason']},
 '/v1/integration/crece/catalog/branch-closures/cancel':{method:'cancelOwnerBranchClosure',required:['storeId','branchId','closureId']},
 '/v1/integration/crece/catalog/branch-active':{method:'setOwnerBranchActive',required:['storeId','branchId','expectedVersion','active']},
 '/v1/integration/crece/catalog/branch-stock':{method:'readOwnerBranchStock',required:['storeId','branchId'],optional:['afterVariantId']},
 '/v1/integration/crece/catalog/branch-stock/adjust':{method:'adjustOwnerBranchStock',required:['storeId','branchId','variantId','operationId','delta','reason']},
 '/v1/integration/crece/catalog/owner':{method:'readOwnerCatalog',required:['storeId'],optional:['afterProductId']},
 '/v1/integration/crece/advanced/branches':{method:'readBranchOverview',required:['storeId'],optional:['limit','afterBranchId']},
 '/v1/integration/crece/reports/branch':{method:'readOwnerBranchReport',required:['storeId','branchId','from','to']},
 '/v1/integration/crece/wallet/branch':{method:'readOwnerBranchWallet',required:['storeId','branchId']},
 '/v1/integration/crece/advanced/quality':{method:'previewQuality',required:['storeId','branchId','draftId','revision']},
 '/v1/integration/crece/advanced/coupons':{method:'readCouponRules',required:['storeId'],optional:['limit','afterRuleId']},
 '/v1/integration/crece/advanced/campaigns':{method:'readCampaigns',required:['storeId'],optional:['limit','afterCampaignId']},
 '/v1/integration/crece/advanced/loyalty':{method:'readMyLoyalty',required:['storeId']},
 '/v1/integration/crece/corporate/submit':{method:'submitCorporate',required:['operationId','storeId','branchId','draftId','revision','people','pickupAt']},
 '/v1/integration/crece/corporate/offer':{method:'offerCorporate',required:['requestId','operationId','unitMinor']},
 '/v1/integration/crece/corporate/respond':{method:'respondCorporate',required:['requestId','operationId','decision']},
 '/v1/integration/crece/corporate/read':{method:'readCorporate',required:['requestId','as']},
 '/v1/integration/crece/merchant/orders/list':{method:'listLinkedMerchantOrders',required:['storeId','branchId'],optional:['limit','cursor']},
 '/v1/integration/crece/merchant/orders/kitchen':{method:'advanceLinkedMerchantKitchenOrder',required:['storeId','branchId','orderId','operationId','expectedVersion','target']},
 '/v1/integration/crece/merchant/orders/detail':{method:'readLinkedMerchantOrder',required:['storeId','branchId','orderId']},
 '/v1/integration/crece/driver/dispatch/list':{method:'listLinkedDriverOffers',required:[]},
 '/v1/integration/crece/driver/dispatch/accept':{method:'acceptLinkedDriverOffer',required:['offerId']},
 '/v1/integration/crece/driver/dispatch/decline':{method:'declineLinkedDriverOffer',required:['offerId']},
 '/v1/integration/crece/customer/delivery/checkout':{method:'createLinkedCoveredDelivery',required:['cart','idempotencyKey','placeId','expectedPlaceVersion']},
 '/v1/integration/crece/customer/delivery/stripe-test/checkout':{method:'createLinkedStripeTestDelivery',required:['cart','idempotencyKey','placeId','expectedPlaceVersion']},
 '/v1/integration/crece/customer/delivery/stripe-test/pin':{method:'issueLinkedStripeTestCustomerPin',required:['orderId']},
 '/v1/integration/crece/customer/delivery/pin':{method:'issueLinkedCustomerDeliveryPin',required:['orderId']},
 '/v1/integration/crece/customer/delivery/cash':{method:'attestLinkedCustomerDeliveryCash',required:['orderId']},
 '/v1/integration/crece/driver/delivery/cash':{method:'attestLinkedDriverDeliveryCash',required:['orderId']},
 '/v1/integration/crece/driver/delivery/complete':{method:'completeLinkedDriverDelivery',required:['orderId','operationId','expectedVersion','pin']},
 '/v1/integration/crece/driver/delivery/detail':{method:'readLinkedDriverDelivery',required:['orderId']},
 '/v1/integration/crece/driver/delivery/advance':{method:'advanceLinkedDriverDelivery',required:['orderId','operationId','expectedVersion','target']},
 '/v1/integration/crece/driver/location':{method:'recordLinkedDriverLocation',required:['latitude','longitude','accuracyMeters','sequence','observedAt']},
 '/v1/integration/crece/driver/logistics':{method:'readLinkedDriverLogistics',required:[]},
 '/v1/integration/crece/driver/assignments':{method:'listLinkedDriverAssignments',required:[]},
 '/v1/integration/crece/driver/presence':{method:'changeLinkedDriverPresence',required:['online','operationId','expectedVersion']},
 '/v1/integration/crece/driver/heartbeat':{method:'heartbeatLinkedDriver',required:[]},
 '/v1/integration/crece/drafts/save':{method:'saveFutureDraft',required:['storeId','operationId','featureId','expectedRevision','proposal']},
 '/v1/integration/crece/drafts/list':{method:'listMyFutureDrafts',required:['storeId']}
});
const MAX_BODY=16*1024;
const LOOPBACK=new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
function send(res:ServerResponse,status:number,data:unknown){
 if(res.destroyed||res.headersSent)return;
 const bytes=Buffer.from(JSON.stringify(data));
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8',
  'Content-Length':String(bytes.length),'Cache-Control':'private, no-store',
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'"});
 res.end(bytes);
}
async function body(req:IncomingMessage):Promise<Record<string,unknown>>{
 const chunks:Buffer[]=[];let size=0;
 for await(const chunk of req){
  const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
  size+=bytes.length;
  if(size>MAX_BODY)throw new IntegrationError('M11_CRECE_HTTP_BODY_TOO_LARGE');
  chunks.push(bytes);
 }
 let value:unknown;
 try{value=JSON.parse(Buffer.concat(chunks).toString('utf8'));}
 catch{throw new IntegrationError('M11_CRECE_HTTP_BODY_INVALID');}
 if(!value||typeof value!=='object'||Array.isArray(value))
  throw new IntegrationError('M11_CRECE_HTTP_BODY_INVALID');
 return value as Record<string,unknown>;
}
function errorStatus(code:string){
 if(['M11_PLACE_VERSION_CONFLICT','M11_DELIVERY_CITY_MISMATCH','M11_DELIVERY_OUTSIDE_COVERAGE'].includes(code))return 409;
 if(code==='M11_PLACE_NOT_FOUND')return 404;
 if(code==='M11_DRIVER_PIN_ATTEMPTS_EXCEEDED'||code==='M11_CUSTOMER_PIN_GENERATION_RATE_LIMITED')return 429;
 if(['M11_DRIVER_CASH_DUAL_ACK_REQUIRED','M11_DRIVER_HANDOFF_NOT_READY','M11_DRIVER_PIN_MISSING_OR_EXPIRED','M11_CUSTOMER_HANDOFF_NOT_READY','M11_CUSTOMER_CASH_HANDOFF_NOT_READY','M11_DRIVER_CASH_HANDOFF_NOT_READY'].includes(code))return 409;
 if(['M11_DRIVER_TRANSITION_FORBIDDEN','M11_DRIVER_LOCATION_REQUIRES_ACTIVE_DELIVERY','M11_DRIVER_LOCATION_SEQUENCE_STALE','M11_DRIVER_LOCATION_IMPLAUSIBLE'].includes(code))return 409;
 if(code==='M11_DRIVER_LOCATION_RATE_LIMITED')return 429;
 if(['M11_DISPATCH_OFFER_EXPIRED','M11_DISPATCH_OFFER_ALREADY_CLOSED','M11_DISPATCH_OFFER_SESSION_CHANGED','M11_DISPATCH_OFFER_NO_LONGER_ASSIGNED','M11_DISPATCH_DRIVER_NOT_AVAILABLE','M11_DISPATCH_DRIVER_HEARTBEAT_STALE','M11_DISPATCH_DRIVER_CAPACITY_EXCEEDED','M11_DISPATCH_ORDER_NOT_DISPATCHABLE','M11_DRIVER_ACTIVE_DELIVERY_MUST_FINISH'].includes(code))return 409;
 if(['M11_DRIVER_LINK_REVOKED','M11_DRIVER_LINK_NOT_FOUND','M11_DRIVER_SESSION_REQUIRED','M11_DRIVER_NOT_APPROVED','M11_DRIVER_DRIVER_NOT_AVAILABLE'].includes(code))return 403;
 if(code==='M11_MERCHANT_ORDER_NOT_FOUND_OR_FORBIDDEN')return 404;
 if(['M11_MERCHANT_TRANSITION_FORBIDDEN','M11_MERCHANT_PAYMENT_NOT_VERIFIED','M11_MERCHANT_PAYMENT_NOT_ALLOWED'].includes(code))return 409;
 if(['M11_MERCHANT_SESSION_REQUIRED','M11_MERCHANT_OWNER_REQUIRED','M11_MERCHANT_MEMBERSHIP_REQUIRED','M11_MERCHANT_BRANCH_NOT_LINKED','M11_IDENTITY_LINK_REVOKED','M11_IDENTITY_LINK_NOT_FOUND'].includes(code))return 403;
 if(code==='M11_CRECE_SESSION_OR_ROLE_DENIED'||code==='M11_CRECE_CORPORATE_ACCESS_DENIED')return 403;
 if(code==='M11_CRECE_OWNER_REQUIRED'||code==='M11_CRECE_M9_DENIED'||code==='M11_CRECE_BRANCH_ACCESS_DENIED')return 403;
 if(code==='M11_CRECE_PUBLICATION_NOT_APPROVED'||code==='M11_CRECE_SCHEDULED_NOT_APPROVED')return 403;
 if(code==='M11_CRECE_SCHEDULED_CAPACITY_FULL'||code==='M11_CRECE_SCHEDULE_BRANCH_UNAVAILABLE')return 409;
 if(code==='M11_CRECE_PUBLICATION_NOT_READY')return 409;
 if(code.endsWith('_NOT_FOUND'))return 404;
 if(code==='M11_CRECE_HTTP_BODY_TOO_LARGE')return 413;
 if(code.includes('CONFLICT')||code.includes('ALREADY_')||
  code==='M11_CRECE_CAPACITY_FULL'||code==='M11_CRECE_APPLICANT_NO_LONGER_ELIGIBLE'||
  code==='M11_CRECE_DRAFT_OWNER_CHANGED'||code==='M11_CRECE_BENEFIT_TRANSITION_INVALID')return 409;
 if(code.includes('_INVALID')||code.endsWith('_REQUIRED'))return 400;
 return 503;
}
export async function handleCreceLab(req:IncomingMessage,res:ServerResponse,gate:Gate){
 if(process.env.NODE_ENV==='production'||
  process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
  process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true'||
  !LOOPBACK.has(req.socket.localAddress??'')||
  !LOOPBACK.has(req.socket.remoteAddress??'')){
  send(res,503,{error:'M11_CRECE_COMMERCIAL_DISABLED'});return;
 }
 // Block browser origins and proxy headers; this is not a public gateway.
 if(req.headers.origin||req.headers.forwarded||req.headers['x-forwarded-for']||
    req.headers['x-forwarded-host']||req.headers['x-forwarded-proto']){
  send(res,403,{error:'M11_CRECE_HTTP_LOCAL_ONLY'});return;
 }
 const path=req.url??'';
 const route=Object.hasOwn(routes,path)?routes[path]:undefined;
 if(!route){send(res,404,{error:'M11_CRECE_HTTP_ROUTE_NOT_FOUND'});return;}
 if(req.method!=='POST'){send(res,405,{error:'M11_CRECE_HTTP_METHOD_INVALID'});return;}
 const token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization??'')?.[1];
 if(!token){send(res,401,{error:'M11_CRECE_HTTP_BEARER_REQUIRED'});return;}
 if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type']??'')){
  send(res,415,{error:'M11_CRECE_HTTP_CONTENT_TYPE_INVALID'});return;
 }
 // No chunked/encoded bodies: bounded local JSON requests only.
 const length=req.headers['content-length'];
 if(req.headers['transfer-encoding']||req.headers['content-encoding']||
   typeof length!=='string'||!/^\d+$/.test(length)){
  send(res,411,{error:'M11_CRECE_HTTP_LENGTH_REQUIRED'});return;
 }
 if(Number(length)>MAX_BODY){send(res,413,{error:'M11_CRECE_HTTP_BODY_TOO_LARGE'});return;}
 try{
  const data=await body(req);
  const allowed=[...route.required,...(route.optional??[])];
  if(Object.keys(data).some(key=>!allowed.includes(key))||
     route.required.some(key=>!Object.hasOwn(data,key)))
   throw new IntegrationError('M11_CRECE_HTTP_BODY_INVALID');
  // The transport only dispatches fixed operations and strict top-level keys.
  // The real gateway validates every domain value and authenticates the token.
  const result=await gate[route.method]({...data,sessionToken:token} as never);
  send(res,200,{runtime:'isolated-lab',commercialReady:false,result});
 }catch(error){
  const code=error instanceof IntegrationError?error.code:'M11_CRECE_HTTP_UNAVAILABLE';
  send(res,errorStatus(code),{error:code,commercialReady:false});
 }
}
