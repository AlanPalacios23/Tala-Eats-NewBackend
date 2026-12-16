/** Only the fields emitted by the LAB modifier Flow are accepted. */
export type ModifierFlowResult={flowToken:string,options:string[]};
export function parseModifierFlowResponse(raw:unknown):ModifierFlowResult{
 if(typeof raw!=='string'||raw.length>4096)throw Error('M12_FLOW_INVALID');
 const value:unknown=JSON.parse(raw);
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('M12_FLOW_INVALID');
 const v=value as Record<string,unknown>;
 if(Object.keys(v).some(k=>!['flow_token','options'].includes(k))||
 typeof v.flow_token!=='string'||!/^[a-f0-9]{48}$/.test(v.flow_token)||
 !Array.isArray(v.options)||v.options.length>8||
 !v.options.every(x=>typeof x==='string'&&/^[a-z][a-z0-9_]{0,23}$/.test(x))||new Set(v.options).size!==v.options.length)throw Error('M12_FLOW_INVALID');
 return {flowToken:v.flow_token,options:[...v.options].sort()};
}
