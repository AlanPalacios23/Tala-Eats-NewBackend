/** Internal acceptance-to-identity bridge. No public HTTP, credentials or sessions issued. */
import {createHmac} from 'node:crypto';
import {verifyInitData} from '../../../src/modules/telegram/miniapp-auth.mjs';
import {linkControlledCustomerAccounts} from './order-ownership-lab.js';
import {linkTelegramCustomerLab,readTelegramCustomerLinkLab} from './telegram-identity-lab.js';
import {readAuthenticatedProfile} from '../../users/src/auth.js';
type Config=Parameters<typeof linkTelegramCustomerLab>[0];
type Proof={initData:string;sessionToken:string};
type Manifest={version:string;termsHash:string;privacyHash:string};
export async function requireTelegramCustomerConsentLab(config:Config,initData:string){return requireTelegramRoleConsentLab(config,initData,'customer');}
/** Internal durable consent check. Role alone does not grant domain authority. */
export async function requireTelegramRoleConsentLab(config:Config,initData:string,role:'customer'|'merchant'|'driver'){
 if(!['customer','merchant','driver'].includes(role))throw Error('TELEGRAM_CURRENT_CONSENT_REQUIRED');
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_ACCOUNT_ONBOARDING_APPROVAL!=='I_APPROVE_SYNTHETIC_EXISTING_ACCOUNT_ONBOARDING_ONLY')throw Error('TELEGRAM_ACCOUNT_ONBOARDING_DISABLED');
 if(process.env.TALA_TELEGRAM_IDENTITY_APPROVAL!=='I_APPROVE_SYNTHETIC_TELEGRAM_IDENTITY_LINK_LAB'||!Buffer.isBuffer(config.subjectKey)||config.subjectKey.length!==32||!(config.allowed instanceof Set)||config.allowed.size<1||config.allowed.size>20)throw Error('TELEGRAM_IDENTITY_CONFIG');
 if(!/^[1-9]\d{4,15}:[A-Za-z0-9_-]{20,100}$/.test(config.botToken))throw Error('TELEGRAM_IDENTITY_CONFIG');
 const user=verifyInitData(initData,{token:config.botToken,allowed:config.allowed});
 const botId=config.botToken.split(':')[0]!;
 const hash=createHmac('sha256',config.botToken).update('tala-pilot:'+String(user.id)).digest('hex');
 const {POLICY_MANIFEST}=await import(new URL('../../../src/modules/telegram/onboarding.mjs',import.meta.url).href) as {POLICY_MANIFEST:Manifest};
 for(const [pool,name] of [[config.integrationPool,'tala_integration_v2_test'],[config.usersPool,'tala_users_v2_test'],[config.ordersPool,'tala_core_v2_test']] as const){
  const db=await pool.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
  if(db.rows[0]?.name!==name||db.rows[0]?.local!==true)throw Error('TELEGRAM_ACCOUNT_ONBOARDING_DB_ONLY');
 }
 const result=await config.integrationPool.query<{ok:boolean}>(`
 SELECT EXISTS(
  SELECT 1 FROM tala_integration_v2.telegram_pilot_state s
  JOIN LATERAL (
   SELECT * FROM tala_integration_v2.telegram_demo_consent_events e
   WHERE e.bot_id=s.bot_id AND e.subject_hash=$2
   ORDER BY e.state_revision DESC LIMIT 1
  ) e ON true
  WHERE s.bot_id=$1::bigint
    AND e.kind='accepted' AND e.policy_version=$3
    AND e.terms_hash=$4 AND e.privacy_hash=$5
    AND s.records->($2::text)->'session'->'onboarding'->>'version'=$3
    AND s.records->($2::text)->'session'->'onboarding'->>'role'=$6
    AND to_timestamp((s.records->($2::text)->'session'->'onboarding'->>'acceptedAt')::double precision/1000)=e.accepted_at
    AND to_timestamp((s.records->($2::text)->>'at')::double precision/1000)>clock_timestamp()-interval '7 days'
 ) AS ok`,[botId,hash,POLICY_MANIFEST.version,POLICY_MANIFEST.termsHash,POLICY_MANIFEST.privacyHash,role]);
 if(result.rows[0]?.ok!==true)throw Error('TELEGRAM_CURRENT_CONSENT_REQUIRED');
 return Object.freeze({botId,subjectHash:hash});
}
export async function linkTelegramExistingAccountLab(config:Config,input:Proof&{m1SessionToken:string}){
 await requireTelegramCustomerConsentLab(config,input.initData);
 // Both sessions are independently obtained by an authenticated host, not chat.
 await linkControlledCustomerAccounts(config,{m4SessionToken:input.sessionToken,m1SessionToken:input.m1SessionToken});
 await linkTelegramCustomerLab(config,input);
 return readTelegramExistingAccountLab(config,input);
}
export async function readTelegramExistingAccountLab(config:Config,input:Proof){
 await requireTelegramCustomerConsentLab(config,input.initData);
 const link=await readTelegramCustomerLinkLab(config,input);
 if(!link.linked||link.revoked)throw Error('TELEGRAM_ACCOUNT_LINK_REQUIRED');
 const profile=await readAuthenticatedProfile(config.usersPool,{sessionToken:input.sessionToken,secret:config.usersPasswordPepper});
 // Return only the presentation fields required by a future authenticated host.
 return Object.freeze({role:'customer' as const,displayName:profile.displayName,accountLinked:true as const,identityVerified:true as const,testOnly:true as const,commercialReady:false as const,paymentAuthorized:false as const});
}
