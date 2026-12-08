import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {retailerId,projectMetaProduct,catalogDigest,metaUpsertRequest} from '../src/modules/whatsapp/meta-catalog.ts';
import {stageCatalogItem,simulateOneCatalogSync,quarantineStaleCatalogSync,reconcileCatalogPage,reconcileSimulatedReadback} from '../src/modules/whatsapp/meta-sync.ts';
import {runCatalogCycleLab} from '../src/modules/whatsapp/meta-cycle.ts';
const origin='https://catalog.example.test';
const ref={storeId:randomUUID(),branchId:randomUUID(),variantId:randomUUID()};
const offer={...ref,storeName:'Restaurante de prueba',branchName:'Centro',name:'Tacos',label:'Orden',priceMinor:'25000',version:1,stock:5,tracked:true};
const asset={imageUrl:origin+'/images/test.webp',productUrl:origin+'/food/test',description:'Orden de tacos',brand:'Restaurante de prueba'};
test('M12 Meta projection uses stable branch SKU, integer MXN, trusted URLs and staging visibility',()=>{
 const item=projectMetaProduct(offer,asset,origin);
 assert.equal(item.price,25000);assert.equal(item.currency,'MXN');assert.equal(item.visibility,'staging');
 assert.equal(item.retailer_id,retailerId(ref));
 assert.equal(retailerId({...ref,variantId:ref.variantId.toUpperCase()}),item.retailer_id);
 assert.notEqual(retailerId({...ref,branchId:randomUUID()}),item.retailer_id);
 assert.equal(projectMetaProduct({...offer,stock:0},asset,origin).availability,'out of stock');
 assert.equal(catalogDigest(item),catalogDigest(Object.fromEntries(Object.entries(item).reverse())));
 assert.throws(()=>projectMetaProduct({...offer,priceMinor:'25.00'},asset,origin));
 assert.throws(()=>projectMetaProduct(offer,{...asset,imageUrl:'https://elsewhere.example.test/a'},origin));
 assert.throws(()=>projectMetaProduct(offer,{...asset,imageUrl:origin+'/a?secret=x'},origin));
 const req=metaUpsertRequest('12345678901','v25.0',item);
 assert.equal(req.url,'https://graph.facebook.com/v25.0/12345678901/products');
 assert.equal(req.body.allow_upsert,true);
 assert.throws(()=>metaUpsertRequest('12345678901','v25.0',{...item,visibility:'published'}));
});
const dbUrl=process.env.PG_CI_URL??'';
test('M12 catalog durable simulated sync: approval, update, no duplicates, withdrawal, uncertainty and crash',{skip:!/\/tala_core_v2_test$/.test(dbUrl),timeout:90000},async()=>{
 const pool=new pg.Pool({connectionString:dbUrl,max:8});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'];
 const before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 let approved=false,current=offer;
 const config={pool,inboxKey:randomBytes(32),phoneNumberId:'12345678902',graphVersion:'v25.0',
 allowedSenders:['5212345678901'],catalogId:'12345678901',assetOrigin:origin,
 approvedAsset:async()=>approved?asset:null,
 foodCatalog:{discover:async()=>[],search:async()=>[],read:async()=>current}};
 const calls=[];
 const transport=async request=>{calls.push(request);return {id:'12345678903'}};
 try{
  assert.equal(await stageCatalogItem(config,ref),'not_eligible');
  approved=true;
  assert.equal(await stageCatalogItem(config,ref),'pending');
  assert.equal(await stageCatalogItem(config,ref),'unchanged');
  const results=await Promise.all(Array.from({length:6},()=>simulateOneCatalogSync(config,transport)));
  assert.equal(results.filter(x=>x==='simulated').length,1);
  assert.equal(calls.length,1);
  current={...offer,priceMinor:'26000',version:2};
  assert.equal(await stageCatalogItem(config,ref),'pending');
  assert.equal(await simulateOneCatalogSync(config,transport),'simulated');
  assert.equal(calls[1].body.price,26000);
  assert.equal(calls[1].body.retailer_id,calls[0].body.retailer_id);
  approved=false;
  assert.equal((await reconcileCatalogPage(config,{candidates:[]})).counts.pending,1);
  assert.equal(await simulateOneCatalogSync(config,transport),'simulated');
  assert.equal(calls[2].body.availability,'out of stock');
  approved=true;
  assert.equal(await stageCatalogItem(config,ref),'pending');
  assert.equal(await simulateOneCatalogSync(config,async()=>{throw Error('simulated timeout')}),'uncertain');
  assert.equal(await stageCatalogItem(config,ref),'blocked');
  assert.equal(await simulateOneCatalogSync(config,transport),'empty');
  const row=await pool.query('SELECT count(*)::int AS n FROM tala_whatsapp_v2.meta_catalog_items WHERE catalog_id=$1',[config.catalogId]);
  assert.equal(row.rows[0].n,1);
  // Simulate a different catalog with an interrupted claim.
  const other={...config,catalogId:'12345678904'};
  assert.equal(await stageCatalogItem(other,ref),'pending');
  await pool.query("UPDATE tala_whatsapp_v2.meta_catalog_items SET state='sending',claim_id=gen_random_uuid(),claimed_at=clock_timestamp()-interval '6 minutes' WHERE catalog_id=$1",[other.catalogId]);
  assert.equal(await quarantineStaleCatalogSync(other),1);
  assert.equal(await simulateOneCatalogSync(other,transport),'empty');
 }finally{await pool.end();keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});}
});

