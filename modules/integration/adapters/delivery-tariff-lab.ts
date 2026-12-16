/** Single server-side synthetic distance pricing contract. A caller cannot
 * submit money or route evidence through the Telegram/gateway request body.
 * The host injects the existing coverage-aware route fixture and tariff.
 */
import {deliveryFeeLab,type DeliveryPoint} from '../../../src/modules/whatsapp/delivery-quote.ts';
import {createDeliveryRouteLab} from './whatsapp-delivery-lab.js';
import {quoteOrder,type QuoteInput} from '../../../src/modules/orders/pricing.ts';
import {IntegrationError} from '../src/events.js';
type RouteConfig=Parameters<typeof createDeliveryRouteLab>[0];
export type DistanceTariffOptions=Pick<RouteConfig,'tariff'|'syntheticRoute'>;
export type DistanceTariffConfig={deliveryTariff?:DistanceTariffOptions};
export type DeliveryPricingEvidence={source:'synthetic_lab';tariffVersion:string;distanceMeters:number;deliveryFeeMinor:string;driverBaseMinor:string;tipMinor?:string};
function gate(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_DISTANCE_TARIFF_APPROVAL!=='I_APPROVE_SYNTHETIC_DISTANCE_TARIFF_ONLY')throw new IntegrationError('M11_DISTANCE_TARIFF_DISABLED');
}
export async function resolveDistanceTariff(config:Pick<RouteConfig,'restaurantsPool'|'locationsPool'>&DistanceTariffConfig,input:{storeId:string;branchId:string;destination:DeliveryPoint}):Promise<DeliveryPricingEvidence|undefined>{
 if(!config.deliveryTariff)return undefined;
 gate();
 const port=createDeliveryRouteLab({...config,...config.deliveryTariff});
 const route=await port.route(input);
 if(!route)throw new IntegrationError('M11_DISTANCE_ROUTE_UNAVAILABLE');
 const fee=deliveryFeeLab(route,port.tariff);
 // Reuse the existing LAB estimator: full delivery fee goes to the driver.
 // This is not an approved commercial tariff or a bank payout.
 if(fee<1n||fee>100000n)throw new IntegrationError('M11_DISTANCE_TARIFF_INVALID');
 return Object.freeze({source:'synthetic_lab',tariffVersion:port.tariff.version,distanceMeters:route.distanceMeters,deliveryFeeMinor:String(fee),driverBaseMinor:String(fee)});
}
export function normalizeNativeDeliveryTip(raw:unknown):string{
 if(raw===undefined||raw==='0')return '0';
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||process.env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||process.env.TALA_NATIVE_FOOD_DELIVERY_TIP_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_TIP_ONLY')throw new IntegrationError('M11_NATIVE_DELIVERY_TIP_DISABLED');
 if(typeof raw!=='string'||!/^[1-9][0-9]{0,4}$/.test(raw)||BigInt(raw)>50000n)throw new IntegrationError('M11_NATIVE_DELIVERY_TIP_INVALID');
 return raw;
}
export function normalizeDeliveryPricing(raw:DeliveryPricingEvidence|undefined,fulfillment:'pickup'|'delivery'){
 if(raw===undefined)return undefined;
 gate();
 if(fulfillment!=='delivery'||raw.source!=='synthetic_lab'||!/^[a-zA-Z0-9_.-]{1,40}$/.test(raw.tariffVersion)||!Number.isSafeInteger(raw.distanceMeters)||raw.distanceMeters<1||raw.distanceMeters>50000||typeof raw.deliveryFeeMinor!=='string'||!/^[1-9][0-9]{0,5}$/.test(raw.deliveryFeeMinor)||BigInt(raw.deliveryFeeMinor)>100000n||raw.driverBaseMinor!==raw.deliveryFeeMinor)throw new IntegrationError('M11_DISTANCE_TARIFF_INVALID');
 const tip=normalizeNativeDeliveryTip(raw.tipMinor);
 return Object.freeze({source:'synthetic_lab' as const,tariffVersion:raw.tariffVersion,distanceMeters:raw.distanceMeters,deliveryFeeMinor:raw.deliveryFeeMinor,driverBaseMinor:raw.driverBaseMinor,...(tip!=='0'?{tipMinor:tip}:{})});
}
export function quoteWithDeliveryPricing(lines:QuoteInput['lines'],fulfillment:'pickup'|'delivery',evidence?:DeliveryPricingEvidence){
 const p=normalizeDeliveryPricing(evidence,fulfillment);
 return quoteOrder({lines,fulfillment,deliveryFeeMinor:p?BigInt(p.deliveryFeeMinor):fulfillment==='delivery'?3900n:0n,driverBaseMinor:p?BigInt(p.driverBaseMinor):fulfillment==='delivery'?3200n:0n,tipMinor:BigInt(p?.tipMinor??'0')});
}
