// P6.5: offline release evidence classification, never a deployment or GO authority.
import {reviewPrivateEvidence,PRIVATE_CASES} from './private-acceptance-evidence.mjs';
export const REQUIRED_CI=Object.freeze([
 'Core v2 RC3 - Preproduction Gate (NO-GO by design)',
 'SEC-04 secret exposure gate',
 'SEC-04 dependency supply-chain evidence',
 'TALA EATS CORE v2 - Pedidos',
 'Telegram Food pilot',
 'M11 Integracion — assembled ten-module staging LAB'
]);
const sha=/^[a-f0-9]{40}$/;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
export function auditReleaseEvidence(expectedSha,ci,remote=null){
 const result={decision:'NO_GO',commercialReady:false,livePayments:false,payouts:false,ciVerified:false,remoteVerified:false,ciRecordedPass:0,ciRequired:REQUIRED_CI.length,remoteRecordedPass:0,remoteRequired:PRIVATE_CASES.length,blockers:[]};
 if(typeof expectedSha!=='string'||!sha.test(expectedSha)||/^0{40}$/.test(expectedSha)||!exact(ci,['source','runs'])||ci.source!==expectedSha||!Array.isArray(ci.runs)||ci.runs.length!==REQUIRED_CI.length){
  result.blockers.push('CI_EVIDENCE_INVALID');return result;
 }
 const names=new Set(),ids=new Set();
 for(const run of ci.runs){
  if(!exact(run,['name','id','headSha','status','conclusion'])||!REQUIRED_CI.includes(run.name)||names.has(run.name)||!Number.isSafeInteger(run.id)||run.id<1||ids.has(run.id)||run.headSha!==expectedSha||!['completed','queued','in_progress','requested','waiting','pending'].includes(run.status)||!(run.conclusion===null||['success','failure','cancelled','skipped','timed_out','action_required','neutral','stale','startup_failure'].includes(run.conclusion))||(run.status==='completed')!==(run.conclusion!==null)){
   result.ciRecordedPass=0;result.blockers.push('CI_EVIDENCE_INVALID');return result;
  }
  names.add(run.name);ids.add(run.id);
  if(run.status==='completed'&&run.conclusion==='success')result.ciRecordedPass++;
 }
 if(result.ciRecordedPass!==REQUIRED_CI.length)result.blockers.push('CI_NOT_ALL_SUCCESS');
 const privateReport=reviewPrivateEvidence(remote,expectedSha);
 result.remoteRecordedPass=privateReport.recordedPassCases??0;
 if(privateReport.status==='INVALID_EVIDENCE')result.blockers.push('PRIVATE_EVIDENCE_MISSING_OR_INVALID');
 else if(!privateReport.reviewReady)result.blockers.push('PRIVATE_CASES_INCOMPLETE');
 // The submitted metadata is not authenticated by this offline classifier.
 result.blockers.push('INDEPENDENT_CI_AND_PRIVATE_ARTIFACT_REVIEW_REQUIRED','EXPLICIT_RELEASE_AUTHORIZATION_REQUIRED');
 result.reviewReady=result.ciRecordedPass===REQUIRED_CI.length&&privateReport.reviewReady===true;
 return result;
}
