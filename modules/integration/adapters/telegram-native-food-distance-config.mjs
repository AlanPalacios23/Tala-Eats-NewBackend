// Explicit LAB-only distance configuration. Optional private OSRM route, never public routing or commercial defaults.
// The production LAB host uses the pinned M7 implementation through tsx.
// Strip-only conversation tests inject a synthetic distance port instead.
export function nativeFoodDistanceConfig(env,measure=async(origin,destination)=>(await import('../../locations/src/domain.ts')).distanceMeters(origin,destination),routeFactory=async port=>(await import('./local-osrm-route-lab.ts')).createLocalOsrmRouteLab({port})){
 const keys=['TALA_TELEGRAM_NATIVE_FOOD_DISTANCE_APPROVAL','TELEGRAM_NATIVE_FOOD_TARIFF_VERSION','TELEGRAM_NATIVE_FOOD_TARIFF_BASE_MINOR','TELEGRAM_NATIVE_FOOD_TARIFF_PER_KM_MINOR','TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS','TALA_NATIVE_FOOD_ROAD_TARIFF_APPROVAL','TELEGRAM_NATIVE_FOOD_ROAD_OSRM_PORT'];
 if(!keys.some(k=>env[k]!==undefined&&env[k]!==''))return undefined;
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_DELIVERY_PREVIEW_ONLY'||env.TALA_TELEGRAM_NATIVE_FOOD_DISTANCE_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_DISTANCE_ONLY'||env.TALA_DISTANCE_TARIFF_APPROVAL!=='I_APPROVE_SYNTHETIC_DISTANCE_TARIFF_ONLY')throw Error('TELEGRAM_NATIVE_DISTANCE_DISABLED');
 const version=env.TELEGRAM_NATIVE_FOOD_TARIFF_VERSION;
 if(typeof version!=='string'||!/^distance-lab-[a-zA-Z0-9_.-]{1,27}$/.test(version))throw Error('TELEGRAM_NATIVE_DISTANCE_CONFIG');
 const integer=(value,min,max)=>{if(typeof value!=='string'||!/^(0|[1-9][0-9]{0,5})$/.test(value)||Number(value)<min||Number(value)>max)throw Error('TELEGRAM_NATIVE_DISTANCE_CONFIG');return Number(value);};
 const tariff=Object.freeze({version,baseMinor:integer(env.TELEGRAM_NATIVE_FOOD_TARIFF_BASE_MINOR,1,100000),perKmMinor:integer(env.TELEGRAM_NATIVE_FOOD_TARIFF_PER_KM_MINOR,0,100000),maxMeters:integer(env.TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS,1,50000)});
 const road=version.startsWith('distance-lab-road-');
 const roadConfigured=Boolean(env.TALA_NATIVE_FOOD_ROAD_TARIFF_APPROVAL||env.TELEGRAM_NATIVE_FOOD_ROAD_OSRM_PORT);
 if(road!==roadConfigured||(road&&(env.TALA_NATIVE_FOOD_ROAD_TARIFF_APPROVAL!=='I_APPROVE_ISOLATED_LOCAL_ROAD_TARIFF_ONLY'||env.TALA_OSRM_ROUTE_APPROVAL!=='I_APPROVE_LOCAL_LAB_ROUTE_PREVIEW_ONLY'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')))throw Error('TELEGRAM_NATIVE_ROAD_TARIFF_DISABLED');
 const port=road?integer(env.TELEGRAM_NATIVE_FOOD_ROAD_OSRM_PORT,1024,65535):null;
 return {tariff,async syntheticRoute({origin,destination}){
  let measured;
  if(road){
   // Preserve the existing synthetic LAB money contract. The reserved
   // version prefix identifies local-road distance, not commercial approval.
   // No geodesic fallback if the private route cannot be verified.
   if(env.TALA_NATIVE_FOOD_ROAD_TARIFF_APPROVAL!=='I_APPROVE_ISOLATED_LOCAL_ROAD_TARIFF_ONLY'||env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false')throw Error('TELEGRAM_NATIVE_ROAD_TARIFF_DISABLED');
   const route=await (await routeFactory(port))({origin,destination});
   if(route?.source!=='osrm_local_lab'||route.commercialReady!==false||route.trafficVerified!==false||!Number.isSafeInteger(route.distanceMeters)||route.distanceMeters<1)throw Error('TELEGRAM_NATIVE_ROAD_TARIFF_UNAVAILABLE');
   measured=route.distanceMeters;
  }else measured=await measure(origin,destination);
  if(typeof measured!=='number'||!Number.isFinite(measured)||measured<0)throw Error('TELEGRAM_NATIVE_DISTANCE_INVALID');
  const meters=Math.max(1,Math.ceil(measured));
  return meters<=tariff.maxMeters?{distanceMeters:meters,source:'synthetic_lab'}:null;
 }};
}
