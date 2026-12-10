import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const manifest=JSON.parse(readFileSync(new URL('../release/core-v2-unified-integration.json',import.meta.url),'utf8'));
const files=readdirSync(new URL('../modules/integration/migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort();
test('unified LAB has one ordered migration series and preserves Telegram migrations',()=>{
 const ids=files.map(x=>Number(x.split('_')[0]));
 assert.deepEqual(ids,Array.from({length:35},(_,i)=>i+1));
 assert.equal(files.filter(x=>x.includes('_telegram_')).length,7);
 assert.ok(files.includes('032_telegram_custom_checkout_reviews_lab.sql'));
 assert.ok(files.includes('033_crece_coupon_application_lab.sql'));
 assert.ok(files.includes('034_crece_coupon_consumption_lab.sql'));
 assert.ok(files.includes('035_crece_sponsored_directory_lab.sql'));
 assert.equal(Object.keys(manifest.integrated.migrationMap).length,14);
 for(const [oldPath,newPath] of Object.entries(manifest.integrated.migrationMap)){
  assert.equal(Number(newPath.split('/').at(-1).split('_')[0]),Number(oldPath.split('/').at(-1).split('_')[0])+5);
  const sql=readFileSync(new URL('../'+newPath,import.meta.url));
  assert.ok(sql.length>0);
 }
});
test('unification cannot imply commercial approval',()=>{
 assert.equal(manifest.commercialActivation,false);
 assert.equal(manifest.stage,'partial_lab');
 assert.equal(manifest.restrictions.commercialReady,false);
 assert.equal(manifest.restrictions.livePayment,false);
 assert.ok(manifest.pending.length>=1);
 const crece=JSON.parse(readFileSync(new URL('../release/crece-commercial-certification.json',import.meta.url),'utf8'));
 assert.equal(crece.benefits.length,27);assert.ok(crece.benefits.every(b=>b.status==='blocked'));
});
