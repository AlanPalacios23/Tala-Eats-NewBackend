/** Launch the existing M11 shell on loopback with an explicit read-only UI. */
import pg from 'pg';
import {readCreceAdminHostConfig} from '../src/crece-admin-host-config.js';
import {createCreceEnrollmentLab} from '../adapters/crece-enrollment-gateway-lab.js';
import {DATABASES,checkIntegrationAdmission,type DbKey} from '../src/admission.js';
import {createIntegrationLabHttpServer} from '../src/http-lab.js';
import {adminEnabled,createM4AdminBrowserLogin,readAdminSnapshotLab,listOpenDeliveryIncidentsAdminLab,closeDeliveredIncidentAdminLab,reviewOpenDeliveryIncidentAdminLab} from '../src/admin-view-lab.js';
async function main(){
 const env=process.env;if(!adminEnabled(env))throw Error('M11_ADMIN_DISABLED');
 const base=new URL(env.TALA_LAB_PG_BASE??'');
 if(base.hostname!=='127.0.0.1'||base.pathname!=='/'||base.search||base.hash||!base.port)throw Error('M11_ADMIN_CONFIG_INVALID');
 const urls=Object.fromEntries(Object.entries(DATABASES).map(([key,db])=>{const u=new URL(base);u.pathname='/'+db;return [key,u.toString()];})) as Record<DbKey,string>;
 checkIntegrationAdmission(env,urls);
 const creceConfig=readCreceAdminHostConfig(env);
 const pepper=env.TALA_LAB_USERS_PEPPER??'',totpKey=env.TALA_LAB_USERS_TOTP_KEY??'';
 if(env.TALA_ADMIN_M4_APPROVAL!=='I_APPROVE_M4_PRIVILEGED_SESSION_ONLY'||!(/^[a-f0-9]{64}$/.test(pepper))||!(/^[a-f0-9]{64}$/.test(totpKey)))throw Error('M11_ADMIN_M4_CONFIG_INVALID');
 const port=Number(env.TALA_ADMIN_LAB_PORT??'18451');if(!Number.isSafeInteger(port)||port<1024||port>65535)throw Error('M11_ADMIN_CONFIG_INVALID');
 const ordersPool=new pg.Pool({connectionString:urls.core,max:2,connectionTimeoutMillis:3000,query_timeout:5000}),integrationPool=new pg.Pool({connectionString:urls.integration,max:2,connectionTimeoutMillis:3000,query_timeout:5000});
 const usersPool=new pg.Pool({connectionString:urls.users,max:2,connectionTimeoutMillis:3000,query_timeout:5000});
 const access=createM4AdminBrowserLogin(usersPool,Buffer.from(pepper,'hex'),Buffer.from(totpKey,'hex'));
 const incidentEnabled=env.TALA_NATIVE_DELIVERY_INCIDENT_ADMIN_APPROVAL==='I_APPROVE_ISOLATED_NATIVE_DELIVERY_INCIDENT_ADMIN_ONLY';
 const extraPools=incidentEnabled?{restaurantsPool:new pg.Pool({connectionString:urls.restaurants,max:2,connectionTimeoutMillis:3000,query_timeout:5000}),paymentsPool:new pg.Pool({connectionString:urls.payments,max:2,connectionTimeoutMillis:3000,query_timeout:5000})}:null;
 const incidentConfig=extraPools?{...extraPools,ordersPool,integrationPool,usersPool,usersPasswordPepper:Buffer.from(pepper,'hex')}:null;
 const creceRestaurantsPool=creceConfig?(extraPools?.restaurantsPool??new pg.Pool({connectionString:urls.restaurants,max:2,connectionTimeoutMillis:3000,query_timeout:5000})):null;
 const creceSecurityPool=creceConfig?new pg.Pool({connectionString:urls.security,max:2,connectionTimeoutMillis:3000,query_timeout:5000}):null;
 const crece=creceConfig&&creceRestaurantsPool&&creceSecurityPool?createCreceEnrollmentLab({usersPool,restaurantsPool:creceRestaurantsPool,integrationPool,usersPasswordPepper:Buffer.from(pepper,'hex'),security:{pool:creceSecurityPool,keyring:creceConfig.keyring,pseudonymKey:creceConfig.pseudonymKey},grantKeyId:creceConfig.grantKeyId}):undefined;
 const server=createIntegrationLabHttpServer({env,dbUrls:urls,...(crece?{crece}:{}),admin:{...access,read:()=>readAdminSnapshotLab({ordersPool,integrationPool}),...(incidentConfig?{incidents:{list:token=>listOpenDeliveryIncidentsAdminLab(incidentConfig,token),close:input=>closeDeliveredIncidentAdminLab(incidentConfig,input),review:input=>reviewOpenDeliveryIncidentAdminLab(incidentConfig,input)}}:{})}});
 try{
  await readAdminSnapshotLab({ordersPool,integrationPool});
  if(creceRestaurantsPool&&creceSecurityPool){
   for(const [pool,name] of [[creceRestaurantsPool,DATABASES.restaurants],[creceSecurityPool,DATABASES.security]] as const){
    const row=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
    if(row?.db!==name||row.local!==true)throw Error('M11_CRECE_ADMIN_DB_ONLY');
   }
  }
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  process.stdout.write('TALA_LAB_ADMIN_LISTENING_LOOPBACK\n');
  await new Promise<void>(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);});
 }finally{if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));await Promise.allSettled([ordersPool.end(),integrationPool.end(),usersPool.end(),...Object.values(extraPools??{}).map(p=>p.end()),...(creceRestaurantsPool&&creceRestaurantsPool!==extraPools?.restaurantsPool?[creceRestaurantsPool.end()]:[]),...(creceSecurityPool?[creceSecurityPool.end()]:[])]);}
}
main().catch(()=>{process.stderr.write('TALA_LAB_ADMIN_STOPPED\n');process.exitCode=1;});
