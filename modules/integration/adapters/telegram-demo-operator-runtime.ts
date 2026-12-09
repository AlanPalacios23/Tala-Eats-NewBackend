/** Exactly one explicitly allowed tester can switch between preseeded lab identities.
 * No public registration, no dynamic membership/role grants, no dispatch or settlement.
 */
import {createHmac} from 'node:crypto';
import {newSessionToken,tokenHash} from '../../../src/modules/orders/lab-auth.ts';
import {requireTelegramRoleConsentLab} from './telegram-account-onboarding-lab.js';
import {linkTelegramOperatorLab,listTelegramOperatorOrdersLab,advanceTelegramMerchantLab,readTelegramDriverPresenceLab,changeTelegramDriverPresenceLab,finishTelegramDigitalPickupLab} from './telegram-operator-lab.js';
type Config=Parameters<typeof requireTelegramRoleConsentLab>[0]&Parameters<typeof listTelegramOperatorOrdersLab>[0];
type Role='merchant'|'driver';
type Action={role:Role;action:'queue'|'advance'|'presence'|'toggle'|'finish'|'deliveries';orderId?:string;expectedVersion?:string;target?:'confirmed'|'preparing'|'ready';online?:boolean;pin?:string};
export async function createTelegramDemoOperatorPort(config:Config,key:Buffer){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_DEMO_OPERATOR_APPROVAL!=='I_APPROVE_SINGLE_TESTER_OPERATOR_FIXTURES_ONLY'||process.env.TALA_TELEGRAM_OPERATOR_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_OPERATOR_LAB'||config.allowed.size!==1||key.length!==32)throw Error('TELEGRAM_DEMO_OPERATOR_DISABLED');
 const d=await config.ordersPool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(d.rows[0]?.name!=='tala_core_v2_test'||d.rows[0].local!==true)throw Error('TELEGRAM_OPERATOR_LAB_DB_ONLY');
 const fixtures=await config.ordersPool.query<{id:string;role:Role}>("SELECT id,role FROM tala_core_v2.accounts WHERE email IN ('telegram-demo-merchant@example.test','telegram-demo-driver@example.test') AND is_active=true AND ((role='merchant' AND email='telegram-demo-merchant@example.test') OR (role='driver' AND email='telegram-demo-driver@example.test'))");
 if(fixtures.rows.length!==2)throw Error('TELEGRAM_DEMO_OPERATOR_FIXTURES_MISSING');
 const busy=new Set<Role>();
 return {async run(initData:string,input:Action){
  const role=input.role;
  if(!['merchant','driver'].includes(role)||busy.has(role))throw Error('TELEGRAM_DEMO_OPERATOR_DENIED');
  await requireTelegramRoleConsentLab(config,initData,role);
  if(busy.has(role))throw Error('TELEGRAM_DEMO_OPERATOR_BUSY');
  busy.add(role);
  let sessionToken:string|undefined;
  try{
   const actor=fixtures.rows.find(x=>x.role===role);if(!actor)throw Error('TELEGRAM_DEMO_OPERATOR_FIXTURES_MISSING');
   // Independent, short-lived M1 session and role-separated Telegram association.
   const c={...config,subjectKey:createHmac('sha256',key).update('operator:'+role).digest()};
   sessionToken=newSessionToken();
   await c.ordersPool.query("INSERT INTO tala_core_v2.sessions(token_hash,account_id,expires_at) VALUES($1,$2::uuid,clock_timestamp()+interval '60 seconds')",[tokenHash(sessionToken),actor.id]);
   const proof={initData,sessionToken};
   await linkTelegramOperatorLab(c,proof);
   await requireTelegramRoleConsentLab(config,initData,role);
   const commandKey='demo-'+createHmac('sha256',key).update(JSON.stringify([role,input.action,input.orderId??'',input.expectedVersion??'',input.target??'',input.online??null])).digest('hex');
   if(role==='merchant'&&input.action==='queue')return await listTelegramOperatorOrdersLab(c,proof,{details:true});
   if(role==='merchant'&&input.action==='advance'&&input.orderId&&input.expectedVersion&&input.target)return await advanceTelegramMerchantLab(c,{...proof,orderId:input.orderId,expectedVersion:input.expectedVersion,target:input.target,commandKey});
   if(role==='merchant'&&input.action==='finish'&&input.orderId&&input.expectedVersion&&input.pin)return await finishTelegramDigitalPickupLab(c,{...proof,orderId:input.orderId,expectedVersion:input.expectedVersion,commandKey,pin:input.pin});
   if(role==='driver'&&input.action==='presence')return await readTelegramDriverPresenceLab(c,proof);
   if(role==='driver'&&input.action==='deliveries')return await listTelegramOperatorOrdersLab(c,proof);
   if(role==='driver'&&input.action==='toggle'&&typeof input.online==='boolean'&&input.expectedVersion)return await changeTelegramDriverPresenceLab(c,{...proof,online:input.online,expectedVersion:input.expectedVersion,commandKey});
   throw Error('TELEGRAM_DEMO_OPERATOR_DENIED');
  }finally{try{if(sessionToken)await config.ordersPool.query('DELETE FROM tala_core_v2.sessions WHERE token_hash=$1',[tokenHash(sessionToken)]);}finally{busy.delete(role);}}
 }};
}
