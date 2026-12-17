/** Private owner-facing Crece operation bridge. No HTTP or Telegram credential entry.
 * A trusted host resolver must revalidate signed Telegram identity, current consent,
 * operator MFA and exact reviewed store on every call. M4/M6/M9/M11 revalidate
 * owner and operation independently. Never construct proof from browser fields.
 */
import type {createCreceEnrollmentLab} from './crece-enrollment-gateway-lab.js';
import {IntegrationError,validUuid} from '../src/events.js';
type Gate=ReturnType<typeof createCreceEnrollmentLab>;
type Proof={role:'merchant';sessionToken:string;storeId:string};
type Resolver=(initData:string)=>Promise<Proof>;
const assisted=['alta','fotos','kit','destacado','redes','comisiones','soporte'] as const;
type AssistedId=(typeof assisted)[number];
const agreement='crece-founder-pilot-2026-11-v1';
const denied=():never=>{throw new IntegrationError('M11_CRECE_OWNER_BRIDGE_DENIED');};
const exact=(v:unknown,keys:readonly string[]):v is Record<string,unknown>=>Boolean(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)));
function enabled(env:NodeJS.ProcessEnv){
 return env.NODE_ENV==='test'&&env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED==='false'&&env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED==='false';
}
export function createCreceOwnerBridgeLab(gate:Gate,resolve:Resolver,env:NodeJS.ProcessEnv=process.env){
 if(!enabled(env)||typeof resolve!=='function')denied();
 async function owner(initData:unknown){
  if(!enabled(env)||typeof initData!=='string'||initData.length<1||initData.length>8192) return denied();
  const p=await resolve(initData);
  if(!exact(p,['role','sessionToken','storeId'])||p.role!=='merchant'||typeof p.sessionToken!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(p.sessionToken)||typeof p.storeId!=='string')return denied();
  return {sessionToken:p.sessionToken,storeId:validUuid(p.storeId)};
 }
 return Object.freeze({
  async status(initData:unknown,payload:unknown){
   if(!exact(payload,[]))return denied();
   return gate.readMyStatus(await owner(initData));
  },
  async submit(initData:unknown,payload:unknown){
   if(!exact(payload,['operationId','termsAccepted','agreementVersion','marketingOptIn'])||typeof payload.operationId!=='string'||payload.termsAccepted!==true||payload.agreementVersion!==agreement||typeof payload.marketingOptIn!=='boolean')return denied();
   return gate.submit({...await owner(initData),operationId:validUuid(payload.operationId),termsAccepted:true,agreementVersion:agreement,marketingOptIn:payload.marketingOptIn});
  },
  async requestAssistance(initData:unknown,payload:unknown){
   if(!exact(payload,['operationId','benefitId'])||typeof payload.operationId!=='string'||!assisted.includes(payload.benefitId as AssistedId))return denied();
   return gate.requestAssistance({...await owner(initData),operationId:validUuid(payload.operationId),benefitId:payload.benefitId as AssistedId});
  },
  async updateMarketingPreference(initData:unknown,payload:unknown){
   if(!exact(payload,['operationId','marketingOptIn'])||typeof payload.operationId!=='string'||typeof payload.marketingOptIn!=='boolean')return denied();
   return gate.updateMarketingPreference({...await owner(initData),operationId:validUuid(payload.operationId),marketingOptIn:payload.marketingOptIn});
  },
  async assistanceTimeline(initData:unknown,payload:unknown){
   if(!exact(payload,['requestId'])||typeof payload.requestId!=='string')return denied();
   return gate.readMyAssistanceTimeline({...await owner(initData),requestId:validUuid(payload.requestId)});
  },
  async respondAssistance(initData:unknown,payload:unknown){
   if(!exact(payload,['requestId','operationId','decision','note'])||typeof payload.requestId!=='string'||typeof payload.operationId!=='string'||(payload.decision!=='accepted'&&payload.decision!=='disputed')||typeof payload.note!=='string'||payload.note.trim().length>500||(payload.decision==='disputed'&&payload.note.trim().length<8))return denied();
   return gate.respondToAssistance({...await owner(initData),requestId:validUuid(payload.requestId),operationId:validUuid(payload.operationId),decision:payload.decision,note:payload.note.trim()});
  },
  async respondRemediation(initData:unknown,payload:unknown){
   if(!exact(payload,['requestId','operationId','decision','note'])||typeof payload.requestId!=='string'||typeof payload.operationId!=='string'||(payload.decision!=='accepted'&&payload.decision!=='disputed')||typeof payload.note!=='string'||payload.note.trim().length>500||(payload.decision==='disputed'&&payload.note.trim().length<8))return denied();
   return gate.respondToRemediation({...await owner(initData),requestId:validUuid(payload.requestId),operationId:validUuid(payload.operationId),decision:payload.decision,note:payload.note.trim()});
  },
  async catalogDetails(initData:unknown,payload:unknown){
   if(!exact(payload,['afterProductId'])||(payload.afterProductId!==null&&typeof payload.afterProductId!=='string'))return denied();
   const scope=await owner(initData);
   return gate.readOwnerCatalog({...scope,...(payload.afterProductId===null?{}:{afterProductId:validUuid(payload.afterProductId)})});
  },
  async branchOverview(initData:unknown,payload:unknown){
   if(!exact(payload,['afterBranchId'])||(payload.afterBranchId!==null&&typeof payload.afterBranchId!=='string'))return denied();
   const scope=await owner(initData);
   // Verify the same current owner (not merely a store manager) before this read.
   await gate.readMyStatus(scope);
   return gate.readBranchOverview({...scope,limit:15,...(payload.afterBranchId===null?{}:{afterBranchId:validUuid(payload.afterBranchId)})});
  },
  async listAssistance(initData:unknown,payload:unknown){
   if(!exact(payload,[]))return denied();
   return gate.listMyAssistance(await owner(initData));
  }
 });
}
