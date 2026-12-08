/** Bounded, durable, host-driven LAB cycle. Never starts automatically. */
import {randomUUID} from 'node:crypto';
import {whatsappTx} from './db.ts';
import {quarantineStaleCatalogSync,reconcileCatalogPage,simulateOneCatalogSync,type MetaSyncConfig,type CatalogLabTransport} from './meta-sync.ts';
import type {OfferRef} from './food-catalog.ts';
export async function runCatalogCycleLab(config:MetaSyncConfig,input:{
 candidates:readonly OfferRef[],transport:CatalogLabTransport,maxSends?:number,intervalSeconds?:number
}){
 const max=input.maxSends??10,interval=input.intervalSeconds??60;
 if(!Array.isArray(input.candidates)||input.candidates.length>50||!Number.isSafeInteger(max)||max<1||max>30||
 !Number.isSafeInteger(interval)||interval<10||interval>3600||typeof input.transport!=='function')throw Error('M12_CYCLE_INVALID');
 const lease=randomUUID();
 const page=await whatsappTx(config,async c=>{
  await c.query('INSERT INTO tala_whatsapp_v2.meta_sync_cycles(catalog_id) VALUES($1) ON CONFLICT DO NOTHING',[config.catalogId]);
  const r=await c.query<{after_sku:string|null}>("UPDATE tala_whatsapp_v2.meta_sync_cycles SET lease_id=$2,lease_until=clock_timestamp()+interval '10 minutes' WHERE catalog_id=$1 AND next_run_at<=clock_timestamp() AND (lease_id IS NULL OR lease_until<=clock_timestamp()) RETURNING after_sku",[config.catalogId,lease]);
  return r.rows[0]??null;
 });
 if(!page)return {state:'not_due' as const};
 try{
  const quarantined=await quarantineStaleCatalogSync(config);
  const reconciled=await reconcileCatalogPage(config,{candidates:input.candidates,...(page.after_sku?{after:page.after_sku}:{})});
  const sends={simulated:0,uncertain:0};
  for(let i=0;i<max;i++){
   const owned=await whatsappTx(config,async c=>(await c.query("SELECT 1 FROM tala_whatsapp_v2.meta_sync_cycles WHERE catalog_id=$1 AND lease_id=$2 AND lease_until>clock_timestamp()",[config.catalogId,lease])).rowCount===1);
   if(!owned)throw Error('M12_CYCLE_LEASE_LOST');
   const status=await simulateOneCatalogSync(config,input.transport);
   if(status==='empty')break;
   sends[status]++;
  }
  const committed=await whatsappTx(config,async c=>(await c.query("UPDATE tala_whatsapp_v2.meta_sync_cycles SET lease_id=NULL,lease_until=NULL,after_sku=$3,next_run_at=clock_timestamp()+($4::int*interval '1 second'),completed_pages=completed_pages+1 WHERE catalog_id=$1 AND lease_id=$2 AND lease_until>clock_timestamp()",[config.catalogId,lease,reconciled.nextAfter,interval])).rowCount===1);
  if(!committed)throw Error('M12_CYCLE_LEASE_LOST');
  return {state:'completed' as const,quarantined,reconciled,sends};
 }catch(e){
  // Retry next page from original cursor; individual claims remain durable.
  await whatsappTx(config,async c=>{await c.query("UPDATE tala_whatsapp_v2.meta_sync_cycles SET lease_id=NULL,lease_until=NULL,next_run_at=clock_timestamp()+interval '60 seconds' WHERE catalog_id=$1 AND lease_id=$2",[config.catalogId,lease]);}).catch(()=>{});
  throw e;
 }
}
