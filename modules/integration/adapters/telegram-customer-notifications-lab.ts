/** Reuse M5 durable inbox, scoped to the current authenticated M4 customer.
 * No second inbox, no arbitrary recipient, no push/email or Telegram sends.
 */
import type {Pool} from 'pg';
import {readTelegramExistingAccountLab} from './telegram-account-onboarding-lab.js';
import {requireLabAccountRole} from '../../users/src/auth.js';
import {readInbox,markNotificationRead,markAllNotificationsRead} from '../../notifications/src/store.js';
import {validUuid} from '../src/events.js';
type Config=Parameters<typeof readTelegramExistingAccountLab>[0]&{notificationPool:Pool};
type Proof={initData:string;sessionToken:string};
export type CustomerNoticeAction='list'|'read'|'read-all';
async function owner(c:Config,p:Proof){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_CUSTOMER_NOTICES_APPROVAL!=='I_APPROVE_PRIVATE_CUSTOMER_M5_INBOX_ONLY')throw Error('TELEGRAM_CUSTOMER_NOTICES_DISABLED');
 const d=(await c.notificationPool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
 if(d?.db!=='tala_notifications_v2_test'||d.local!==true)throw Error('TELEGRAM_CUSTOMER_NOTICES_DB_ONLY');
 await readTelegramExistingAccountLab(c,p);
 const actor=await requireLabAccountRole(c.usersPool,{sessionToken:p.sessionToken,secret:c.usersPasswordPepper,allowedRoles:['customer']});
 return {recipientId:validUuid(actor.userId),app:'customer' as const};
}
export async function telegramCustomerNoticesLab(c:Config,p:Proof,action:CustomerNoticeAction,notificationId?:string){
 if(!['list','read','read-all'].includes(action)||(action==='read'?typeof notificationId!=='string':notificationId!==undefined))throw Error('TELEGRAM_CUSTOMER_NOTICES_ACTION_DENIED');
 const scope=await owner(c,p);
 if(action==='read'){
  const result=await markNotificationRead(c.notificationPool,{...scope,notificationId:validUuid(notificationId)});
  if(!result.found)throw Error('TELEGRAM_CUSTOMER_NOTICE_NOT_FOUND');
 }else if(action==='read-all')await markAllNotificationsRead(c.notificationPool,scope);
 const inbox=await readInbox(c.notificationPool,{...scope,limit:20});
 await owner(c,p);
 // Existing M5 deepLinks point to legacy PWAs. Keep only safe presentation
 // fields and let the Telegram UI navigate via its own authenticated flow.
 return {items:inbox.items.map(x=>({id:x.id,eventType:x.eventType,category:x.category,title:x.title,body:x.body,createdAt:x.createdAt,readAt:x.readAt})),unreadCount:inbox.unreadCount,hasMore:inbox.nextCursor!==null,testOnly:true as const,commercialReady:false as const};
}
