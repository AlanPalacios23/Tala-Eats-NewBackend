/** Private quality evidence preview. M10 terminal facts, not merchant input.
 * M4 session + M6 ownership + immutable branch mapping. No public badge.
 * M10 lacks promised delivery timestamps and completeness watermark.
 */
import type {Pool} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {readStore} from '../../restaurants/src/stores.js';
import {normalizeCreceDraft} from './crece-future-contracts.js';
import {IntegrationError,validUuid} from '../src/events.js';
const fail=(code:string):never=>{throw new IntegrationError(code);};
type Config={integrationPool:Pool;restaurantsPool:Pool;usersPool:Pool;analyticsPool:Pool;usersPasswordPepper:Buffer};
export async function previewCreceQualityLab(config:Config,input:{sessionToken:string;storeId:string;branchId:string;draftId:string;revision:number}){
 if(process.env.NODE_ENV==='production'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
    process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='true')return fail('M11_CRECE_COMMERCIAL_DISABLED');
 const store=validUuid(input.storeId),branch=validUuid(input.branchId),draft=validUuid(input.draftId);
 if(!Number.isSafeInteger(input.revision)||input.revision<1||input.revision>100)return fail('M11_CRECE_DRAFT_VERSION_INVALID');
 if(!Buffer.isBuffer(config.usersPasswordPepper)||config.usersPasswordPepper.length<32)return fail('M11_CRECE_CONFIG_INVALID');
 const dbs:[Pool,string][]=[[config.integrationPool,'tala_integration_v2_test'],[config.usersPool,'tala_users_v2_test'],
  [config.restaurantsPool,'tala_restaurants_v2_test'],[config.analyticsPool,'tala_analytics_v2_test']];
 const checked=await Promise.all(dbs.map(async ([pool,name])=>
  (await pool.query<{db:string}>('SELECT current_database() AS db')).rows[0]?.db===name));
 if(!checked.every(Boolean))return fail('M11_CRECE_LAB_ONLY');
 const auth=await requireLabAccountRole(config.usersPool,{sessionToken:input.sessionToken,
  secret:config.usersPasswordPepper,allowedRoles:['merchant']}).catch(()=>null);
 if(!auth)return fail('M11_CRECE_SESSION_OR_ROLE_DENIED');
 const actor=validUuid(auth.userId);
 const owned=await readStore(config.restaurantsPool,{actorId:actor},store).catch(()=>null);
 if(owned?.store.owner_id!==actor)return fail('M11_CRECE_OWNER_REQUIRED');
 const link=(await config.integrationPool.query<{m1_restaurant_id:string;created_at:Date;revision:number;proposal:unknown}>(
  'SELECT l.m1_restaurant_id,l.created_at,v.revision,v.proposal FROM tala_integration_v2.branch_catalog_links l '+
  'JOIN tala_integration_v2.crece_feature_drafts d ON d.store_id=l.m6_store_id '+
  'JOIN tala_integration_v2.crece_feature_draft_versions v ON v.draft_id=d.id '+
  "WHERE l.m6_store_id=$1 AND l.m6_branch_id=$2 AND d.id=$3 AND d.owner_id=$4 AND d.feature_id='calidad' "+
  'ORDER BY v.revision DESC LIMIT 1',[store,branch,draft,actor])).rows[0]??fail('M11_CRECE_QUALITY_EVIDENCE_NOT_LINKED');
 if(link.revision!==input.revision)return fail('M11_CRECE_DRAFT_VERSION_CONFLICT');
 const p=normalizeCreceDraft('calidad',link.proposal);
 const now=new Date(),from=new Date(Math.max(now.getTime()-30*86400000,new Date(link.created_at).getTime()));
 // Immutable M10 facts count each order once, with issuer-bound event rows.
 // The denominator is ALL observed terminal outcomes, not just successful orders.
 // Delivery requires both terminal completion and an actual delivery fact.
 const c=await config.analyticsPool.connect();
 try{
  await c.query('BEGIN READ ONLY');await c.query("SET LOCAL statement_timeout='12000ms'");
  const row=(await c.query<{completed:string;cancelled:string;delivered:string}>(
   "SELECT count(*) FILTER(WHERE o.kind='order.completed')::text AS completed,"+
   "count(*) FILTER(WHERE o.kind='order.canceled')::text AS cancelled,"+
   "count(*) FILTER(WHERE o.kind='order.completed' AND de.event_id IS NOT NULL)::text AS delivered "+
   'FROM tala_analytics_v2.order_outcomes o JOIN tala_analytics_v2.ingested_events e ON e.event_id=o.event_id '+
   'AND e.merchant_id=o.merchant_id AND e.order_id=o.order_id AND e.kind=o.kind '+
   "AND e.issuer='orders' "+
   'LEFT JOIN tala_analytics_v2.delivery_facts f ON f.order_id=o.order_id AND f.merchant_id=o.merchant_id '+
   'LEFT JOIN tala_analytics_v2.ingested_events de ON de.event_id=f.event_id AND de.order_id=o.order_id '+
   "AND de.merchant_id=o.merchant_id AND de.kind='delivery.completed' AND de.issuer='logistics' "+
   'AND de.occurred_at>=$2 AND de.occurred_at<=$3 '+
   'WHERE o.merchant_id=$1 AND e.occurred_at>=$2 AND e.occurred_at<=$3',
   [link.m1_restaurant_id,from.toISOString(),now.toISOString()])).rows[0]!;
  await c.query('COMMIT');
  const completed=BigInt(row.completed),cancelled=BigInt(row.cancelled),delivered=BigInt(row.delivered),total=completed+cancelled;
  const limit=BigInt(p.maxCancellationBps as number);
  const sample=delivered>=BigInt(p.minDelivered as number);
  // Exact ratio comparison; rounded display never makes a failing ratio pass.
  const cancellationPass=total>0n&&cancelled*10000n<=total*limit;
  const displayed=total===0n?null:Number((cancelled*10000n+total/2n)/total);
  return Object.freeze({storeId:store,branchId:branch,revision:link.revision,from:from.toISOString(),to:now.toISOString(),
   completed:String(completed),cancelled:String(cancelled),delivered:String(delivered),terminalOutcomes:String(total),
   cancellationBps:displayed,minimumDelivered:p.minDelivered as number,maxCancellationBps:p.maxCancellationBps as number,
   maxLateBps:p.maxLateBps as number,minimumSampleMet:sample,cancellationThresholdMet:cancellationPass,
   lateBps:null,lateEvidenceAvailable:false as const,sourceCompletenessVerified:false as const,
   status:!sample?'insufficient_sample' as const:!cancellationPass?'cancellation_threshold_failed' as const:'awaiting_verified_timing' as const,
   badgeAwarded:false as const,commercialReady:false as const});
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
