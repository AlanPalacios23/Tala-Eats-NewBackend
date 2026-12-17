// P6.4: structural evidence check only. A valid ledger is NOT proof of the underlying observations or commercial GO.
export const PRIVATE_CASES=Object.freeze([
 'HOST_INVENTORY','BACKUP_RESTORE','PRIVATE_RUNTIME','GROQ_SYNTHETIC','TELEGRAM_CHAT','TELEGRAM_GRID',
 'FOOD_PICKUP_TEST','FOOD_DELIVERY_TEST','MENU_INDIVIDUAL_TEST','MENU_GROUP_TEST','PAYMENT_WEBHOOK_TEST',
 'RECOVERY_TEST','SECURITY_ISOLATION','FINANCE_RECONCILIATION','QR_RISK_DECISION'
]);
const sha=/^[a-f0-9]{40}$/;
const digest=/^[a-f0-9]{64}$/;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
export function reviewPrivateEvidence(value,expectedSha){
 const invalid=()=>({status:'INVALID_EVIDENCE',reviewReady:false,commercialReady:false,verifiedCases:0,requiredCases:PRIVATE_CASES.length});
 if(typeof expectedSha!=='string'||!sha.test(expectedSha)||!exact(value,['source','environment','livePayments','payouts','cases'])||value.source!==expectedSha||value.environment!=='private-test'||value.livePayments!==false||value.payouts!==false||!Array.isArray(value.cases)||value.cases.length!==PRIVATE_CASES.length)return invalid();
 const seen=new Set(),blocked=[];
 let recorded=0;
 for(const c of value.cases){
  if(!exact(c,['id','status','evidenceDigest'])||!PRIVATE_CASES.includes(c.id)||seen.has(c.id)||!['PASS','FAIL','BLOCKED','NOT_RUN'].includes(c.status))return invalid();
  seen.add(c.id);
  if(c.status==='PASS'||c.status==='FAIL'){
   if(typeof c.evidenceDigest!=='string'||!digest.test(c.evidenceDigest)||/^0{64}$/.test(c.evidenceDigest))return invalid();
  }else if(c.evidenceDigest!==null)return invalid();
  if(c.status==='PASS')recorded++;else blocked.push(c.id);
 }
 return {status:blocked.length?'EVIDENCE_INCOMPLETE':'EVIDENCE_REVIEW_REQUIRED',reviewReady:blocked.length===0,commercialReady:false,verifiedCases:0,recordedPassCases:recorded,requiredCases:PRIVATE_CASES.length,blocked};
}
