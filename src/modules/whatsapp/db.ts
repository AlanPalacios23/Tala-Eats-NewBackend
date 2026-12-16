import type {PoolClient} from 'pg';
import type {InboxConfig} from './inbox.ts';
import type {FoodCatalogPort} from './food-catalog.ts';
import type {MetaPresence} from './meta-presence.ts';
import type {GroqPresenter} from './groq-presenter.ts';
import type {GroqReadModel} from './groq-model.ts';
import type {DeliveryPort} from './delivery-quote.ts';
export type WhatsAppLabConfig=InboxConfig&{phoneNumberId:string,graphVersion:string,allowedSenders:readonly string[],foodCatalog?:FoodCatalogPort,nativeCatalogId?:string,modifierFlowId?:string,reviewFlowId?:string,intelligenceEnabled?:boolean,botNavigationEnabled?:boolean,conversationalUx?:boolean,registrationFlowIds?:Partial<Record<'customer'|'merchant'|'driver',string>>,delivery?:DeliveryPort,groqReadModel?:GroqReadModel,groqPresenter?:GroqPresenter,batchConversationEnabled?:boolean,serviceGuidanceEnabled?:boolean,semanticMemoryEnabled?:boolean,metaPresence?:MetaPresence,advancedTurnsEnabled?:boolean};
function gate(c:WhatsAppLabConfig){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||
 process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||!Buffer.isBuffer(c.inboxKey)||c.inboxKey.length!==32||
 !/^[0-9]{8,20}$/.test(c.phoneNumberId)||!/^v[1-9][0-9]?\.[0-9]$/.test(c.graphVersion)||
 c.allowedSenders.length<1||c.allowedSenders.length>20||!c.allowedSenders.every(s=>/^[1-9][0-9]{7,14}$/.test(s)))throw Error('M12_LAB_ONLY');
}
export async function whatsappTx<T>(config:WhatsAppLabConfig,fn:(c:PoolClient)=>Promise<T>){
 gate(config);const c=await config.pool.connect();let discard=false;
 try{
  await c.query('BEGIN');
  await c.query("SET LOCAL statement_timeout='12000ms'");
  await c.query("SET LOCAL lock_timeout='3000ms'");
  const db=await c.query<{name:string,local:boolean}>("SELECT current_database() AS name, inet_server_addr()=inet '127.0.0.1' AS local");
  if(db.rows[0]?.name!=='tala_core_v2_test'||db.rows[0]?.local!==true)throw Error('M12_LAB_DB_ONLY');
  const result=await fn(c);await c.query('COMMIT');return result;
 }catch(error){try{await c.query('ROLLBACK');}catch{discard=true;}throw error;}
 finally{c.release(discard);}
}
