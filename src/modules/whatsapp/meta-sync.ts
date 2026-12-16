/** Explicit host-driven staging queue; no external transport or automatic publishing. */
import {randomUUID} from 'node:crypto';
import {whatsappTx,type WhatsAppLabConfig} from './db.ts';
import {catalogDigest,metaUpsertRequest,projectMetaProduct,retailerId,type CatalogAsset,type MetaProduct} from './meta-catalog.ts';
import type {OfferRef} from './food-catalog.ts';
export type MetaSyncConfig=WhatsAppLabConfig&{catalogId:string,assetOrigin:string,
 // Trusted internal host checks merchant approval and verified assets.
 approvedAsset:(ref:OfferRef)=>Promise<CatalogAsset|null>};
type Request=ReturnType<typeof metaUpsertRequest>;
export type CatalogLabTransport=(request:Request)=>Promise<{id:string}>;
function gate(config:MetaSyncConfig){
 if(!/^[0-9]{8,20}$/.test(config.catalogId)||typeof config.approvedAsset!=='function'||!config.foodCatalog)
  throw Error('M12_META_CONFIG_INVALID');
}
export async function stageCatalogItem(config:MetaSyncConfig,ref:OfferRef){
 gate(config);
 const id=retailerId(ref);
 return whatsappTx(config,async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,1250))',[config.catalogId+'|'+id]);
  const r=await c.query<{desired:MetaProduct,desired_digest:string,state:string}>(
   'SELECT desired,desired_digest,state FROM tala_whatsapp_v2.meta_catalog_items WHERE catalog_id=$1 AND retailer_id=$2 FOR UPDATE',[config.catalogId,id]);
  const prior=r.rows[0];
  if(prior?.state==='sending'||prior?.state==='uncertain')return 'blocked' as const;
  const asset=await config.approvedAsset(ref);
  const offer=asset?await config.foodCatalog!.read(ref):null;
  const product=offer&&asset?projectMetaProduct(offer,asset,config.assetOrigin):
   prior?{...prior.desired,availability:'out of stock' as const}:null;
  if(!product)return 'not_eligible' as const;
  if(product.retailer_id!==id)throw Error('M12_META_REF_MISMATCH');
  const digest=catalogDigest(product);
  if(prior?.desired_digest===digest)return 'unchanged' as const;
  await c.query("INSERT INTO tala_whatsapp_v2.meta_catalog_items(catalog_id,retailer_id,store_id,branch_id,variant_id,desired,desired_digest,state) VALUES($1,$2,$3::uuid,$4::uuid,$5::uuid,$6::jsonb,$7,'pending') ON CONFLICT(catalog_id,retailer_id) DO UPDATE SET desired=excluded.desired,desired_digest=excluded.desired_digest,state='pending',claim_id=NULL,claimed_at=NULL,updated_at=clock_timestamp()",
   [config.catalogId,id,ref.storeId,ref.branchId,ref.variantId,JSON.stringify(product),digest]);
  return 'pending' as const;
 });
}
export async function simulateOneCatalogSync(config:MetaSyncConfig,transport:CatalogLabTransport){
 gate(config);
 const claimed=await whatsappTx(config,async c=>{
  const result=await c.query<{retailer_id:string,desired:MetaProduct,desired_digest:string,store_id:string,branch_id:string,variant_id:string}>(
   "SELECT retailer_id,desired,desired_digest,store_id,branch_id,variant_id FROM tala_whatsapp_v2.meta_catalog_items WHERE catalog_id=$1 AND state='pending' ORDER BY updated_at,retailer_id LIMIT 1 FOR UPDATE SKIP LOCKED",[config.catalogId]);
  const row=result.rows[0];if(!row)return null;
  if(catalogDigest(row.desired)!==row.desired_digest)throw Error('M12_META_DIGEST_MISMATCH');
  const ref={storeId:row.store_id,branchId:row.branch_id,variantId:row.variant_id};
  const asset=await config.approvedAsset(ref);
  const offer=asset?await config.foodCatalog!.read(ref):null;
  const current=offer&&asset?projectMetaProduct(offer,asset,config.assetOrigin):{...row.desired,availability:'out of stock' as const};
  if(current.retailer_id!==row.retailer_id)throw Error('M12_META_REF_MISMATCH');
  row.desired=current;row.desired_digest=catalogDigest(current);
  const claim=randomUUID();
  const request=metaUpsertRequest(config.catalogId,config.graphVersion,row.desired);
  await c.query("UPDATE tala_whatsapp_v2.meta_catalog_items SET state='sending',claim_id=$3,claimed_at=clock_timestamp(),desired=$4::jsonb,desired_digest=$5 WHERE catalog_id=$1 AND retailer_id=$2",[config.catalogId,row.retailer_id,claim,JSON.stringify(row.desired),row.desired_digest]);
  return {row,claim,request};
 });
 if(!claimed)return 'empty' as const;
 let ok=false;
 try{const result=await transport(claimed.request);ok=typeof result?.id==='string'&&/^[0-9]{8,20}$/.test(result.id);}catch{/* Never auto-repeat uncertain provider outcomes. */}
 return whatsappTx(config,async c=>{
  const r=await c.query("UPDATE tala_whatsapp_v2.meta_catalog_items SET state=$4,simulated_digest=CASE WHEN $4='simulated' THEN desired_digest ELSE simulated_digest END,updated_at=clock_timestamp() WHERE catalog_id=$1 AND retailer_id=$2 AND claim_id=$3 AND state='sending' AND desired_digest=$5",
   [config.catalogId,claimed.row.retailer_id,claimed.claim,ok?'simulated':'uncertain',claimed.row.desired_digest]);
  return ok&&r.rowCount===1?'simulated' as const:'uncertain' as const;
 });
}
export async function quarantineStaleCatalogSync(config:MetaSyncConfig){
 gate(config);
 return whatsappTx(config,async c=>(await c.query("UPDATE tala_whatsapp_v2.meta_catalog_items SET state='uncertain',updated_at=clock_timestamp() WHERE catalog_id=$1 AND state='sending' AND claimed_at<clock_timestamp()-interval '5 minutes'",[config.catalogId])).rowCount??0);
}