test('M12 reconciliation bounds and checks candidates without duplicating desired items',{skip:!/\/tala_core_v2_test$/.test(dbUrl),timeout:30000},async()=>{
 const pool=new pg.Pool({connectionString:dbUrl,max:4});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'],before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 const config={pool,inboxKey:randomBytes(32),phoneNumberId:'12345678902',graphVersion:'v25.0',allowedSenders:['5212345678901'],
 catalogId:'12345678905',assetOrigin:origin,approvedAsset:async()=>asset,foodCatalog:{discover:async()=>[],search:async()=>[],read:async()=>offer}};
 try{
  assert.equal((await reconcileCatalogPage(config,{candidates:[ref,ref]})).counts.pending,1);
  assert.equal((await reconcileCatalogPage(config,{candidates:[ref]})).counts.unchanged,1);
  await assert.rejects(reconcileCatalogPage(config,{candidates:Array(51).fill(ref)}),/M12_META_PAGE_INVALID/);
  await assert.rejects(reconcileCatalogPage(config,{candidates:[],after:'invalid'}),/M12_META_PAGE_INVALID/);
 }finally{await pool.end();keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});}
});

test('M12 cycle lease, due interval, fresh source before send and exact simulated readback',{skip:!/\/tala_core_v2_test$/.test(dbUrl),timeout:90000},async()=>{
 const pool=new pg.Pool({connectionString:dbUrl,max:8});
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED'];
 const before=keys.map(k=>process.env[k]);
 process.env.NODE_ENV='test';process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
 let current={...offer},approved=true;
 const config={pool,inboxKey:randomBytes(32),phoneNumberId:'12345678902',graphVersion:'v25.0',allowedSenders:['5212345678901'],catalogId:'12345678906',assetOrigin:origin,
 approvedAsset:async()=>approved?asset:null,foodCatalog:{discover:async()=>[],search:async()=>[],read:async()=>current}};
 const calls=[],transport=async request=>{calls.push(request.body);return {id:'12345678903'}};
 const sku=retailerId(ref);
 try{
  const cycles=await Promise.all(Array.from({length:4},()=>runCatalogCycleLab(config,{candidates:[ref],transport,intervalSeconds:10})));
  assert.equal(cycles.filter(x=>x.state==='completed').length,1);
  assert.equal(calls.length,1);
  assert.equal((await runCatalogCycleLab(config,{candidates:[ref],transport})).state,'not_due');
  current={...offer,priceMinor:'26000',version:2};
  await stageCatalogItem(config,ref);
  current={...current,priceMinor:'27000',version:3};
  assert.equal(await simulateOneCatalogSync(config,transport),'simulated');
  assert.equal(calls.at(-1).price,27000);
  assert.equal(await reconcileSimulatedReadback(config,sku,async()=>null),'uncertain');
  assert.equal(await stageCatalogItem(config,ref),'blocked');
  assert.equal(await reconcileSimulatedReadback(config,sku,async()=>({...calls.at(-1),price:26000})),'uncertain');
  assert.equal(await reconcileSimulatedReadback(config,sku,async()=>calls.at(-1)),'matched');
  approved=false;
  await pool.query("UPDATE tala_whatsapp_v2.meta_sync_cycles SET next_run_at=clock_timestamp()-interval '1 second' WHERE catalog_id=$1",[config.catalogId]);
  const sweep=await runCatalogCycleLab(config,{candidates:[],transport});
  assert.equal(sweep.state,'completed');
  assert.equal(calls.at(-1).availability,'out of stock');
  const checkpoint=await pool.query("SELECT lease_id,completed_pages::int AS n FROM tala_whatsapp_v2.meta_sync_cycles WHERE catalog_id=$1",[config.catalogId]);
  assert.deepEqual(checkpoint.rows,[{lease_id:null,n:2}]);
 }finally{await pool.end();keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i]});}
});
