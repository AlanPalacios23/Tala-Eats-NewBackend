/** Read-only scheduled pickup planning from persisted Crece/M6 rules.
 * No booking or stock reservation; capacity is configured, not available.
 */
import type {Pool,PoolClient} from 'pg';
import {IntegrationError,validUuid} from '../src/events.js';
import {normalizeCreceDraft} from './crece-future-contracts.js';
const fail=(code:string):never=>{throw new IntegrationError(code);};
export async function previewCreceScheduledPickupLab(config:{integrationPool:Pool;restaurantsPool:Pool},
 input:{storeId:string;branchId:string;draftId:string;revision:number;pickupAt:string},reader?:PoolClient){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')return fail('M11_CRECE_COMMERCIAL_DISABLED');
 const storeId=validUuid(input.storeId),branchId=validUuid(input.branchId),draftId=validUuid(input.draftId);
 if(!Number.isSafeInteger(input.revision)||input.revision<1||input.revision>100||
    typeof input.pickupAt!=='string'||!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(input.pickupAt)||
    !Number.isFinite(Date.parse(input.pickupAt))||new Date(input.pickupAt).toISOString()!==input.pickupAt)
  return fail('M11_CRECE_SCHEDULE_INPUT_INVALID');
 const integration=reader??config.integrationPool;
 const [i,r]=await Promise.all([integration.query<{db:string}>('SELECT current_database() AS db'),
  config.restaurantsPool.query<{db:string}>('SELECT current_database() AS db')]);
 if(i.rows[0]?.db!=='tala_integration_v2_test'||r.rows[0]?.db!=='tala_restaurants_v2_test')
  return fail('M11_CRECE_LAB_ONLY');
 const draft=await integration.query<{revision:number;proposal:unknown}>(
  'SELECT v.revision,v.proposal FROM tala_integration_v2.crece_feature_drafts d '+
  'JOIN tala_integration_v2.crece_feature_draft_versions v ON v.draft_id=d.id '+
  "WHERE d.id=$1::uuid AND d.store_id=$2::uuid AND d.feature_id='programados' "+
  'ORDER BY v.revision DESC LIMIT 1',[draftId,storeId]);
 const row=draft.rows[0]??fail('M11_CRECE_DRAFT_NOT_FOUND');
 if(row.revision!==input.revision)return fail('M11_CRECE_DRAFT_VERSION_CONFLICT');
 const p=normalizeCreceDraft('programados',row.proposal);
 const prep=p.prepMinutes as number,lead=p.leadHours as number;
 const pickup=Date.parse(input.pickupAt),now=Date.now(),start=pickup-prep*60000;
 // Proposed minimum notice and maximum 30-day planning horizon.
 if(pickup-now<lead*3600000||start<=now||pickup-now>30*86400000)
  return fail('M11_CRECE_SCHEDULE_NOTICE_INVALID');
 const startAt=new Date(start).toISOString();
 // One read checks every minute of prep plus pickup, AND any closure overlap
 // (including sub-minute closures). The M6 schedule owns local timezone rules.
 const result=await config.restaurantsPool.query<{ok:boolean}>(
  "SELECT (s.status='ready' AND b.is_active AND b.pickup_enabled AND "+
  'NOT EXISTS(SELECT 1 FROM generate_series($3::timestamptz,$4::timestamptz,interval \'1 minute\') t(at) '+
  'WHERE NOT tala_restaurants_v2.is_branch_scheduled_open(b.id,t.at)) AND '+
  'NOT EXISTS(SELECT 1 FROM tala_restaurants_v2.branch_closures e WHERE e.store_id=s.id AND e.branch_id=b.id '+
  'AND e.cancelled_at IS NULL AND e.starts_at<=$4::timestamptz AND e.ends_at>$3::timestamptz)) AS ok '+
  'FROM tala_restaurants_v2.stores s JOIN tala_restaurants_v2.branches b ON b.store_id=s.id '+
  'WHERE s.id=$1::uuid AND b.id=$2::uuid',[storeId,branchId,startAt,input.pickupAt]);
 if(result.rows[0]?.ok!==true)return fail('M11_CRECE_SCHEDULE_BRANCH_UNAVAILABLE');
 return Object.freeze({storeId,branchId,draftId,revision:row.revision,prepStartsAt:startAt,
  pickupAt:input.pickupAt,timeZone:'America/Mexico_City' as const,
  prepMinutes:prep,minimumNoticeHours:lead,configuredMaxConcurrent:p.maxConcurrent as number,
  hoursChecked:true as const,capacityConfirmed:false as const,stockReserved:false as const,
  bookingCreated:false as const,commercialReady:false as const});
}