/** Bounded sweep: host passes approved inventory pages; existing SKUs are
 * independently revisited to catch withdrawals. No timer or external I/O. */
export async function reconcileCatalogPage(config:MetaSyncConfig,input:{candidates:readonly OfferRef[],after?:string}){
 gate(config);
 if(input.candidates.length>50||(input.after!==undefined&&!/^te-food-[a-f0-9]{40}$/.test(input.after)))throw Error('M12_META_PAGE_INVALID');
 const page=await whatsappTx(config,async c=>(await c.query<{store_id:string,branch_id:string,variant_id:string,retailer_id:string}>(
  "SELECT store_id,branch_id,variant_id,retailer_id FROM tala_whatsapp_v2.meta_catalog_items WHERE catalog_id=$1 AND retailer_id>$2 ORDER BY retailer_id LIMIT 51",[config.catalogId,input.after??''])).rows);
 const all=new Map<string,OfferRef>();
 for(const x of input.candidates)all.set(retailerId(x),x);
 for(const x of page.slice(0,50))all.set(x.retailer_id,{storeId:x.store_id,branchId:x.branch_id,variantId:x.variant_id});
 const counts={pending:0,unchanged:0,not_eligible:0,blocked:0};
 for(const ref of all.values())counts[await stageCatalogItem(config,ref)]++;
 return {counts,nextAfter:page.length>50?page[49]!.retailer_id:null};
}

/** Simulated read-back can resolve uncertainty only with exact evidence.
 * The caller is a trusted host adapter, not a client or webhook body.
 * Missing/mismatched records never permit a blind retry. */
export async function reconcileSimulatedReadback(config:MetaSyncConfig,sku:string,read:(catalogId:string,sku:string)=>Promise<MetaProduct|null>){
 gate(config);
 if(!/^te-food-[a-f0-9]{40}$/.test(sku))throw Error('M12_META_REF_INVALID');
 const previous=await whatsappTx(config,async c=>(await c.query<{desired_digest:string,state:string,claim_id:string}>(
  "SELECT desired_digest,state,claim_id FROM tala_whatsapp_v2.meta_catalog_items WHERE catalog_id=$1 AND retailer_id=$2 AND state IN ('uncertain','simulated')",[config.catalogId,sku])).rows[0]);
 if(!previous)return 'not_eligible' as const;
 const observed=await read(config.catalogId,sku);
 const matches=!!observed&&observed.retailer_id===sku&&catalogDigest(observed)===previous.desired_digest;
 return whatsappTx(config,async c=>{
  const r=await c.query("UPDATE tala_whatsapp_v2.meta_catalog_items SET state=$6,simulated_digest=CASE WHEN $6='simulated' THEN desired_digest ELSE NULL END,updated_at=clock_timestamp() WHERE catalog_id=$1 AND retailer_id=$2 AND desired_digest=$3 AND state=$4 AND claim_id=$5::uuid",
   [config.catalogId,sku,previous.desired_digest,previous.state,previous.claim_id,matches?'simulated':'uncertain']);
  return r.rowCount!==1?'changed' as const:matches?'matched' as const:'uncertain' as const;
 });
}
