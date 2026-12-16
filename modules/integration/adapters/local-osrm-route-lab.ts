/** Private OSRM protocol adapter. Not a production tariff or public GPS endpoint.
 * API contract: https://project-osrm.org/docs/v26.6.1/http
 * Only local host, no public router, no redirect, no destination/coordinate logs.
 */
import {parseDeliveryPoint,type DeliveryPoint} from '../../../src/modules/whatsapp/delivery-quote.ts';
import {distanceMeters} from '../../locations/src/domain.js';
import {IntegrationError} from '../src/events.js';
export type RoutePreview={source:'osrm_local_lab';distanceMeters:number;durationSeconds:number;geometry:ReadonlyArray<readonly [number,number]>;trafficVerified:false;commercialReady:false};
const fail=()=>new IntegrationError('M11_ROUTE_UNAVAILABLE');
export function createLocalOsrmRouteLab(options:{port:number}){
 if(!Number.isSafeInteger(options.port)||options.port<1024||options.port>65535)throw new IntegrationError('M11_ROUTE_CONFIG_INVALID');
 const base='http://127.0.0.1:'+options.port;
 return async(input:{origin:DeliveryPoint;destination:DeliveryPoint}):Promise<RoutePreview>=>{
  if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_OSRM_ROUTE_APPROVAL!=='I_APPROVE_LOCAL_LAB_ROUTE_PREVIEW_ONLY')throw new IntegrationError('M11_ROUTE_DISABLED');
  const a=parseDeliveryPoint(input.origin),b=parseDeliveryPoint(input.destination);
  if(distanceMeters(a,b)>50000)throw fail();
  const coord=(p:DeliveryPoint)=>p.longitude.toFixed(6)+','+p.latitude.toFixed(6);
  const url=base+'/route/v1/driving/'+coord(a)+';'+coord(b)+'?overview=simplified&geometries=geojson&steps=false&alternatives=false';
  try{
   const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(4000),headers:{accept:'application/json'}});
   if(!response.ok||!response.body||!response.headers.get('content-type')?.includes('application/json'))throw fail();
   const reader=response.body.getReader(),chunks:Uint8Array[]=[];let bytes=0;
   try{while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>131072){await reader.cancel();throw fail();}chunks.push(part.value);}}finally{reader.releaseLock();}
   const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   const r=data?.routes?.[0];
   if(data?.code!=='Ok'||!Array.isArray(data.routes)||data.routes.length!==1||!r||typeof r.distance!=='number'||!Number.isFinite(r.distance)||r.distance<Math.max(0,distanceMeters(a,b)-500)||r.distance>100000||typeof r.duration!=='number'||!Number.isFinite(r.duration)||r.duration<0||r.duration>21600||r.geometry?.type!=='LineString'||!Array.isArray(r.geometry.coordinates)||r.geometry.coordinates.length<2||r.geometry.coordinates.length>2000)throw fail();
   const points:Array<readonly [number,number]>=r.geometry.coordinates.map((p:unknown)=>{
    if(!Array.isArray(p)||p.length!==2)throw fail();
    const point=parseDeliveryPoint({longitude:p[0],latitude:p[1]});
    return Object.freeze([point.longitude,point.latitude] as const);
   });
   const first=points[0]!,last=points[points.length-1]!;
   if(distanceMeters(a,{longitude:first[0],latitude:first[1]})>500||distanceMeters(b,{longitude:last[0],latitude:last[1]})>500)throw fail();
   return Object.freeze({source:'osrm_local_lab',distanceMeters:Math.ceil(r.distance),durationSeconds:Math.ceil(r.duration),geometry:Object.freeze(points),trafficVerified:false,commercialReady:false});
  }catch{throw fail();}
 };
}
