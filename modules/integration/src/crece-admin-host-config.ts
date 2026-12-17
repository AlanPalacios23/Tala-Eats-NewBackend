import {adminEnabled} from './admin-view-lab.js';

/** Host-only opt-in. No keys or configuration are returned to browsers. */
export function readCreceAdminHostConfig(env:Record<string,string|undefined>){
 const approval=env.TALA_CRECE_ADMIN_APPROVAL;
 if(approval===undefined)return null;
 if(approval!=='I_APPROVE_ISOLATED_CRECE_ADMIN_ONLY'||!adminEnabled(env)||
    env.TALA_ADMIN_M4_APPROVAL!=='I_APPROVE_M4_PRIVILEGED_SESSION_ONLY'||
    env.CORE_V2_CRECE_PRIVATE_HTTP_ENABLED==='true')throw Error('M11_CRECE_ADMIN_CONFIG_DENIED');
 const kid=env.TELEGRAM_CRECE_M9_KEY_ID??'';
 const signing=env.TELEGRAM_CRECE_M9_SIGNING_KEY??'';
 const pseudonym=env.TELEGRAM_CRECE_M9_PSEUDONYM_KEY??'';
 if(!/^[a-z][a-z0-9_-]{2,31}$/.test(kid)||! /^[a-f0-9]{64}$/.test(signing)||
    !/^[a-f0-9]{64}$/.test(pseudonym)||signing===pseudonym)throw Error('M11_CRECE_ADMIN_CONFIG_DENIED');
 return {grantKeyId:kid,keyring:{[kid]:Buffer.from(signing,'hex')},pseudonymKey:Buffer.from(pseudonym,'hex')};
}
