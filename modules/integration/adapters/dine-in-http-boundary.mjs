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
