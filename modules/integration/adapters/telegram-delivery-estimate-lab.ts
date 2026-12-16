/** Customer delivery preview, synthetic LAB only. M7 owns encrypted delivery
 * destinations; M4's address book is not silently geocoded or copied.
 * Uses existing M6/M1 quote and M7 coverage contracts; no checkout mutation.
 */
import type {Pool} from 'pg';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {requireTelegramCustomerConsentLab,readTelegramExistingAccountLab} from './telegram-account-onboarding-lab.js';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {createPlace,listPlaces,deletePlace,type PlaceData} from '../../locations/src/places.js';
import type {PrivateLocationCipher} from '../../locations/src/crypto.js';
import {createDeliveryRouteLab} from './whatsapp-delivery-lab.js';
import {deliveryFeeLab} from '../../../src/modules/whatsapp/delivery-quote.ts';
import {quoteOrder} from '../../../src/modules/orders/pricing.ts';
import {resolveDistanceTariff,quoteWithDeliveryPricing,type DistanceTariffConfig} from './delivery-tariff-lab.js';
import {resolveCoveredDeliveryAddress} from './inventory-checkout-lab.js';
import {previewLinkedM6M1Checkout,previewLinkedM6M1Pickup,normalizedCart,type LinkedPickupCart} from './catalog-checkout-lab.js';
import {validUuid} from '../src/events.js';
export type TelegramCanonicalDeliveryConfig=DistanceTariffConfig&Parameters<typeof readTelegramExistingAccountLab>[0]&{locationsPool:Pool;restaurantsPool:Pool;cipher:PrivateLocationCipher;ordersPool:Pool;reviewKey:Buffer};
type Config=TelegramCanonicalDeliveryConfig&Parameters<typeof createDeliveryRouteLab>[0];
type Proof={initData:string;sessionToken:string};
type QuoteInput=Proof&{placeId:string;cart:LinkedPickupCart;tipMinor:string};
async function actor(c:TelegramCanonicalDeliveryConfig,p:Proof){
 if(process.env.TALA_TELEGRAM_DELIVERY_APPROVAL!=='I_APPROVE_SYNTHETIC_DELIVERY_QUOTE_ONLY'||!Buffer.isBuffer(c.reviewKey)||c.reviewKey.length!==32)throw Error('TELEGRAM_DELIVERY_DISABLED');
 await requireTelegramCustomerConsentLab(c,p.initData);
 await readTelegramExistingAccountLab(c,p);
 for(const [pool,name] of [[c.locationsPool,'tala_locations_v2_test'],[c.restaurantsPool,'tala_restaurants_v2_test']] as const){
  const d=await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
  if(d.rows[0]?.name!==name||d.rows[0]?.local!==true)throw Error('TELEGRAM_DELIVERY_DB_ONLY');
 }
 const a=await requireLabAccountRole(c.usersPool,{sessionToken:p.sessionToken,secret:c.usersPasswordPepper,allowedRoles:['customer']});
 return {actorId:a.userId};
}
export async function saveTelegramDeliveryPlaceLab(c:Config,p:Proof&{operationId:string;data:PlaceData;isDefault?:boolean}){
 const a=await actor(c,p);
 if(p.data.city!=='tala'||!p.data.label.startsWith('DEMO ')||!p.data.addressLine.startsWith('Destino ficticio ')||p.data.reference!==''||p.data.postalCode!==null)throw Error('TELEGRAM_SYNTHETIC_PLACE_REQUIRED');
 return createPlace(c.locationsPool,c.cipher,a,{operationId:p.operationId,data:p.data,...(p.isDefault===undefined?{}:{isDefault:p.isDefault})});
}
export async function listTelegramDeliveryPlacesLab(c:TelegramCanonicalDeliveryConfig,p:Proof){
 const a=await actor(c,p);
 const places=await listPlaces(c.locationsPool,c.cipher,a);
 return places.map(x=>({id:x.id,label:x.data.label,isDefault:x.isDefault,version:x.version}));
}
export async function deleteTelegramDeliveryPlaceLab(c:Config,p:Proof&{placeId:string;expectedVersion:number}){
 const a=await actor(c,p);return deletePlace(c.locationsPool,a,{placeId:p.placeId,expectedVersion:p.expectedVersion});
}
async function calculate(c:Config,p:QuoteInput){
 const a=await actor(c,p),cart=normalizedCart(p.cart);
 if(cart.lines.length>8||cart.lines.some(x=>x.quantity>10))throw Error('TELEGRAM_DELIVERY_CART_LIMIT');
 if(typeof p.tipMinor!=='string'||!/^(?:0|[1-9]\d{0,5})$/.test(p.tipMinor)||BigInt(p.tipMinor)>200000n)throw Error('TELEGRAM_TIP_INVALID');
 const place=(await listPlaces(c.locationsPool,c.cipher,a)).find(x=>x.id===validUuid(p.placeId));
 if(!place||place.data.city!=='tala'||!place.data.addressLine.startsWith('Destino ficticio '))throw Error('TELEGRAM_PLACE_NOT_AVAILABLE');
 const pickup=await previewLinkedM6M1Pickup(c,cart);
 const port=createDeliveryRouteLab(c);
 const route=await port.route({storeId:cart.storeId,branchId:cart.branchId,destination:place.data.point});
 if(!route)throw Error('TELEGRAM_DELIVERY_OUTSIDE_COVERAGE');
 const fee=deliveryFeeLab(route,port.tariff);
 const q=quoteOrder({lines:pickup.lines.map(x=>({unitMinor:BigInt(x.unitMinor),quantity:x.quantity})),fulfillment:'delivery',deliveryFeeMinor:fee,driverBaseMinor:fee,tipMinor:BigInt(p.tipMinor)});
 if(String(q.itemsMinor)!==pickup.quote.itemsMinor||String(q.serviceFeeMinor)!==pickup.quote.serviceFeeMinor)throw Error('TELEGRAM_DELIVERY_QUOTE_DIVERGENCE');
 const totals=Object.freeze({policyVersion:q.policyVersion,itemsMinor:String(q.itemsMinor),merchantCommissionMinor:String(q.merchantCommissionMinor),merchantPayableMinor:String(q.merchantPayableMinor),serviceFeeMinor:String(q.serviceFeeMinor),deliveryFeeMinor:String(q.deliveryFeeMinor),driverPayableMinor:String(q.driverPayableMinor),tipMinor:String(q.tipMinor),totalMinor:String(q.totalMinor),platformGrossMinor:String(q.platformGrossMinor)});
 const result={placeId:place.id,placeVersion:place.version,cart,tariffVersion:port.tariff.version,distanceMeters:route.distanceMeters,totals,source:'synthetic_lab' as const,testOnly:true as const,commercialReady:false as const,paymentAuthorized:false as const,stockReserved:false as const};
 // Bind exact current customer, place, cart and monetary snapshot to the review.
 const fingerprint=createHmac('sha256',c.reviewKey).update(JSON.stringify([a.actorId,result])).digest('hex');
 return {result,fingerprint};
}
export async function previewTelegramDeliveryLab(c:Config,p:QuoteInput){
 const {result,fingerprint}=await calculate(c,p),expires=Date.now()+300000;
 const signature=createHmac('sha256',c.reviewKey).update(fingerprint+':'+expires).digest('hex');
 return {...result,review:{fingerprint,expires,signature}};
}
export async function confirmTelegramDeliveryEstimateLab(c:Config,p:QuoteInput&{review:{fingerprint:string;expires:number;signature:string}}){
 const r=p.review;
 if(!r||!/^[a-f0-9]{64}$/.test(r.fingerprint)||!/^[a-f0-9]{64}$/.test(r.signature)||!Number.isSafeInteger(r.expires)||r.expires<=Date.now()||r.expires>Date.now()+300000)throw Error('TELEGRAM_DELIVERY_REVIEW_INVALID');
 const sig=createHmac('sha256',c.reviewKey).update(r.fingerprint+':'+r.expires).digest();
 if(!timingSafeEqual(sig,Buffer.from(r.signature,'hex')))throw Error('TELEGRAM_DELIVERY_REVIEW_INVALID');
 const {result,fingerprint}=await calculate(c,p);
 if(fingerprint!==r.fingerprint||r.expires<=Date.now())throw Error('TELEGRAM_DELIVERY_REVIEW_CHANGED');
 return {...result,estimateConfirmed:true as const,orderCreated:false as const};
}

