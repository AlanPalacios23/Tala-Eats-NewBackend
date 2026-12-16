/** Optional private XYZ PNG street map from a host-owned OSM tile service.
 * No public tile requests, no remote redirects, no raw tile coordinates in UI.
 */
import {projectRouteDiagram} from './route-diagram-lab.js';
export type StreetRouteMap={kind:'street_route';points:ReadonlyArray<readonly [number,number]>;tiles:ReadonlyArray<{x:number;y:number;size:number;data:string}>;attribution:'© OpenStreetMap contributors'};
const png=Buffer.from([137,80,78,71,13,10,26,10]);
const project=([lon,lat]:readonly [number,number],z:number)=>{
 const n=2**z,s=Math.sin(lat*Math.PI/180);
 return [(lon+180)/360*n,(.5-Math.log((1+s)/(1-s))/(4*Math.PI))*n] as const;
};
export function createPrivateStreetMapLab(port:number){
 if(!Number.isSafeInteger(port)||port<1024||port>65535)throw Error('M11_TILE_CONFIG_INVALID');
 return async(geometry:ReadonlyArray<readonly [number,number]>):Promise<StreetRouteMap|null>=>{
  if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_LOCAL_TILE_APPROVAL!=='I_APPROVE_PRIVATE_OSM_TILE_PREVIEW_ONLY'||!projectRouteDiagram(geometry)||geometry.some(p=>Math.abs(p[1])>85))return null;
  for(let z=16;z>=10;z--){
   const pts=geometry.map(p=>project(p,z));
   const x0=Math.floor(Math.min(...pts.map(p=>p[0]))-.08),x1=Math.floor(Math.max(...pts.map(p=>p[0]))+.08),y0=Math.floor(Math.min(...pts.map(p=>p[1]))-.08),y1=Math.floor(Math.max(...pts.map(p=>p[1]))+.08);
   if(x0<0||y0<0||x1>=2**z||y1>=2**z||x1-x0>1||y1-y0>1)continue;
   const span=Math.max(x1-x0+1,y1-y0+1),size=100/span,dx=(100-(x1-x0+1)*size)/2,dy=(100-(y1-y0+1)*size)/2;
   const jobs:Array<Promise<{x:number;y:number;size:number;data:string}>>=[];
   for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)jobs.push((async()=>{
    const response=await fetch('http://127.0.0.1:'+port+'/'+z+'/'+x+'/'+y+'.png',{redirect:'error',signal:AbortSignal.timeout(2500),headers:{accept:'image/png'}});
    if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='image/png'||!response.body)throw Error('M11_TILE_UNAVAILABLE');
    const reader=response.body.getReader(),chunks:Uint8Array[]=[];let count=0;
    try{while(true){const part=await reader.read();if(part.done)break;count+=part.value.byteLength;if(count>98304){await reader.cancel();throw Error('M11_TILE_UNAVAILABLE');}chunks.push(part.value);}}finally{reader.releaseLock();}
    const data=Buffer.concat(chunks);
    if(data.length<33||!data.subarray(0,8).equals(png)||data.toString('ascii',12,16)!=='IHDR'||data.readUInt32BE(16)!==256||data.readUInt32BE(20)!==256)throw Error('M11_TILE_UNAVAILABLE');
    return {x:dx+(x-x0)*size,y:dy+(y-y0)*size,size,data:'data:image/png;base64,'+data.toString('base64')};
   })());
   try{
    const tiles=await Promise.all(jobs);
    const sampled=pts.filter((_,i)=>i===pts.length-1||i%Math.max(1,Math.ceil(pts.length/64))===0);
    return {kind:'street_route',points:sampled.map(([x,y])=>[Math.round(dx+(x-x0)*size),Math.round(dy+(y-y0)*size)] as const),tiles,attribution:'© OpenStreetMap contributors'};
   }catch{return null;}
  }
  return null;
 };
}
