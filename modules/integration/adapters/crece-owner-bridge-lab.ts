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
  async catalogPrice(initData:unknown,payload:unknown){
   if(env.TALA_CRECE_CATALOG_WRITE_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY'||!exact(payload,['variantId','expectedVersion','priceCents'])||typeof payload.variantId!=='string'||typeof payload.expectedVersion!=='number'||!Number.isSafeInteger(payload.expectedVersion)||payload.expectedVersion<1||typeof payload.priceCents!=='number'||!Number.isSafeInteger(payload.priceCents)||payload.priceCents<1||payload.priceCents>100000000)return denied();
   const scope=await owner(initData);
   if((await gate.readMyStatus(scope)).status!=='approved')return denied();
   return gate.setOwnerCatalogPrice({...scope,variantId:validUuid(payload.variantId),expectedVersion:payload.expectedVersion,priceCents:payload.priceCents});
  },
  async catalogStock(initData:unknown,payload:unknown){
   if(env.TALA_CRECE_CATALOG_WRITE_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY'||!exact(payload,['variantId','operationId','delta','reason'])||typeof payload.variantId!=='string'||typeof payload.operationId!=='string'||typeof payload.delta!=='number'||!Number.isSafeInteger(payload.delta)||payload.delta===0||Math.abs(payload.delta)>1000000||(payload.reason!=='restock'&&payload.reason!=='correction'&&payload.reason!=='waste'))return denied();
   const scope=await owner(initData);
   if((await gate.readMyStatus(scope)).status!=='approved')return denied();
   return gate.adjustOwnerCatalogStock({...scope,variantId:validUuid(payload.variantId),operationId:validUuid(payload.operationId),delta:payload.delta,reason:payload.reason});
  },
  async catalogDetails(initData:unknown,payload:unknown){
   if(!exact(payload,['afterProductId'])||(payload.afterProductId!==null&&typeof payload.afterProductId!=='string'))return denied();
   const scope=await owner(initData);
   const result=await gate.readOwnerCatalog({...scope,...(payload.afterProductId===null?{}:{afterProductId:validUuid(payload.afterProductId)})});
   const editable=env.TALA_CRECE_CATALOG_WRITE_APPROVAL==='I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY'&&(await gate.readMyStatus(scope)).status==='approved';
   return {...result,recoveryScope:editable?result.recoveryScope:null,editable};
  },
  async branchStock(initData:unknown,payload:unknown){
   if(!exact(payload,['branchId','afterVariantId'])||typeof payload.branchId!=='string'||(payload.afterVariantId!==null&&typeof payload.afterVariantId!=='string'))return denied();
   const scope=await owner(initData);
   const result=await gate.readOwnerBranchStock({...scope,branchId:validUuid(payload.branchId),...(payload.afterVariantId===null?{}:{afterVariantId:validUuid(payload.afterVariantId)})});
   const editable=env.TALA_CRECE_CATALOG_WRITE_APPROVAL==='I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY'&&(await gate.readMyStatus(scope)).status==='approved';
   const recoveryScope=editable?(await gate.readOwnerCatalog(scope)).recoveryScope:null;
   return {...result,editable,recoveryScope};
  },
  async adjustBranchStock(initData:unknown,payload:unknown){
   if(env.TALA_CRECE_CATALOG_WRITE_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_CATALOG_ONLY'||!exact(payload,['branchId','variantId','operationId','delta','reason'])||typeof payload.branchId!=='string'||typeof payload.variantId!=='string'||typeof payload.operationId!=='string'||typeof payload.delta!=='number'||!Number.isSafeInteger(payload.delta)||payload.delta===0||Math.abs(payload.delta)>1000000||(payload.reason!=='restock'&&payload.reason!=='correction'&&payload.reason!=='waste'))return denied();
   const scope=await owner(initData);
   if((await gate.readMyStatus(scope)).status!=='approved')return denied();
   return gate.adjustOwnerBranchStock({...scope,branchId:validUuid(payload.branchId),variantId:validUuid(payload.variantId),operationId:validUuid(payload.operationId),delta:payload.delta,reason:payload.reason});
  },
  async branchWallet(initData:unknown,payload:unknown){
   if(!exact(payload,['branchId'])||typeof payload.branchId!=='string')return denied();
   const scope=await owner(initData);
   return gate.readOwnerBranchWallet({...scope,branchId:validUuid(payload.branchId)});
  },
  async branchReport(initData:unknown,payload:unknown){
   if(!exact(payload,['branchId','from','to'])||typeof payload.branchId!=='string'||typeof payload.from!=='string'||typeof payload.to!=='string')return denied();
   const scope=await owner(initData);
   return gate.readOwnerBranchReport({...scope,branchId:validUuid(payload.branchId),from:payload.from,to:payload.to});
  },
  async publicCatalogPreview(initData:unknown,payload:unknown){
   if(!exact(payload,['afterProductId'])||(payload.afterProductId!==null&&typeof payload.afterProductId!=='string'))return denied();
   const scope=await owner(initData);
   return gate.previewOwnerPublicCatalog({...scope,...(payload.afterProductId===null?{}:{afterProductId:validUuid(payload.afterProductId)})});
  },
  async profile(initData:unknown,payload:unknown){
   if(!exact(payload,[]))return denied();
   const scope=await owner(initData);
   const result=await gate.readOwnerProfile(scope);
   const editable=env.TALA_CRECE_PROFILE_WRITE_APPROVAL==='I_APPROVE_ISOLATED_CRECE_PROFILE_ONLY'&&(await gate.readMyStatus(scope)).status==='approved';
   const {isolatedPublication,...profile}=result;
   return {...profile,editable,...(env.TALA_CRECE_PUBLICATION_APPROVAL==='I_APPROVE_ISOLATED_CRECE_PUBLICATION_ONLY'&&isolatedPublication?{isolatedPublication}:{})};
  },
  async publishCatalog(initData:unknown,payload:unknown){
   if(env.TALA_CRECE_PUBLICATION_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_PUBLICATION_ONLY'||!exact(payload,['publicationId','expectedVersion'])||typeof payload.publicationId!=='string'||typeof payload.expectedVersion!=='number'||!Number.isSafeInteger(payload.expectedVersion)||payload.expectedVersion<1)return denied();
   const scope=await owner(initData);
   return gate.publishOwnerCatalog({...scope,publicationId:validUuid(payload.publicationId),expectedVersion:payload.expectedVersion});
  },
  async revokeCatalog(initData:unknown,payload:unknown){
   if(env.TALA_CRECE_PUBLICATION_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_PUBLICATION_ONLY'||!exact(payload,['publicationId'])||typeof payload.publicationId!=='string')return denied();
   const scope=await owner(initData);
   return gate.revokeOwnerCatalog({...scope,publicationId:validUuid(payload.publicationId)});
  },
  async saveProfile(initData:unknown,payload:unknown){
   if(env.TALA_CRECE_PROFILE_WRITE_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_PROFILE_ONLY'||!exact(payload,['expectedVersion','name','description'])||typeof payload.expectedVersion!=='number'||!Number.isSafeInteger(payload.expectedVersion)||payload.expectedVersion<1||typeof payload.name!=='string'||typeof payload.description!=='string')return denied();
   const scope=await owner(initData);
   if((await gate.readMyStatus(scope)).status!=='approved')return denied();
   return gate.updateOwnerProfile({...scope,expectedVersion:payload.expectedVersion,name:payload.name,description:payload.description});
  },
  async branchClosures(initData:unknown,payload:unknown){
   if(!exact(payload,['branchId'])||typeof payload.branchId!=='string')return denied();
   const scope=await owner(initData);
   const result=await gate.readOwnerBranchClosures({...scope,branchId:validUuid(payload.branchId)});
   const editable=env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL==='I_APPROVE_ISOLATED_CRECE_SCHEDULE_ONLY'&&(await gate.readMyStatus(scope)).status==='approved';
   return {...result,editable,recoveryScope:editable?result.recoveryScope:null};
  },
  async createBranchClosure(initData:unknown,payload:unknown){
   if(env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_SCHEDULE_ONLY'||!exact(payload,['branchId','operationId','startsAt','endsAt','reason'])||typeof payload.branchId!=='string'||typeof payload.operationId!=='string'||typeof payload.startsAt!=='string'||typeof payload.endsAt!=='string'||(payload.reason!=='holiday'&&payload.reason!=='maintenance'&&payload.reason!=='emergency'&&payload.reason!=='other'))return denied();
   const scope=await owner(initData);
   if((await gate.readMyStatus(scope)).status!=='approved')return denied();
   return gate.createOwnerBranchClosure({...scope,branchId:validUuid(payload.branchId),operationId:validUuid(payload.operationId),startsAt:payload.startsAt,endsAt:payload.endsAt,reason:payload.reason});
  },
  async cancelBranchClosure(initData:unknown,payload:unknown){
   if(env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_SCHEDULE_ONLY'||!exact(payload,['branchId','closureId'])||typeof payload.branchId!=='string'||typeof payload.closureId!=='string')return denied();
   const scope=await owner(initData);
   if((await gate.readMyStatus(scope)).status!=='approved')return denied();
   return gate.cancelOwnerBranchClosure({...scope,branchId:validUuid(payload.branchId),closureId:validUuid(payload.closureId)});
  },
  async branchSchedule(initData:unknown,payload:unknown){
   if(!exact(payload,['branchId'])||typeof payload.branchId!=='string')return denied();
   const scope=await owner(initData);
   const result=await gate.readOwnerBranchSchedule({...scope,branchId:validUuid(payload.branchId)});
   const editable=env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL==='I_APPROVE_ISOLATED_CRECE_SCHEDULE_ONLY'&&(await gate.readMyStatus(scope)).status==='approved';
   return {...result,editable};
  },
  async saveBranchSchedule(initData:unknown,payload:unknown){
   if(env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_SCHEDULE_ONLY'||!exact(payload,['branchId','expectedVersion','days'])||typeof payload.branchId!=='string'||typeof payload.expectedVersion!=='number'||!Number.isSafeInteger(payload.expectedVersion)||payload.expectedVersion<1||!Array.isArray(payload.days)||payload.days.length!==7)return denied();
   const scope=await owner(initData);
   if((await gate.readMyStatus(scope)).status!=='approved')return denied();
   return gate.setOwnerBranchSchedule({...scope,branchId:validUuid(payload.branchId),expectedVersion:payload.expectedVersion,days:payload.days});
  },
  async changeBranchActive(initData:unknown,payload:unknown){
   if(env.TALA_CRECE_SCHEDULE_WRITE_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_SCHEDULE_ONLY'||!exact(payload,['branchId','expectedVersion','active'])||typeof payload.branchId!=='string'||typeof payload.expectedVersion!=='number'||!Number.isSafeInteger(payload.expectedVersion)||payload.expectedVersion<1||typeof payload.active!=='boolean')return denied();
   const scope=await owner(initData);
   if((await gate.readMyStatus(scope)).status!=='approved')return denied();
   return gate.setOwnerBranchActive({...scope,branchId:validUuid(payload.branchId),expectedVersion:payload.expectedVersion,active:payload.active});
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
