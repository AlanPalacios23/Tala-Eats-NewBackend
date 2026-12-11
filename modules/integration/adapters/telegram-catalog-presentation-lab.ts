/** Presentation-only enrichment of existing M6 offer and verified primary photo.
 * Never store image bytes in Telegram session state, accept external URLs, or
 * use presentation data in a checkout fingerprint. Host-owned local storage. */
import type {Pool} from 'pg';
import {open,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve,sep,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import type {FoodCatalogPort,FoodOffer} from '../../../src/modules/whatsapp/food-catalog.ts';
const MAX=128*1024;
type Photo={object_key:string;content_sha256:string;content_type:string};
const mimeByExt:Record<string,string>={png:'image/png',jpeg:'image/jpeg',webp:'image/webp'};
export async function createLocalCatalogPhotoReader(root:string){
 if(!isAbsolute(root)||root==='/'||root.length>400)throw Error('TELEGRAM_MEDIA_ROOT_INVALID');
 const canonical=await realpath(root);if(canonical!==resolve(root))throw Error('TELEGRAM_MEDIA_ROOT_INVALID');
 return async(photo:Photo):Promise<string|null>=>{
  if(!/^m6\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(png|jpeg|webp)$/.test(photo.object_key)||!(/^[a-f0-9]{64}$/.test(photo.content_sha256))||mimeByExt[photo.object_key.split('.').at(-1)!]!==photo.content_type)return null;
  try{
   const path=resolve(canonical,photo.object_key);
   if(!path.startsWith(canonical+sep)||await realpath(path)!==path)return null;
   const f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
   try{
    const stat=await f.stat();if(!stat.isFile()||stat.size<12||stat.size>MAX)return null;
    const bytes=Buffer.alloc(stat.size),result=await f.read(bytes,0,bytes.length,0);
    if(result.bytesRead!==bytes.length||(await f.stat()).size!==bytes.length||createHash('sha256').update(bytes).digest('hex')!==photo.content_sha256)return null;
    const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217,webp=bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
    if(!(photo.content_type==='image/png'?png:photo.content_type==='image/jpeg'?jpeg:webp))return null;
    return 'data:'+photo.content_type+';base64,'+bytes.toString('base64');
   }finally{await f.close();}
  }catch{return null;}
 };
}
export function createTelegramCatalogPresentationLab(pool:Pool,port:FoodCatalogPort,photoReader?:Awaited<ReturnType<typeof createLocalCatalogPhotoReader>>){
 return async(expected:FoodOffer)=>{
  if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')return null;
  const db=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(db?.db!=='tala_restaurants_v2_test'||db.local!==true)return null;
  const same=(fresh:FoodOffer|null)=>Boolean(fresh&&fresh.storeId===expected.storeId&&fresh.branchId===expected.branchId&&fresh.variantId===expected.variantId&&fresh.version===expected.version&&fresh.priceMinor===expected.priceMinor&&fresh.name===expected.name&&fresh.label===expected.label&&fresh.storeName===expected.storeName&&fresh.branchName===expected.branchName);
  if(!same(await port.read(expected)))return null;
  const query=async()=>(await pool.query<{category:string;description:string;product_id:string;product_version:number;object_key:string|null;content_sha256:string|null;content_type:string|null}>(`SELECT p.category,p.description,p.id AS product_id,p.version AS product_version,ph.object_key,ph.content_sha256,ph.content_type FROM tala_restaurants_v2.variants v JOIN tala_restaurants_v2.products p ON p.id=v.product_id AND p.store_id=v.store_id LEFT JOIN tala_restaurants_v2.product_photos ph ON ph.product_id=p.id AND ph.store_id=p.store_id AND ph.status='ready' AND ph.is_primary WHERE v.id=$1 AND v.store_id=$2 AND v.version=$3 AND v.is_active AND p.is_active AND p.archived_at IS NULL`,[expected.variantId,expected.storeId,expected.version])).rows[0];
  const row=await query();if(!row)return null;
  const photo=photoReader&&process.env.TALA_TELEGRAM_MEDIA_APPROVAL==='I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY'&&row.object_key?.startsWith('m6/'+expected.storeId+'/'+row.product_id+'/')&&row.content_sha256&&row.content_type?await photoReader({object_key:row.object_key,content_sha256:row.content_sha256,content_type:row.content_type}):null;
  const current=await query();if(!current||JSON.stringify(current)!==JSON.stringify(row)||!same(await port.read(expected)))return null;
  return {category:row.category,description:row.description,...(photo?{photo}: {})};
 };
}
