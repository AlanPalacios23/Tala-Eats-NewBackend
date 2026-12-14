// Explicit, synthetic-only distance configuration. No commercial defaults, no network routing.
// The production LAB host uses the pinned M7 implementation through tsx.
// Strip-only conversation tests inject a synthetic distance port instead.
export function nativeFoodDistanceConfig(env,measure=async(origin,destination)=>(await import('../../locations/src/domain.ts')).distanceMeters(origin,destination)){
 const keys=['TALA_TELEGRAM_NATIVE_FOOD_DISTANCE_APPROVAL','TELEGRAM_NATIVE_FOOD_TARIFF_VERSION','TELEGRAM_NATIVE_FOOD_TARIFF_BASE_MINOR','TELEGRAM_NATIVE_FOOD_TARIFF_PER_KM_MINOR','TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS'];
 if(!keys.some(k=>env[k]!==undefined&&env[k]!==''))return undefined;
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_DELIVERY_PREVIEW_ONLY'||env.TALA_TELEGRAM_NATIVE_FOOD_DISTANCE_APPROVAL!=='I_APPROVE_SYNTHETIC_NATIVE_DISTANCE_ONLY'||env.TALA_DISTANCE_TARIFF_APPROVAL!=='I_APPROVE_SYNTHETIC_DISTANCE_TARIFF_ONLY')throw Error('TELEGRAM_NATIVE_DISTANCE_DISABLED');
 const version=env.TELEGRAM_NATIVE_FOOD_TARIFF_VERSION;
 if(typeof version!=='string'||!/^distance-lab-[a-zA-Z0-9_.-]{1,27}$/.test(version))throw Error('TELEGRAM_NATIVE_DISTANCE_CONFIG');
 const integer=(value,min,max)=>{if(typeof value!=='string'||!/^(0|[1-9][0-9]{0,5})$/.test(value)||Number(value)<min||Number(value)>max)throw Error('TELEGRAM_NATIVE_DISTANCE_CONFIG');return Number(value);};
 const tariff=Object.freeze({version,baseMinor:integer(env.TELEGRAM_NATIVE_FOOD_TARIFF_BASE_MINOR,1,100000),perKmMinor:integer(env.TELEGRAM_NATIVE_FOOD_TARIFF_PER_KM_MINOR,0,100000),maxMeters:integer(env.TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS,1,50000)});
 return {tariff,async syntheticRoute({origin,destination}){
  const measured=await measure(origin,destination);
  if(typeof measured!=='number'||!Number.isFinite(measured)||measured<0)throw Error('TELEGRAM_NATIVE_DISTANCE_INVALID');
  const meters=Math.max(1,Math.ceil(measured));
  return meters<=tariff.maxMeters?{distanceMeters:meters,source:'synthetic_lab'}:null;
 }};
}
