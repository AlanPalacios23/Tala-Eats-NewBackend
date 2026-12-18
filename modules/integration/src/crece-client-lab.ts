/** Trusted Node-side client for the private Crece LAB transport.
 * Not a browser or commercial API client; never accepts a remote origin.
 * Result types are inherited from the real M4/M6/M9/M11 gateway.
 */
import type {createCreceEnrollmentLab} from '../adapters/crece-enrollment-gateway-lab.js';
import {IntegrationError} from './events.js';

type Gate=ReturnType<typeof createCreceEnrollmentLab>;
type Method=keyof Gate;
type Input<K extends Method>=Omit<Parameters<Gate[K]>[0],'sessionToken'>;
type Result<K extends Method>=Awaited<ReturnType<Gate[K]>>;
const PATHS={
 submit:'founders/submit',readMyStatus:'founders/status',
 listForAdmin:'founders/admin/list',review:'founders/admin/review',
 updateMarketingPreference:'marketing/preference',
 requestAssistance:'assistance/request',listMyAssistance:'assistance/list',
 readMyAssistanceTimeline:'assistance/timeline',
 listAdminAssistance:'assistance/admin/list',reviewAssistance:'assistance/admin/review',
 remediateAssistance:'assistance/admin/remediate',respondToRemediation:'assistance/remediation/respond',
 respondToAssistance:'assistance/respond',previewCombo:'advanced/combo',
 holdScheduledPickup:'advanced/scheduled/hold',readScheduledPickupHold:'advanced/scheduled/hold/read',cancelScheduledPickupHold:'advanced/scheduled/hold/cancel',
 previewScheduledPickup:'advanced/scheduled',readBranchOverview:'advanced/branches',readOwnerCatalog:'catalog/owner',setOwnerCatalogPrice:'catalog/price',adjustOwnerCatalogStock:'catalog/stock',readOwnerBranchStock:'catalog/branch-stock',readOwnerBranchSchedule:'catalog/branch-schedule',setOwnerBranchSchedule:'catalog/branch-schedule/set',setOwnerBranchActive:'catalog/branch-active',readOwnerBranchClosures:'catalog/branch-closures',readOwnerProfile:'profile/owner',previewOwnerPublicCatalog:'profile/catalog-preview',updateOwnerProfile:'profile/owner/update',createOwnerBranchClosure:'catalog/branch-closures/create',cancelOwnerBranchClosure:'catalog/branch-closures/cancel',adjustOwnerBranchStock:'catalog/branch-stock/adjust',readOwnerBranchReport:'reports/branch',readOwnerBranchWallet:'wallet/branch',previewQuality:'advanced/quality',
 publishOwnerCatalog:'profile/catalog/publish',revokeOwnerCatalog:'profile/catalog/revoke',resolvePublishedCatalog:'profile/catalog/resolve',
 readCouponRules:'advanced/coupons',readCampaigns:'advanced/campaigns',readMyLoyalty:'advanced/loyalty',
 submitCorporate:'corporate/submit',offerCorporate:'corporate/offer',respondCorporate:'corporate/respond',readCorporate:'corporate/read',
 advanceLinkedMerchantKitchenOrder:'merchant/orders/kitchen',
 listLinkedMerchantOrders:'merchant/orders/list',readLinkedMerchantOrder:'merchant/orders/detail',
 listLinkedDriverOffers:'driver/dispatch/list',acceptLinkedDriverOffer:'driver/dispatch/accept',declineLinkedDriverOffer:'driver/dispatch/decline',
 createLinkedStripeTestDelivery:'customer/delivery/stripe-test/checkout',issueLinkedStripeTestCustomerPin:'customer/delivery/stripe-test/pin',
 createLinkedCoveredDelivery:'customer/delivery/checkout',issueLinkedCustomerDeliveryPin:'customer/delivery/pin',attestLinkedCustomerDeliveryCash:'customer/delivery/cash',
 attestLinkedDriverDeliveryCash:'driver/delivery/cash',completeLinkedDriverDelivery:'driver/delivery/complete',
 readLinkedDriverDelivery:'driver/delivery/detail',advanceLinkedDriverDelivery:'driver/delivery/advance',recordLinkedDriverLocation:'driver/location',
 readLinkedDriverLogistics:'driver/logistics',listLinkedDriverAssignments:'driver/assignments',changeLinkedDriverPresence:'driver/presence',heartbeatLinkedDriver:'driver/heartbeat',
 saveFutureDraft:'drafts/save',listMyFutureDrafts:'drafts/list'
} as const satisfies Record<Method,string>;
const MAX_BODY=16*1024;
function localOrigin(raw:string){
 let u:URL;
 try{u=new URL(raw);}catch{throw new IntegrationError('M11_CRECE_CLIENT_ORIGIN_INVALID');}
 if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port||
    u.username||u.password||u.pathname!=='/'||u.search||u.hash||
    raw!==u.origin)
  throw new IntegrationError('M11_CRECE_CLIENT_ORIGIN_INVALID');
 return u.origin;
}
export function createCreceLabClient(rawOrigin:string){
 const origin=localOrigin(rawOrigin);
 return Object.freeze({
  async call<K extends Method>(method:K,sessionToken:string,input:Input<K>):Promise<Result<K>>{
   if(process.env.NODE_ENV==='production'||
      process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
      process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')
    throw new IntegrationError('M11_CRECE_COMMERCIAL_DISABLED');
   if(!Object.hasOwn(PATHS,method)||!/^[A-Za-z0-9_-]{43}$/.test(sessionToken))
    throw new IntegrationError('M11_CRECE_CLIENT_REQUEST_INVALID');
   const payload=JSON.stringify(input);
   if(typeof payload!=='string'||Buffer.byteLength(payload)>MAX_BODY)
    throw new IntegrationError('M11_CRECE_HTTP_BODY_TOO_LARGE');
   let response:Response;
   try{
    response=await fetch(origin+'/v1/integration/crece/'+PATHS[method],{
     method:'POST',redirect:'error',cache:'no-store',
     headers:{'content-type':'application/json',authorization:'Bearer '+sessionToken},
     body:payload,signal:AbortSignal.timeout(15000)
    });
   }catch{throw new IntegrationError('M11_CRECE_CLIENT_UNAVAILABLE');}
   // Reject anything except the versioned private response envelope.
   let value:unknown;
   try{value=await response.json();}catch{throw new IntegrationError('M11_CRECE_CLIENT_RESPONSE_INVALID');}
   if(!value||typeof value!=='object'||Array.isArray(value))
    throw new IntegrationError('M11_CRECE_CLIENT_RESPONSE_INVALID');
   const data=value as Record<string,unknown>;
   if(!response.ok){
    if(typeof data.error==='string'&&/^M11_[A-Z0-9_]{1,100}$/.test(data.error))
     throw new IntegrationError(data.error);
    throw new IntegrationError('M11_CRECE_CLIENT_UNAVAILABLE');
   }
   if(data.runtime!=='isolated-lab'||data.commercialReady!==false||
      !Object.hasOwn(data,'result'))
    throw new IntegrationError('M11_CRECE_CLIENT_RESPONSE_INVALID');
   // Domain payload is produced by the trusted local gateway; the envelope
   // check is not a substitute for validating an untrusted commercial server.
   return data.result as Result<K>;
  }
 });
}