/** Executable only through the isolated synthetic payment adapter. Unlike
 * the route estimate, this quote uses the actual M1 LAB checkout tariff.
 * No promise of production distance pricing or nonzero tips. */
type CanonicalInput=Proof&{placeId:string;cart:LinkedPickupCart};
export async function previewTelegramCanonicalDeliveryLab(c:TelegramCanonicalDeliveryConfig,p:CanonicalInput){
 if(process.env.TALA_TELEGRAM_DELIVERY_PURCHASE_APPROVAL!=='I_APPROVE_SYNTHETIC_CANONICAL_DELIVERY_ONLY')throw Error('TELEGRAM_DELIVERY_PURCHASE_DISABLED');
 const a=await actor(c,p),cart=normalizedCart(p.cart);
 if(cart.lines.length>8||cart.lines.some(x=>x.quantity>10))throw Error('TELEGRAM_DELIVERY_CART_LIMIT');
 const place=(await listPlaces(c.locationsPool,c.cipher,a)).find(x=>x.id===validUuid(p.placeId));
 if(!place||place.data.city!=='tala'||!place.data.addressLine.startsWith('Destino ficticio '))throw Error('TELEGRAM_PLACE_NOT_AVAILABLE');
 const location=await resolveCoveredDeliveryAddress({...c,locationCipher:c.cipher},{sessionToken:p.sessionToken,cart,placeId:place.id,expectedPlaceVersion:place.version});
 const quote=await previewLinkedM6M1Checkout(c,cart,{fulfillment:'delivery',deliveryAddress:location.deliveryAddress});
 const pricing=await resolveDistanceTariff(c,{storeId:cart.storeId,branchId:cart.branchId,destination:location.destination});
 const totals=quoteWithDeliveryPricing(quote.lines.map(x=>({unitMinor:BigInt(x.unitMinor),quantity:x.quantity})),'delivery',pricing);
 const result={placeId:place.id,placeVersion:place.version,totals:{itemsMinor:String(totals.itemsMinor),serviceFeeMinor:String(totals.serviceFeeMinor),deliveryFeeMinor:String(totals.deliveryFeeMinor),tipMinor:String(totals.tipMinor),totalMinor:String(totals.totalMinor)},source:pricing?'canonical_distance_lab_tariff' as const:'canonical_fixed_lab_tariff' as const,...(pricing?{tariffVersion:pricing.tariffVersion,distanceMeters:pricing.distanceMeters}:{}),testOnly:true as const,commercialReady:false as const,paymentAuthorized:false as const};
 const fingerprint=createHmac('sha256',c.reviewKey).update(JSON.stringify(['canonical-delivery-v1',a.actorId,cart,result])).digest('hex');
 const expires=Date.now()+300000,signature=createHmac('sha256',c.reviewKey).update(fingerprint+':'+expires).digest('hex');
 return {...result,review:{fingerprint,expires,signature}};
}
export async function confirmTelegramCanonicalDeliveryLab(c:TelegramCanonicalDeliveryConfig,p:CanonicalInput&{review:{fingerprint:string;expires:number;signature:string}}){
 const r=p.review;
 if(!r||!/^[a-f0-9]{64}$/.test(r.fingerprint)||!/^[a-f0-9]{64}$/.test(r.signature)||!Number.isSafeInteger(r.expires)||r.expires<=Date.now()||r.expires>Date.now()+300000)throw Error('TELEGRAM_DELIVERY_REVIEW_INVALID');
 const sig=createHmac('sha256',c.reviewKey).update(r.fingerprint+':'+r.expires).digest();
 if(!timingSafeEqual(sig,Buffer.from(r.signature,'hex')))throw Error('TELEGRAM_DELIVERY_REVIEW_INVALID');
 const q=await previewTelegramCanonicalDeliveryLab(c,p);
 if(q.review.fingerprint!==r.fingerprint||r.expires<=Date.now())throw Error('TELEGRAM_DELIVERY_REVIEW_CHANGED');
 return {...q,review:r,estimateConfirmed:true as const};
}
