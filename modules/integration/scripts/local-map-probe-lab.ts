/** Real local-provider acceptance; no customer data, no deployment.
 * The host supplies two approved synthetic fixture coordinates and loopback
 * ports. Never logs coordinate, URL, tile data or location history.
 */
import {createLocalOsrmRouteLab} from '../adapters/local-osrm-route-lab.js';
import {createPrivateStreetMapLab} from '../adapters/private-street-map-lab.js';
import {parseDeliveryPoint} from '../../../src/modules/whatsapp/delivery-quote.ts';
async function main(){
 const env=process.env;
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_OSRM_ROUTE_APPROVAL!=='I_APPROVE_LOCAL_LAB_ROUTE_PREVIEW_ONLY'||env.TALA_LOCAL_TILE_APPROVAL!=='I_APPROVE_PRIVATE_OSM_TILE_PREVIEW_ONLY'||env.TALA_MAP_PROBE_APPROVAL!=='I_APPROVE_SYNTHETIC_LOCAL_MAP_PROBE_ONLY')throw Error('M11_MAP_PROBE_DISABLED');
 const parse=(raw:string|undefined)=>{
  if(!raw||!/^[-+]?\d+(?:\.\d+)?,[-+]?\d+(?:\.\d+)?$/.test(raw))throw Error('M11_MAP_PROBE_CONFIG_INVALID');
  const [lat,lon]=raw.split(',').map(Number);return parseDeliveryPoint({latitude:lat,longitude:lon});
 };
 const origin=parse(env.TALA_MAP_FIXTURE_ORIGIN),destination=parse(env.TALA_MAP_FIXTURE_DESTINATION);
 const route=await createLocalOsrmRouteLab({port:Number(env.TELEGRAM_DEMO_OSRM_PORT)})({origin,destination});
 if(route.distanceMeters<=0||route.durationSeconds<=0)throw Error('M11_MAP_PROBE_ROUTE_INVALID');
 const map=await createPrivateStreetMapLab(Number(env.TELEGRAM_DEMO_TILE_PORT))(route.geometry);
 if(!map||map.tiles.length<1||map.points.length<2)throw Error('M11_MAP_PROBE_TILE_INVALID');
 process.stdout.write(JSON.stringify({event:'TALA_LAB_MAP_PROBE_PASS',routeAvailable:true,streetMapAvailable:true,trafficVerified:false,commercialReady:false})+'\n');
}
main().catch(()=>{process.stderr.write('TALA_LAB_MAP_PROBE_FAILED\n');process.exitCode=1;});
