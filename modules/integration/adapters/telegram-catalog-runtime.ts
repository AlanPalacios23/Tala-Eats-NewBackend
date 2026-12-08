/** Reuse the existing M6 read adapter, never the WhatsApp transport. */
import pg from 'pg';
import {createWhatsAppFoodCatalogLab} from './whatsapp-food-catalog-lab.js';
export async function openTelegramCatalogLab(env:NodeJS.ProcessEnv){
 if(env.TALA_TELEGRAM_CATALOG_APPROVAL!=='I_APPROVE_SYNTHETIC_LOCAL_M6_READ_ONLY')throw Error('TELEGRAM_CATALOG_APPROVAL');
 const raw=env.TELEGRAM_CATALOG_DB_URL;
 if(!raw)throw Error('TELEGRAM_CATALOG_DB_CONFIG');
 let url:URL;
 try{url=new URL(raw);}catch{throw Error('TELEGRAM_CATALOG_DB_CONFIG');}
 if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||!url.port||url.pathname!=='/tala_restaurants_v2_test'||url.search||url.hash||!url.username||!url.password)throw Error('TELEGRAM_CATALOG_DB_CONFIG');
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('TELEGRAM_CATALOG_LAB_ONLY');
 const pool=new pg.Pool({connectionString:raw,max:2,connectionTimeoutMillis:3000,statement_timeout:5000,options:'-c default_transaction_read_only=on'});
 pool.on('error',()=>console.error('TELEGRAM_CATALOG_POOL_ERROR'));
 try{
  const result=await pool.query<{name:string;local:boolean;readonly:string}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local,current_setting('default_transaction_read_only') AS readonly");
  const row=result.rows[0];
  if(row?.name!=='tala_restaurants_v2_test'||row.local!==true||row.readonly!=='on')throw Error('TELEGRAM_CATALOG_DB_DENIED');
  return {port:createWhatsAppFoodCatalogLab(pool),close:()=>pool.end()};
 }catch{await pool.end().catch(()=>{});throw Error('TELEGRAM_CATALOG_CONNECT_FAILED');}
}
