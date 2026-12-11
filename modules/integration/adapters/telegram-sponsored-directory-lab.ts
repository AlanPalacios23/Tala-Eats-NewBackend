/** Trusted host sponsorship rehearsal. Explicit approval is not a payment,
 * commercial ad sale or automatic merchant entitlement. */
import type {Pool} from 'pg';
import {validUuid} from '../src/events.js';
type Placement={storeId:string;branchId:string};
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_SPONSORED_APPROVAL!=='I_APPROVE_SYNTHETIC_SPONSORED_DIRECTORY_ONLY')throw Error('TELEGRAM_SPONSORED_DISABLED');
}
async function db(pool:Pool){
 guard();const row=(await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(row?.name!=='tala_integration_v2_test'||row.local!==true)throw Error('TELEGRAM_SPONSORED_DB_ONLY');
}
export function createSponsoredDirectoryLab(pool:Pool){
 return {
  async read():Promise<Placement[]>{
   await db(pool);
   const r=await pool.query<{store_id:string;branch_id:string}>(`WITH latest AS (
    SELECT DISTINCT ON(store_id,branch_id) store_id,branch_id,approved,priority,starts_at,ends_at,sequence
    FROM tala_integration_v2.crece_sponsored_directory_events ORDER BY store_id,branch_id,sequence DESC
   ) SELECT store_id,branch_id FROM latest WHERE approved AND starts_at<=clock_timestamp() AND ends_at>clock_timestamp() ORDER BY priority,store_id,branch_id LIMIT 10`);
   return r.rows.map(x=>({storeId:x.store_id,branchId:x.branch_id}));
  },
  async record(host:{authenticated:boolean;canApproveSyntheticSponsorship:boolean},input:Placement&{operationId:string;approved:boolean;priority:number;startsAt:string;endsAt:string}){
   await db(pool);if(host?.authenticated!==true||host.canApproveSyntheticSponsorship!==true)throw Error('TELEGRAM_SPONSORED_FORBIDDEN');
   const store=validUuid(input.storeId),branch=validUuid(input.branchId),op=validUuid(input.operationId),start=new Date(input.startsAt),end=new Date(input.endsAt);
   if(typeof input.approved!=='boolean'||!Number.isSafeInteger(input.priority)||input.priority<1||input.priority>10||!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start||end.getTime()-start.getTime()>31*86400000)throw Error('TELEGRAM_SPONSORED_INPUT_INVALID');
   const client=await pool.connect();try{
    await client.query('BEGIN');await client.query("SET LOCAL lock_timeout='3000ms'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('crece-sponsored-directory',3919))");
    const ins=await client.query('INSERT INTO tala_integration_v2.crece_sponsored_directory_events(operation_id,store_id,branch_id,approved,priority,starts_at,ends_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[op,store,branch,input.approved,input.priority,start,end]);
    const same=await client.query('SELECT 1 FROM tala_integration_v2.crece_sponsored_directory_events WHERE operation_id=$1 AND store_id=$2 AND branch_id=$3 AND approved=$4 AND priority=$5 AND starts_at=$6 AND ends_at=$7',[op,store,branch,input.approved,input.priority,start,end]);
    if(same.rowCount!==1)throw Error('TELEGRAM_SPONSORED_OPERATION_CONFLICT');
    await client.query('COMMIT');return {replayed:ins.rowCount===0,testOnly:true as const,commercialReady:false as const,billed:false as const};
   }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  }
 };
}
