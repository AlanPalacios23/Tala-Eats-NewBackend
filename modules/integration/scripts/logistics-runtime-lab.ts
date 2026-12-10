/** Opt-in host entrypoint; executable by PM2 without altering the current stage.
 * No secret values, order IDs, URLs or provider payloads in logs.
 */
import pg from 'pg';
import {DATABASES,checkIntegrationAdmission,type DbKey} from '../src/admission.js';
import {assertLogisticsRuntime,checkedLogisticsScope,runLogisticsRuntimeLab} from '../adapters/logistics-runtime-lab.js';
async function main(){
 const env=process.env;assertLogisticsRuntime(env);
 if(env.DATABASE_URL||env.PGHOST||env.STRIPE_SECRET_KEY||env.STRIPE_WEBHOOK_SECRET)throw Error('M11_LOGISTICS_UNEXPECTED_CREDENTIALS');
 const scope=checkedLogisticsScope({orderIds:(env.TALA_LAB_ORDER_IDS??'').split(','),driverIds:(env.TALA_LAB_DRIVER_IDS??'').split(',')});
 const base=new URL(env.TALA_LAB_PG_BASE??'');
 if(base.hostname!=='127.0.0.1'||base.pathname!=='/'||base.search||base.hash||!base.port)throw Error('M11_LOGISTICS_CONFIG_INVALID');
 const urls=Object.fromEntries(Object.entries(DATABASES).map(([key,db])=>{const u=new URL(base);u.pathname='/'+db;return [key,u.toString()];})) as Record<DbKey,string>;
 checkIntegrationAdmission(env,urls);
 const key=(name:string)=>{const value=env[name]??'';if(!/^[a-f0-9]{64}$/.test(value))throw Error('M11_LOGISTICS_CONFIG_INVALID');return Buffer.from(value,'hex');};
 const kid='worker01',keys={orders:{[kid]:key('TALA_LAB_ORDERS_KEY')},logistics:{[kid]:key('TALA_LAB_LOGISTICS_KEY')},payments:{[kid]:key('TALA_LAB_PAYMENTS_KEY')}},usersPasswordPepper=key('TALA_LAB_USERS_PEPPER');
 const intervalMs=Number(env.TALA_LAB_WORKER_INTERVAL_MS??'10000');
 if(!Number.isSafeInteger(intervalMs)||intervalMs<5000||intervalMs>300000)throw Error('M11_LOGISTICS_CONFIG_INVALID');
 const pools:pg.Pool[]=[];
 const pool=(key:DbKey)=>{const p=new pg.Pool({connectionString:urls[key],max:6,connectionTimeoutMillis:5000,statement_timeout:15000,query_timeout:20000});p.on('error',()=>{process.stderr.write('TALA_LAB_POOL_ERROR\n');});pools.push(p);return p;};
 const controller=new AbortController(),stop=()=>controller.abort();
 process.once('SIGTERM',stop);process.once('SIGINT',stop);
 try{
  const config={ordersPool:pool('core'),integrationPool:pool('integration'),restaurantsPool:pool('restaurants'),paymentsPool:pool('payments'),usersPool:pool('users'),financePool:pool('finance'),notificationPool:pool('notifications'),analyticsPool:pool('analytics'),keys,kid,usersPasswordPepper};
  await runLogisticsRuntimeLab(config,scope,{intervalMs,signal:controller.signal,onCycle:r=>{process.stdout.write(JSON.stringify({event:'TALA_LAB_LOGISTICS_TICK',offers:r.dispatch.filter(x=>x.state==='offered').length,completed:r.delivery.filter(x=>x.state==='completed').length,commercialReady:false})+'\n');},onFailure:()=>process.stderr.write('TALA_LAB_LOGISTICS_TICK_FAILED\n')});
 }finally{process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop);await Promise.allSettled(pools.map(p=>p.end()));}
}
main().catch(()=>{process.stderr.write('TALA_LAB_LOGISTICS_RUNTIME_STOPPED\n');process.exitCode=1;});
