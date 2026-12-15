/** Explicit public TEST route allowlist. Never dispatch staff requests. */
export function classifyDineInPublicRoute(method,target){
 if(typeof target!=='string'||target.length>2048)return null;
 if(method==='POST'&&target==='/stripe/test/mesa')return 'webhook';
 if(method!=='GET')return null;
 if(target==='/checkout/cancelado')return 'cancelled';
 if(target==='/checkout/resultado'||/^\/checkout\/resultado\?session_id=cs_test_[A-Za-z0-9_]{8,256}$/.test(target))return 'result';
 return null;
}
export function validDineInPorts(publicPort,staffPort,miniPort){
 const valid=p=>Number.isSafeInteger(p)&&p>=1024&&p<=65535;
 return valid(publicPort)&&valid(staffPort)&&publicPort!==staffPort&&![15435,15445,15465].includes(publicPort)&&![15435,15445,15465].includes(staffPort)&&publicPort!==miniPort&&staffPort!==miniPort;
}

/** Optional local delivery maintenance must not silently disappear when the
 * existing settlement host is disabled. All switches are independent of
 * provider issuance; no public route or real payment is authorized here. */
export function nativeDeliveryMaintenanceRequested(env,settlementAvailable){
 const approval=env.TALA_FOOD_DELIVERY_LOCAL_MAINTENANCE_APPROVAL;
 if(!approval)return false;
 if(approval!=='I_APPROVE_ISOLATED_FOOD_DELIVERY_LOCAL_MAINTENANCE_ONLY'||settlementAvailable!==true||
    env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||
    env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED!=='false'||env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED!=='false'||
    env.TALA_WORKER_LOOP_APPROVAL!=='I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY'||
    env.TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_NONISSUANCE_ONLY'||
    env.TALA_HOSTED_NATIVE_DELIVERY_PREORDER_EXPIRY_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_PREORDER_EXPIRY_ONLY'||
    env.TALA_DISTANCE_TARIFF_APPROVAL!=='I_APPROVE_SYNTHETIC_DISTANCE_TARIFF_ONLY')throw Error('FOOD_DELIVERY_LOCAL_MAINTENANCE_DISABLED');
 return true;
}
