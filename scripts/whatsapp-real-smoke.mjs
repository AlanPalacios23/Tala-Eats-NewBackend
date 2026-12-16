/** Real Meta transport for a narrowly scoped, temporary conversation smoke test.
 * Same repo; not the commerce runtime, no DB credentials, catalog or payment writes. */
import {createServer} from 'node:http';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,lstatSync,chmodSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {parseInbound,signatureValid,WHATSAPP_PATH} from '../src/modules/whatsapp/webhook.ts';
import {navigateBot} from '../src/modules/whatsapp/bot-navigation.ts';
import {graphMessageRequest,serviceWindowOpen} from '../src/modules/whatsapp/replies.ts';
const deny=code=>{throw Error(code);};
const id=/^[0-9]{8,20}$/;
const phone=/^[1-9][0-9]{7,14}$/;
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function readSmokeConfig(env=process.env){
 if(env.TALA_WHATSAPP_SMOKE_APPROVAL!=='I_APPROVE_TEST_NUMBER_ONLY_NO_COMMERCE'||env.NODE_ENV==='production'||env.DATABASE_URL||env.STRIPE_SECRET_KEY)deny('SMOKE_CONFIG_DENIED');
 const config={wabaId:env.META_WABA_ID,phoneNumberId:env.META_PHONE_NUMBER_ID,graphVersion:env.META_GRAPH_VERSION,token:env.META_ACCESS_TOKEN,appSecret:env.META_APP_SECRET,verifyToken:env.META_VERIFY_TOKEN,tester:env.META_TEST_RECIPIENT,expiresAt:Date.parse(env.TALA_WHATSAPP_SMOKE_UNTIL??''),port:Number(env.TALA_WHATSAPP_SMOKE_PORT??18287)};
 if(!id.test(config.wabaId??'')||!id.test(config.phoneNumberId??'')||!/^v[1-9][0-9]?\.[0-9]$/.test(config.graphVersion??'')||!phone.test(config.tester??'')||typeof config.token!=='string'||config.token.length<20||/[\s]/.test(config.token)||!(/^[a-f0-9]{32,128}$/i.test(config.appSecret??''))||!(/^[a-f0-9]{32,128}$/i.test(config.verifyToken??''))||!Number.isFinite(config.expiresAt)||config.expiresAt<=Date.now()||config.expiresAt>Date.now()+24*3600000||!Number.isInteger(config.port)||config.port<1024||config.port>65535)deny('SMOKE_CONFIG_INVALID');
 return Object.freeze(config);
}
const digest=(cfg,value)=>createHmac('sha256',cfg.appSecret).update('tala/smoke/v1|'+value).digest('hex');
export function initSmokeDb(db){
 db.exec("PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS context (scope TEXT PRIMARY KEY, space TEXT, ts INTEGER NOT NULL, until_ms INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, scope TEXT NOT NULL, ts INTEGER NOT NULL, reply TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('queued','sending','accepted','uncertain','expired'))); UPDATE inbox SET state='uncertain' WHERE state='sending'; UPDATE inbox SET state='expired' WHERE state='queued';");
}
const staticCustomerReply=m=>{
 const text=m.text.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
 if(m.kind==='button'&&text==='food.catalog'||/^(restaurantes|catalogo|comida)$/.test(text)||/^(buscar|quiero|se me antoja|tienen)\s+/.test(text))return {type:'text',body:'Estás probando la conexión real de TALA EATS. El catálogo comercial todavía no está habilitado. Escribe inicio para regresar.'};
 if(text==='carrito'||text==='entrega a domicilio'||text==='food.orders'||text==='mis pedidos')return {type:'text',body:'Esta función se habilitará después de certificar el backend. En esta prueba no hay pedidos, ubicaciones ni cobros. Escribe inicio para regresar.'};
 return {type:'text',body:'Conexión de prueba activa. Escribe inicio para ver el menú o cambiar perfil para elegir otro espacio.'};
};
export function acceptSmokeBatch(db,cfg,messages,now=Date.now()){
 if(now>=cfg.expiresAt)deny('SMOKE_EXPIRED');
 const scope=digest(cfg,cfg.wabaId+'|'+cfg.phoneNumberId+'|'+cfg.tester);
 db.exec('BEGIN IMMEDIATE');
 try{
  for(const m of messages){
   if(m.sender!==cfg.tester||!serviceWindowOpen(m.timestamp,now)||m.kind&&m.kind!=='button')continue;
   const key=digest(cfg,cfg.phoneNumberId+'|'+m.providerId);
   if(db.prepare('SELECT 1 FROM inbox WHERE id=?').get(key))continue;
   const last=db.prepare('SELECT space,ts,until_ms FROM context WHERE scope=?').get(scope);
   if(last&&last.ts>Number(m.timestamp))continue;
   const capacity=db.prepare('SELECT count(*) AS n FROM inbox WHERE scope=?').get(scope);
   if(capacity.n>=2000)deny('SMOKE_CAPACITY_REACHED');
   const nav=navigateBot(last&&last.until_ms>now?last.space:null,m);
   const reply='reply' in nav?nav.reply:staticCustomerReply(nav.message);
   // Only static bot replies and HMAC identifiers are stored. No incoming text or coordinates.
   db.prepare('INSERT INTO inbox(id,scope,ts,reply,state) VALUES(?,?,?,?,?)').run(key,scope,Number(m.timestamp),JSON.stringify(reply),'queued');
   db.prepare('INSERT INTO context(scope,space,ts,until_ms) VALUES(?,?,?,?) ON CONFLICT(scope) DO UPDATE SET space=excluded.space,ts=excluded.ts,until_ms=excluded.until_ms').run(scope,nav.space,Number(m.timestamp),now+1800000);
  }
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
}
export async function sendSmokeOne(db,cfg,fetcher=fetch){
 const scope=digest(cfg,cfg.wabaId+'|'+cfg.phoneNumberId+'|'+cfg.tester);
 const r=db.prepare("SELECT id,ts,reply FROM inbox WHERE scope=? AND state='queued' ORDER BY rowid LIMIT 1").get(scope);
 if(!r)return 'empty';
 if(Date.now()>=cfg.expiresAt||!serviceWindowOpen(String(r.ts))){db.prepare("UPDATE inbox SET state='expired' WHERE id=? AND state='queued'").run(r.id);return 'expired';}
 const claim=db.prepare("UPDATE inbox SET state='sending' WHERE id=? AND state='queued'").run(r.id);
 if(claim.changes!==1)return 'empty';
 let state='uncertain';
 try{
  const request=graphMessageRequest(cfg.phoneNumberId,cfg.graphVersion,cfg.tester,JSON.parse(r.reply));
  const res=await fetcher(request.url,{method:'POST',headers:{Authorization:'Bearer '+cfg.token,'Content-Type':'application/json'},body:JSON.stringify(request.body),signal:AbortSignal.timeout(8000),redirect:'error'});
  const data=await res.json();
  if(res.ok&&typeof data.messages?.[0]?.id==='string'&&/^wamid\./.test(data.messages[0].id))state='accepted';
 }catch{/* Ambiguous provider result: no automatic retry. */}
 db.prepare("UPDATE inbox SET state=? WHERE id=? AND state='sending'").run(state,r.id);
 return state;
}
export function smokeHandler(db,cfg){
 return async(req,res)=>{
  const send=(status,body)=>{res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});res.end(body);};
  try{
   if(Date.now()>=cfg.expiresAt)return send(503,'Test expired');
   if(!req.url?.startsWith('/')||req.url.startsWith('//')||req.url.length>2048)return send(400,'Bad request');
   const url=new URL(req.url,'http://localhost');
   if(url.pathname==='/health'&&req.method==='GET')return send(200,'TALA EATS WhatsApp test only');
   if(url.pathname!==WHATSAPP_PATH)return send(404,'Not found');
   if(req.method==='GET'){
    const p=url.searchParams,mode=p.getAll('hub.mode'),token=p.getAll('hub.verify_token'),challenge=p.getAll('hub.challenge');
    return mode.length===1&&mode[0]==='subscribe'&&token.length===1&&eq(token[0],cfg.verifyToken)&&challenge.length===1&&/^[0-9]{1,100}$/.test(challenge[0])?send(200,challenge[0]):send(403,'Forbidden');
   }
   if(req.method!=='POST')return send(405,'Method not allowed');
   if(url.search||!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')||(req.headers['content-encoding']!==undefined&&req.headers['content-encoding']!=='identity'))return send(415,'Unsupported');
   let n=0;const chunks=[];
   for await(const chunk of req){n+=chunk.length;if(n>262144)return send(413,'Too large');chunks.push(chunk);}
   const raw=Buffer.concat(chunks);
   if(!signatureValid(raw,req.headers['x-hub-signature-256'],cfg.appSecret))return send(403,'Forbidden');
   let messages;try{messages=parseInbound(raw,{wabaId:cfg.wabaId,phoneNumberId:cfg.phoneNumberId,allowedSenders:[cfg.tester]});}catch{return send(400,'Rejected');}
   acceptSmokeBatch(db,cfg,messages);
   return send(200,'EVENT_RECEIVED');
  }catch{if(!res.headersSent&&!res.destroyed)send(503,'Unavailable');}
 };
}
async function main(){
 const cfg=readSmokeConfig();
 process.umask(0o077);
 const dir=join(homedir(),'.local','state','tala-whatsapp-smoke');mkdirSync(dir,{recursive:true,mode:0o700});
 const st=lstatSync(dir);if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==process.getuid()||(st.mode&0o077)!==0)deny('SMOKE_STATE_DENIED');
 const path=join(dir,cfg.phoneNumberId+'.sqlite');
 if(existsSync(path)){const s=lstatSync(path);if(!s.isFile()||s.isSymbolicLink()||s.uid!==process.getuid()||(s.mode&0o077)!==0)deny('SMOKE_STATE_DENIED');}
 const db=new DatabaseSync(path);chmodSync(path,0o600);initSmokeDb(db);
 const server=createServer({requestTimeout:10000,headersTimeout:5000},smokeHandler(db,cfg));let busy=false;
 const timer=setInterval(async()=>{if(busy||Date.now()>=cfg.expiresAt)return;busy=true;try{await sendSmokeOne(db,cfg);}catch{console.error('SMOKE_WORKER_ERROR');}finally{busy=false;}},500);
 server.listen(cfg.port,'127.0.0.1',()=>console.log('TALA_WHATSAPP_SMOKE_LOOPBACK_READY'));
 const stop=()=>{clearInterval(timer);server.close(()=>process.exit(0));};
 process.once('SIGINT',stop);process.once('SIGTERM',stop);
 setTimeout(stop,Math.max(1,cfg.expiresAt-Date.now())).unref();
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('SMOKE_START_DENIED');process.exitCode=1;});
