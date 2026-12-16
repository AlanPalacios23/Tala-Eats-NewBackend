/** Real M4 session proof. Link is association only, never order authority. */
import type {Pool} from 'pg';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {consumePairingForVerifiedCustomer,revokeVerifiedCustomerLink} from '../../../src/modules/whatsapp/conversation.ts';
import type {WhatsAppLabConfig} from '../../../src/modules/whatsapp/db.ts';
type Config={whatsapp:WhatsAppLabConfig,usersPool:Pool,usersPasswordPepper:Buffer};
async function customer(config:Config,sessionToken:string){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false')throw Error('M12_LAB_ONLY');
 const db=await config.usersPool.query<{name:string,local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local");
 if(db.rows[0]?.name!=='tala_users_v2_test'||db.rows[0]?.local!==true)throw Error('M12_LAB_DB_ONLY');
 return requireLabAccountRole(config.usersPool,{sessionToken,secret:config.usersPasswordPepper,allowedRoles:['customer']});
}
export async function linkWhatsAppCustomerLab(config:Config,input:{sessionToken:string,code:string}){
 const claim=await customer(config,input.sessionToken);
 return consumePairingForVerifiedCustomer(config.whatsapp,input.code,claim.userId);
}
export async function revokeWhatsAppCustomerLab(config:Config,input:{sessionToken:string}){
 const claim=await customer(config,input.sessionToken);
 return revokeVerifiedCustomerLink(config.whatsapp,claim.userId);
}
