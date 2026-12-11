/** Host-owned, isolated M6 photo ingestion. The actor is a trusted M6
 * identity resolved by the host, never an actor ID supplied by a public client.
 * Strict RGB/RGBA PNG only; actual bounded decoding and metadata-free encoding. */
import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {mkdir,open,realpath,lstat,link,unlink} from 'node:fs/promises';
import {isAbsolute,resolve,join,dirname} from 'node:path';
import {crc32,inflateSync,deflateSync} from 'node:zlib';
import type {Pool} from 'pg';
import {uuid,type Actor} from '../../restaurants/src/domain.js';
import {listProductPhotos,prepareProductPhoto,verifyProductPhoto,selectPrimaryPhoto} from '../../restaurants/src/media.js';
import {createLocalCatalogPhotoReader} from './telegram-catalog-presentation-lab.js';
const MAX=128*1024,signature=Buffer.from([137,80,78,71,13,10,26,10]);
const fail=(code:string):never=>{throw Error('TELEGRAM_PHOTO_UPLOAD_'+code);};
function guard(){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_PHOTO_UPLOAD_APPROVAL!=='I_APPROVE_SYNTHETIC_LOCAL_M6_PNG_UPLOAD_ONLY'||process.env.TALA_TELEGRAM_MEDIA_APPROVAL!=='I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY')fail('DISABLED');
}
function chunk(type:string,data:Buffer){
 const head=Buffer.alloc(8);head.writeUInt32BE(data.length);head.write(type,4,'ascii');
 const tail=Buffer.alloc(4);tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4),data])));
 return Buffer.concat([head,data,tail]);
}
const paeth=(a:number,b:number,c:number)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
export function normalizeCatalogPng(bytes:Buffer){
 if(!Buffer.isBuffer(bytes)||bytes.length<57||bytes.length>MAX||!bytes.subarray(0,8).equals(signature))return fail('IMAGE_INVALID');
 let at=8,header:Buffer|undefined,ended=false;const parts:Buffer[]=[],colorChunks=new Set<string>();
 while(at<bytes.length){
  if(at+12>bytes.length)return fail('IMAGE_INVALID');
  const n=bytes.readUInt32BE(at),end=at+n+12;if(n>MAX||end>bytes.length)return fail('IMAGE_INVALID');
  const type=bytes.toString('ascii',at+4,at+8),data=bytes.subarray(at+8,at+8+n);
  if(crc32(bytes.subarray(at+4,at+8+n))!==bytes.readUInt32BE(at+8+n))return fail('IMAGE_INVALID');
  if(type==='IHDR'){if(header||at!==8||n!==13)return fail('IMAGE_INVALID');header=Buffer.from(data);}
  else if(type==='IDAT'){if(!header||ended||n===0||parts.length>=64)return fail('IMAGE_INVALID');parts.push(data);}
  else if(type==='IEND'){if(!header||!parts.length||n!==0||end!==bytes.length)return fail('IMAGE_INVALID');ended=true;}
  else if(['sRGB','gAMA','cHRM','pHYs'].includes(type)){
   const size=type==='sRGB'?1:type==='gAMA'?4:type==='cHRM'?32:9;
   if(!header||parts.length||colorChunks.has(type)||n!==size||type==='sRGB'&&data[0]!>3||type==='pHYs'&&data[8]!>1||type==='gAMA'&&data.readUInt32BE(0)===0)return fail('IMAGE_INVALID');
   colorChunks.add(type); // Safe fixed-size color/density hints are stripped.
  }
  else return fail('IMAGE_FORMAT_UNSUPPORTED'); // No text, EXIF, compressed profiles, animation, palette or hidden payload.
  at=end;
 }
 if(!header||!ended)return fail('IMAGE_INVALID');
 const width=header.readUInt32BE(0),height=header.readUInt32BE(4),channels=header[9]===2?3:header[9]===6?4:0;
 if(width<1||height<1||width>1024||height>1024||!channels||header[8]!==8||header[10]!==0||header[11]!==0||header[12]!==0)return fail('IMAGE_FORMAT_UNSUPPORTED');
 const stride=width*channels,expected=(stride+1)*height;
 let raw:Buffer;
 try{const input=Buffer.concat(parts);const result=inflateSync(input,{maxOutputLength:expected,info:true}) as unknown as {buffer:Buffer;engine:{bytesWritten:number}};if(result.engine.bytesWritten!==input.length)return fail('IMAGE_INVALID');raw=result.buffer;}catch{return fail('IMAGE_INVALID');}
 if(raw.length!==expected)return fail('IMAGE_INVALID');
 // Decode every filter and then serialize canonical unfiltered scanlines.
 const pixels=Buffer.alloc(stride*height),clean=Buffer.alloc(expected);
 for(let y=0;y<height;y++){
  const filter=raw[y*(stride+1)]!;if(filter>4)return fail('IMAGE_INVALID');
  for(let x=0;x<stride;x++){
   const i=y*stride+x,a=x>=channels?pixels[i-channels]!:0,b=y?pixels[i-stride]!:0,c=y&&x>=channels?pixels[i-stride-channels]!:0;
   pixels[i]=(raw[y*(stride+1)+1+x]!+(filter===0?0:filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):paeth(a,b,c)))&255;
  }
  pixels.copy(clean,y*(stride+1)+1,y*stride,(y+1)*stride);
 }
 const normalized=Buffer.concat([signature,chunk('IHDR',header),chunk('IDAT',deflateSync(clean,{level:9})),chunk('IEND',Buffer.alloc(0))]);
 if(normalized.length>MAX)return fail('IMAGE_TOO_LARGE');
 return {bytes:normalized,width,height,sha256:createHash('sha256').update(normalized).digest('hex')};
}
export async function createTelegramCatalogPhotoUploadLab(pool:Pool,root:string){
 guard();
 if(!isAbsolute(root)||root==='/'||root.length>400||await realpath(root)!==resolve(root))return fail('ROOT_INVALID');
 const canonical=resolve(root),rootStat=await lstat(canonical);
 // This directory must be exclusively writable by the host service account.
 if(!rootStat.isDirectory()||(rootStat.mode&0o077)!==0||rootStat.uid!==process.getuid?.())return fail('ROOT_INVALID');
 const reader=await createLocalCatalogPhotoReader(canonical);
 async function folder(parts:string[]){
  let p=canonical;
  for(const part of parts){p=join(p,part);try{await mkdir(p,{mode:0o700});}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
   const s=await lstat(p);if(!s.isDirectory()||s.uid!==rootStat.uid||(s.mode&0o077)!==0||await realpath(p)!==p)return fail('ROOT_INVALID');}
  return p;
 }
 return async(actor:Actor,input:{storeId:string;productId:string;contentType:string;bytes:Buffer;makePrimary:boolean})=>{
  guard();const storeId=uuid(input.storeId),productId=uuid(input.productId),actorId=uuid(actor.actorId);
  if(input.contentType!=='image/png'||typeof input.makePrimary!=='boolean')return fail('IMAGE_FORMAT_UNSUPPORTED');
  const d=(await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.name!=='tala_restaurants_v2_test'||d.local!==true)return fail('DB_ONLY');
  // Permission check precedes decoding or file writes.
  await listProductPhotos(pool,{actorId},{storeId,productId});
  const photo=normalizeCatalogPng(input.bytes),c=await pool.connect(),lock='m6-photo-upload:'+storeId+':'+productId;
  try{
   await c.query('SELECT pg_advisory_lock(hashtextextended($1,7821))',[lock]);
   await listProductPhotos(pool,{actorId},{storeId,productId});
   const prior=(await c.query<{id:string;object_key:string;status:string}>("SELECT id,object_key,status FROM tala_restaurants_v2.product_photos WHERE store_id=$1 AND product_id=$2 AND content_sha256=$3 AND content_type='image/png' AND status IN ('pending','ready') ORDER BY created_at LIMIT 1",[storeId,productId,photo.sha256])).rows[0];
   const p=prior?{id:prior.id,objectKey:prior.object_key,status:prior.status}:await prepareProductPhoto(pool,{actorId},{storeId,productId,sha256:photo.sha256,contentType:'image/png'});
   if(!p.objectKey.startsWith('m6/'+storeId+'/'+productId+'/')||!(/^m6\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.png$/.test(p.objectKey)))return fail('OBJECT_INVALID');
   const path=resolve(canonical,p.objectKey);
   await folder(['m6',storeId,productId]);
   const proof={object_key:p.objectKey,content_sha256:photo.sha256,content_type:'image/png'};
   if(!await reader(proof)){
    if(p.status==='ready')return fail('OBJECT_CORRUPT');
    // Publish atomically with no overwrite. A pending row is retryable after
    // a crash; never remove a final object on an uncertain metadata commit.
    const temp=join(dirname(path),'.upload-'+randomUUID());
    try{
     const h=await open(temp,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);
     try{await h.writeFile(photo.bytes);await h.sync();}finally{await h.close();}
     try{await link(temp,path);}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
    }finally{await unlink(temp).catch(()=>{});}
   }
   if(!await reader(proof))return fail('OBJECT_CORRUPT');
   if(p.status==='pending')await verifyProductPhoto(pool,{storeId,photoId:p.id,verify:async actual=>{
    if(actual.objectKey!==p.objectKey||actual.sha256!==photo.sha256||actual.contentType!=='image/png')return false;
    const data=await reader(proof);if(!data)return false;
    const actualBytes=Buffer.from(data.split(',')[1]!,'base64');
    return normalizeCatalogPng(actualBytes).sha256===photo.sha256;
   }});
   if(input.makePrimary)await selectPrimaryPhoto(pool,{actorId},{storeId,productId,photoId:p.id});
   const final=(await listProductPhotos(pool,{actorId},{storeId,productId})).find(x=>x.id===p.id);
   if(!final||final.status!=='ready')return fail('OBJECT_NOT_READY');
   return {photoId:p.id,status:'ready' as const,primary:final.is_primary===true,width:photo.width,height:photo.height,replayed:Boolean(prior),testOnly:true as const,commercialReady:false as const};
  }finally{try{await c.query('SELECT pg_advisory_unlock(hashtextextended($1,7821))',[lock]);}finally{c.release();}}
 };
}
