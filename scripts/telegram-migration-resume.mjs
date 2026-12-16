/** Reconcile reviewed baseline with durable journal rows before resuming.
 * Never infer historical migrations or authorize writes from a journal alone.
 */
const deny=()=>{throw Error('MIGRATION_RESUME_DENIED');};
export function reconcileJournalResume(manifest,plan,journals){
 if(!manifest||plan?.status!=='HISTORY_PLAN_REVIEWED'||plan.candidate!==manifest.source||!Array.isArray(journals)||journals.length!==manifest.databases.length)deny();
 let priorPending=false;const databases=[];
 for(const group of manifest.databases){
  const target=plan.databases.find(g=>g.db===group.db),matches=journals.filter(g=>g?.db===group.db);
  if(!target||target.status!=='REVIEWED_PLAN_ONLY'||matches.length!==1||!Array.isArray(matches[0].rows)||matches[0].rows.length>group.files.length)deny();
  const canonical=new Map(group.files.map(f=>[f.path,f])),pending=new Set(target.pending.map(f=>f.path)),seen=new Set(),committed=new Set();
  for(const row of matches[0].rows){
   const f=canonical.get(row?.path);
   if(!f||seen.has(row.path)||row.blob!==f.blob||row.sha256!==f.sha256||!/^[a-f0-9]{40}$/.test(row.source??''))deny();
   seen.add(row.path);
   if(pending.has(row.path)){if(row.source!==manifest.source)deny();committed.add(row.path);}
  }
  let gap=false;
  for(const f of target.pending){if(!committed.has(f.path))gap=true;else if(gap||priorPending)deny();}
  const remaining=target.pending.filter(f=>!committed.has(f.path));
  if(remaining.length)priorPending=true;
  databases.push({db:group.db,createDatabase:target.createDatabase&&committed.size===0,reviewedHistorical:target.alreadyApplied,committed:committed.size,remaining});
 }
 return {candidate:manifest.source,status:'RESUME_PLAN_ONLY',commercialReady:false,executionAuthorized:false,databases,remaining:databases.reduce((n,g)=>n+g.remaining.length,0)};
}
