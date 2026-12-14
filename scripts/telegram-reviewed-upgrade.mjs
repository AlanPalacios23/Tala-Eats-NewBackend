/** Shared forward-only execution protocol. The caller must hold a maintenance
 * lock and provide guarded database operations. No shell, network or credentials.
 */
import {reconcileJournalResume} from './telegram-migration-resume.mjs';
const deny=()=>{throw Error('REVIEWED_UPGRADE_DENIED');};
// A database that exists but disallows connections is not an absent database.
export function inspectConnectableDatabases(names,rows){
 if(!Array.isArray(names)||!Array.isArray(rows)||new Set(names).size!==names.length)deny();
 const expected=new Set(names),existing=new Set();
 for(const row of rows){
  if(!expected.has(row?.datname)||existing.has(row.datname)||row.datallowconn!==true)deny();
  existing.add(row.datname);
 }
 return existing;
}
export function inspectReviewedUpgrade(manifest,plan,original){
 if(plan?.status!=='HISTORY_PLAN_REVIEWED'||plan.candidate!==manifest.source)deny();
 const current=reconcileJournalResume(manifest,plan,original);
 for(const target of plan.databases){
  const live=original.find(g=>g.db===target.db);
  if(!live||typeof live.exists!=='boolean')deny();
  if(target.createDatabase){
   if(live.exists&&!live.rows.length)deny(); // ambiguous empty DB: require human review
   if(!live.exists&&live.rows.length)deny();
  }else if(!live.exists)deny();
 }
 return current;
}
export async function executeReviewedUpgrade(manifest,plan,ops){
 const original=await ops.inspect();
 let current=inspectReviewedUpgrade(manifest,plan,original);
 let applied=0,created=0;
 for(const group of current.databases){
  if(!group.remaining.length)continue;
  await ops.assertQuiescent();
  if(group.createDatabase){
   await ops.createDatabase(group.db);created++;
  }
  for(const file of group.remaining){
   await ops.assertQuiescent();
   await ops.apply(group.db,file);
   applied++;
  }
 }
 await ops.assertQuiescent();
 const final=await ops.inspect();
 if(final.some(g=>!g.exists))deny();
 current=inspectReviewedUpgrade(manifest,plan,final);
 if(current.remaining!==0)deny();
 return {candidate:manifest.source,applied,created,remaining:0,status:'REVIEWED_UPGRADE_APPLIED',commercialReady:false};
}
