/** Independent, loopback-only, read-only administration view. No Telegram
 * roles, customer identifiers, addresses, provider credentials or mutations. */
import type {IncomingMessage,ServerResponse} from 'node:http';
import {creceAdminBrowserScript} from './crece-admin-browser-lab.js';
import type {Pool} from 'pg';
import {timingSafeEqual,createHash} from 'node:crypto';
import {requireLabAccountRole,loginLabUser,logoutLabSession} from '../../users/src/auth.js';
const ORDER_STATES=['awaiting_payment','received','confirmed','preparing','ready','assigned','picked_up','on_the_way','delivered','cancelled'] as const;
const CHECKOUT_STATES=['started','reserved','order_created','payment_created','verified','review','expired'] as const;
type Counts=Record<string,number>;
export type AdminSnapshot={orders:Counts;checkout:Counts;asOf:string;testOnly:true;commercialReady:false};
type IncidentDecision='contact_customer'|'review_reattempt'|'custody_review';
type IncidentRow={orderId:string;incidentId:string;reason:string;reportedAt:string;status:string;version:string;reviewDecision?:string|null};
type IncidentPort={review?:(input:{sessionToken:string;orderId:string;incidentId:string;expectedVersion:string;decision:IncidentDecision})=>Promise<{orderId:string;incidentId:string;reviewRecorded:true;replayed:boolean;testOnly:true;commercialReady:false}>;list:(sessionToken:string)=>Promise<{incidents:IncidentRow[];testOnly:true;commercialReady:false}>;close:(input:{sessionToken:string;orderId:string;incidentId:string;expectedVersion:string})=>Promise<{orderId:string;incidentId:string;closed:true;replayed:boolean;testOnly:true;commercialReady:false}>};
type BrowserLogin={login:(input:{email:string;password:string;totpCode:string})=>Promise<string>;logout:(token:string)=>Promise<void>};
type CreceAdminPort=Pick<ReturnType<typeof import('../adapters/crece-enrollment-gateway-lab.js').createCreceEnrollmentLab>,'listForAdmin'|'review'|'listAdminAssistance'|'reviewAssistance'|'remediateAssistance'>;
export type AdminView={authenticateHost:(req:IncomingMessage)=>Promise<{canReadAdmin?:boolean}|null>;read:()=>Promise<AdminSnapshot>;browserLogin?:BrowserLogin;incidents?:IncidentPort;crece?:CreceAdminPort};
export function adminEnabled(env:Record<string,string|undefined>){
 return env.NODE_ENV==='test'&&env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&env.CORE_V2_INTEGRATION_WRITES_ENABLED==='false'&&env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED==='false'&&env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED==='false'&&env.TALA_ADMIN_VIEW_APPROVAL==='I_APPROVE_LOCAL_READ_ONLY_ADMIN_LAB';
}
async function counts(pool:Pool,name:string,sql:string,states:readonly string[]){
 const c=await pool.connect();
 try{
  await c.query('BEGIN READ ONLY');await c.query("SET LOCAL statement_timeout='3000ms'");
  const db=(await c.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(db?.db!==name||db.local!==true)throw Error('M11_ADMIN_DB_ONLY');
  const result=Object.fromEntries(states.map(s=>[s,0]));
  for(const row of (await c.query<{state:string;count:number}>(sql)).rows){if(Object.hasOwn(result,row.state)&&Number.isSafeInteger(row.count)&&row.count>=0)result[row.state]=row.count;}
  await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
export async function readAdminSnapshotLab(pools:{ordersPool:Pool;integrationPool:Pool}):Promise<AdminSnapshot>{
 if(!adminEnabled(process.env))throw Error('M11_ADMIN_DISABLED');
 const [orders,checkout]=await Promise.all([
  counts(pools.ordersPool,'tala_core_v2_test',"SELECT status AS state,count(*)::int AS count FROM tala_core_v2.orders WHERE payment_method='stripe' GROUP BY status",ORDER_STATES),
  counts(pools.integrationPool,'tala_integration_v2_test',"SELECT state,count(*)::int AS count FROM tala_integration_v2.stripe_test_checkout_intents GROUP BY state",CHECKOUT_STATES)
 ]);
 return {orders,checkout,asOf:new Date().toISOString(),testOnly:true,commercialReady:false};
}
// Local browser access is independent of Telegram identities. Never accept
// credentials in URLs, forwarded requests, cookies or a client-supplied role.
export function createLocalAdminAuthenticator(secret:string){
 if(!/^[a-f0-9]{64}$/.test(secret))throw Error('M11_ADMIN_SECRET_INVALID');
 const expected=createHash('sha256').update('admin:'+secret).digest();
 return async(req:IncomingMessage)=>{
  const header=req.headers.authorization??'';
  if(!/^Basic [A-Za-z0-9+/=]{1,256}$/.test(header))return null;
  const raw=Buffer.from(header.slice(6),'base64');
  return timingSafeEqual(createHash('sha256').update(raw).digest(),expected)?{canReadAdmin:true}:null;
 };
}
/** Runtime authentication uses M4's existing MFA-verified, revocable staff
 * or owner session. The legacy injected secret authenticator is for fixtures.
 * Local Basic transport carries an opaque session token, never a password/TOTP.
 */
export function createM4AdminAuthenticator(pool:Pool,secret:Buffer){
 if(secret.length!==32)throw Error('M11_ADMIN_M4_CONFIG_INVALID');
 return async(req:IncomingMessage)=>{
  if(!adminEnabled(process.env)||process.env.TALA_ADMIN_M4_APPROVAL!=='I_APPROVE_M4_PRIVILEGED_SESSION_ONLY')return null;
  const header=req.headers.authorization??'';
  if(!/^Basic [A-Za-z0-9+/=]{1,128}$/.test(header))return null;
  const value=Buffer.from(header.slice(6),'base64').toString('utf8');
  const match=/^admin:([A-Za-z0-9_-]{43})$/.exec(value);if(!match)return null;
  try{
   const db=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
   if(db?.db!=='tala_users_v2_test'||db.local!==true)return null;
   await requireLabAccountRole(pool,{sessionToken:match[1]!,secret,allowedRoles:['staff','owner']});
   return {canReadAdmin:true};
  }catch{return null;}
 };
}
const COOKIE='tala_admin_lab';
function cookieToken(req:IncomingMessage){
 const values=(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));
 return values.length===1&&new RegExp('^'+COOKIE+'=[A-Za-z0-9_-]{43}$').test(values[0]!)?values[0]!.slice(COOKIE.length+1):null;
}
export function createM4AdminBrowserLogin(pool:Pool,secret:Buffer,totpSecret:Buffer){
 if(secret.length!==32||totpSecret.length!==32)throw Error('M11_ADMIN_M4_CONFIG_INVALID');
 const authenticate=createM4AdminAuthenticator(pool,secret);
 let busy=false;
 async function check(){
  if(!adminEnabled(process.env)||process.env.TALA_ADMIN_M4_APPROVAL!=='I_APPROVE_M4_PRIVILEGED_SESSION_ONLY')throw Error('M11_ADMIN_DISABLED');
  const db=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(db?.db!=='tala_users_v2_test'||db.local!==true)throw Error('M11_ADMIN_DB_ONLY');
 }
 return {
  authenticateHost:async(req:IncomingMessage)=>{
   const token=cookieToken(req);if(!token)return null;
   // No Basic authentication fallback in browser runtime.
   return authenticate({headers:{authorization:'Basic '+Buffer.from('admin:'+token).toString('base64')}} as IncomingMessage);
  },
  browserLogin:{
   async login(input:{email:string;password:string;totpCode:string}){
    if(busy)throw Error('M11_ADMIN_BUSY');busy=true;
    let token:string|undefined;
    try{
     await check();
     if(!/^[0-9]{6}$/.test(input.totpCode)||!input.email||input.email.length>254||!input.password||Buffer.byteLength(input.password)>256)throw Error('M11_ADMIN_CREDENTIALS');
     const session=await loginLabUser(pool,{...input,secret,totpSecret});token=session.sessionToken;
     await requireLabAccountRole(pool,{sessionToken:token,secret,allowedRoles:['staff','owner']});
     return token;
    }catch(e){if(token)await logoutLabSession(pool,{sessionToken:token,secret}).catch(()=>{});throw e;}finally{busy=false;}
   },
   async logout(token:string){await check();await logoutLabSession(pool,{sessionToken:token,secret});}
  } satisfies BrowserLogin
 };
}
const LOGIN_HTML=(failed=false)=>'<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TALA EATS · Acceso administrativo</title><link rel="stylesheet" href="/admin-lab/style.css"></head><body><main><header><strong>TALA EATS</strong><span>Administración · LAB</span></header><section class="login-panel"><h1>Acceso administrativo</h1><p class="subtitle">Inicia sesión con tu cuenta M4 autorizada y tu código de autenticación.</p>'+(failed?'<p role="alert">No pudimos verificar tu acceso. Revisa tus datos o inténtalo más tarde.</p>':'')+'<form action="/admin-lab/login" method="post"><label>Correo electrónico<input name="email" type="email" maxlength="254" autocomplete="username" required></label><label>Contraseña<input name="password" type="password" maxlength="256" autocomplete="current-password" required></label><label>Código de autenticación<input name="totpCode" type="text" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" autocomplete="one-time-code" required></label><button type="submit">Iniciar sesión</button></form></section><footer>Entorno de laboratorio local. No se permite registro ni administración comercial.</footer></main></body></html>';
async function readLogin(req:IncomingMessage){
 if((req.headers['content-type']??'').split(';')[0]?.trim().toLowerCase()!=='application/x-www-form-urlencoded')throw Error('M11_ADMIN_REQUEST_INVALID');
 const chunks:Buffer[]=[];let size=0;
 for await(const part of req){const b=Buffer.isBuffer(part)?part:Buffer.from(part);size+=b.length;if(size>4096)throw Error('M11_ADMIN_REQUEST_INVALID');chunks.push(b);}
 const p=new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
 if([...p.keys()].length!==3||['email','password','totpCode'].some(k=>p.getAll(k).length!==1))throw Error('M11_ADMIN_REQUEST_INVALID');
 return {email:p.get('email')!,password:p.get('password')!,totpCode:p.get('totpCode')!};
}
const HTML='<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TALA EATS · Administración LAB</title><link rel="stylesheet" href="/admin-lab/style.css"><script src="/admin-lab/app.js" defer></script></head><body><main><header><strong>TALA EATS</strong><span>Administración · LAB</span></header><h1>Resumen operativo</h1><p class="subtitle">Monitoreo interno de pedidos y pagos de prueba.</p><nav aria-label="Secciones"><a href="#overview">Resumen</a><a href="#orders-title">Pedidos</a><a href="#payments-title">Pagos</a></nav><p id="status" role="status" aria-live="polite">Consultando datos…</p><button id="refresh">Actualizar resumen</button><section aria-labelledby="overview"><h2 id="overview">Actividad general</h2><div id="summary" class="metrics"></div></section><details class="admin-details"><summary id="orders-title">Pedidos con tarjeta</summary><p class="subtitle">Distribución por estado · Acumulado del laboratorio</p><div id="orders" class="metrics"></div></details><details class="admin-details"><summary id="payments-title">Conciliación Stripe TEST</summary><p class="subtitle">Operaciones de checkout, no ingresos ni saldo disponible.</p><div id="checkout" class="metrics"></div></details><footer>Solo lectura · Entorno aislado. Los contadores corresponden a datos de prueba; las consultas entre módulos no constituyen una instantánea contable atómica. Sin operaciones comerciales.</footer></main></body></html>';
const CSS=':root{color-scheme:light dark;font:16px system-ui,sans-serif;--accent:#d52d4a}*{box-sizing:border-box}body{margin:0}main{max-width:960px;margin:auto;padding:24px 16px}header{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid #8885;padding:12px 0}header strong{letter-spacing:-.5px;font-size:24px}header span,footer,#status{font-size:14px;color:GrayText}h1{font-size:clamp(26px,5vw,36px);margin:28px 0 8px}h2{font-size:20px}section{margin-top:24px}.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:12px}.metric{border:1px solid #8885;border-radius:16px;padding:16px;display:grid;gap:8px;min-width:0}.metric span{font-size:14px;color:GrayText}.metric strong{font-size:28px;font-variant-numeric:tabular-nums}button{min-height:48px;padding:12px 20px;border:0;border-radius:12px;background:var(--accent);color:white;font:inherit;font-weight:700}button:disabled{opacity:.6}button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}nav{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0}nav a{display:inline-flex;align-items:center;min-height:44px;padding:8px 15px;border-radius:24px;border:1px solid #8885;color:inherit;text-decoration:none;font-weight:650}nav a:focus-visible{outline:2px solid var(--accent);outline-offset:3px}.subtitle{color:GrayText;line-height:1.5;margin:0 0 14px}.summary-metric{border-top:3px solid var(--accent)}#summary .metric strong{font-size:34px}h2,summary{scroll-margin-top:16px}.admin-details{margin-top:20px;border:1px solid #8885;border-radius:16px;padding:12px 16px}.admin-details summary{cursor:pointer;min-height:44px;padding:10px 0;font-size:20px;font-weight:700}.admin-details summary:focus-visible{outline:2px solid var(--accent);outline-offset:3px}@media(max-width:360px){header{flex-wrap:wrap}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.metric{padding:12px}.metric span{overflow-wrap:anywhere}} .login-panel{max-width:420px;margin:32px auto}.login-panel form{display:grid;gap:16px}.login-panel label{display:grid;gap:7px;font-weight:650}.login-panel input{width:100%;min-height:48px;border:1px solid #8888;border-radius:12px;padding:12px;font:inherit;color:inherit;background:transparent}.login-panel input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.login-panel [role=alert]{border:1px solid var(--accent);border-radius:12px;padding:12px}.admin-logout{margin-top:14px} .admin-logout button{background:transparent;color:inherit;border:1px solid #8888}footer{margin-top:32px;border-top:1px solid #8885;padding-top:16px;line-height:1.5}';
const JS="(function adminClient(){\n const $=(id)=>document.getElementById(id);\n const button=$('refresh'),status=$('status');\n const labels={awaiting_payment:'Pendientes de pago',received:'Recibidos',confirmed:'Aceptados',preparing:'En preparación',ready:'Listos',assigned:'Asignados',picked_up:'Recogidos',on_the_way:'En camino',delivered:'Entregados',cancelled:'Cancelados',started:'Iniciados',reserved:'Reservados',order_created:'Pedido creado',payment_created:'Pago pendiente',verified:'Conciliados',review:'En revisión',expired:'Vencidos'};\n const orderKeys=['awaiting_payment','received','confirmed','preparing','ready','assigned','picked_up','on_the_way','delivered','cancelled'],checkoutKeys=['started','reserved','order_created','payment_created','verified','review','expired'];\n let busy=false;\n const read=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid');const o=v;const out={};for(const k of keys){const n=o[k];if(typeof n!=='number'||!Number.isSafeInteger(n)||n<0)throw Error('invalid');out[k]=n}return out};\n const sum=(o,keys)=>keys.reduce((n,k)=>n+(o[k]??0),0);\n function render(id,items,summary=false){const root=$(id);root.replaceChildren();for(const [label,value] of items){const card=document.createElement('article'),name=document.createElement('span'),count=document.createElement('strong');card.className=summary?'metric summary-metric':'metric';name.textContent=label;count.textContent=String(value);card.append(name,count);root.append(card)}}\n const clear=()=>{for(const id of ['summary','orders','checkout'])$(id).replaceChildren()};\n async function refresh(){if(busy)return;busy=true;button.disabled=true;status.textContent='Actualizando…';const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);try{\n  const r=await fetch('/admin-lab/snapshot',{cache:'no-store',signal:controller.signal});if(!r.ok)throw Error('unavailable');const d=await r.json();if(d.testOnly!==true||d.commercialReady!==false||!Number.isFinite(Date.parse(d.asOf)))throw Error('invalid');\n  const orders=read(d.orders,orderKeys),checkout=read(d.checkout,checkoutKeys);\n  render('summary',[['Pedidos activos',sum(orders,['received','confirmed','preparing','ready','assigned','picked_up','on_the_way'])],['Entregados',orders.delivered??0],['Checkout en revisión',checkout.review??0],['Pagos conciliados',checkout.verified??0]],true);\n  render('orders',orderKeys.map(k=>[labels[k],orders[k]]));render('checkout',checkoutKeys.map(k=>[labels[k],checkout[k]]));\n  status.textContent='Datos de prueba · Última consulta '+new Date(d.asOf).toLocaleTimeString('es-MX');\n }catch{clear();status.textContent='No pudimos verificar los datos. Actualiza para volver a consultar.'}finally{clearTimeout(timeout);busy=false;button.disabled=false}}\n for(const link of document.querySelectorAll('nav a'))link.addEventListener('click',()=>{const target=document.getElementById(link.hash.slice(1));if(target?.parentElement?.tagName==='DETAILS')target.parentElement.open=true});button.onclick=refresh;refresh();\n})();";
const INCIDENT_JS="(()=>{const list=document.getElementById('incidents'),status=document.getElementById('incident-status'),refresh=document.getElementById('incident-refresh');if(!list||!status||!refresh)return;const reasons={customer_unreachable:'Cliente no localizado',unsafe_destination:'Destino inseguro',vehicle_issue:'Problema de vehículo',damaged_order:'Pedido dañado',other:'Otro'};let busy=false;async function load(){if(busy)return;busy=true;refresh.disabled=true;list.replaceChildren();try{const r=await fetch('/admin-lab/incidents',{cache:'no-store'});if(!r.ok)throw Error();const d=await r.json();if(d.testOnly!==true||d.commercialReady!==false||!Array.isArray(d.incidents))throw Error();for(const row of d.incidents){const item=document.createElement('article'),title=document.createElement('h3'),detail=document.createElement('p');title.textContent='Pedido #'+row.orderId.slice(0,8).toUpperCase();detail.textContent=(reasons[row.reason]||'Incidencia')+' · '+row.status+' · '+new Date(row.reportedAt).toLocaleString('es-MX');item.append(title,detail);if(row.status==='delivered'){const b=document.createElement('button');b.textContent='Cerrar incidencia verificada';b.onclick=async()=>{if(!confirm('¿Cerrar el reporte después de comprobar la entrega? No realiza reembolsos.'))return;b.disabled=true;try{const rr=await fetch('/admin-lab/incidents/close',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({orderId:row.orderId,incidentId:row.incidentId,expectedVersion:row.version})});if(!rr.ok)throw Error();const result=await rr.json();if(result.closed!==true||result.incidentId!==row.incidentId)throw Error();await load();}catch{status.textContent='No se verificó el cierre. La incidencia sigue abierta.';b.disabled=false}};item.append(b)}else{const note=document.createElement('p');note.textContent='Pendiente de revisión humana. No se modifica el pedido ni el pago.';item.append(note);const decisions={contact_customer:'Contactar al cliente',review_reattempt:'Evaluar nuevo intento',custody_review:'Revisar custodia y devolución'};if(row.reviewDecision){const prior=document.createElement('p');prior.textContent='Última revisión: '+(decisions[row.reviewDecision]||'Registrada');item.append(prior)}if(['picked_up','on_the_way'].includes(row.status)){const select=document.createElement('select');select.setAttribute('aria-label','Acción de revisión');for(const [value,label] of [['','Selecciona una acción'],...Object.entries(decisions)]){const opt=document.createElement('option');opt.value=value;opt.textContent=label;select.append(opt)}const b=document.createElement('button');b.textContent='Registrar revisión';b.onclick=async()=>{if(!select.value||!confirm('¿Registrar esta decisión de revisión? No cambia la custodia ni autoriza un reembolso.'))return;b.disabled=true;try{const rr=await fetch('/admin-lab/incidents/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({orderId:row.orderId,incidentId:row.incidentId,expectedVersion:row.version,decision:select.value})});if(!rr.ok)throw Error();const result=await rr.json();if(result.reviewRecorded!==true||result.incidentId!==row.incidentId)throw Error();await load()}catch{status.textContent='No se pudo registrar la revisión.';b.disabled=false}};item.append(select,b)}}list.append(item)}status.textContent=d.incidents.length?d.incidents.length+' incidencias abiertas':'No hay incidencias abiertas.'}catch{status.textContent='No se pudo consultar las incidencias.'}finally{busy=false;refresh.disabled=false}}refresh.onclick=load;load()})();";
export async function handleAdminView(req:IncomingMessage,res:ServerResponse,view:AdminView){
 const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"};
 const respond=(code:number,type:string,body:string,extra:Record<string,string>={})=>{res.writeHead(code,{...headers,'Content-Type':type,...extra});res.end(body);};
 const host=req.headers.host??'';
 if(!/^127\.0\.0\.1:\d{1,5}$/.test(host)||Number(host.split(':')[1])!==req.socket.localPort||req.headers.forwarded||Object.keys(req.headers).some(k=>k.startsWith('x-forwarded-'))||req.headers['sec-fetch-site']==='cross-site'){respond(403,'text/plain','Acceso local requerido');return;}
 try{
  if(view.browserLogin&&req.method==='POST'&&['/admin-lab/login','/admin-lab/logout'].includes(req.url??'')){
   if(req.headers.origin!=='http://'+host){respond(403,'text/plain','Origen no permitido');return;}
   const clear=COOKIE+'=; Path=/admin-lab/; HttpOnly; SameSite=Strict; Max-Age=0';
   if(req.url==='/admin-lab/logout'){
    const token=cookieToken(req);
    if(token)await view.browserLogin.logout(token);
    respond(303,'text/plain','Sesión cerrada',{Location:'/admin-lab/','Set-Cookie':clear});return;
   }
   try{
    const old=cookieToken(req);if(old)await view.browserLogin.logout(old);
    const token=await view.browserLogin.login(await readLogin(req));
    if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error('M11_ADMIN_SESSION_INVALID');
    respond(303,'text/plain','Acceso verificado',{Location:'/admin-lab/','Set-Cookie':COOKIE+'='+token+'; Path=/admin-lab/; HttpOnly; SameSite=Strict; Max-Age=900'});return;
   }catch{respond(401,'text/html; charset=utf-8',LOGIN_HTML(true),{'Set-Cookie':clear});return;}
  }
  if(req.url?.startsWith('/admin-lab/crece/')){
   if(!view.browserLogin||!view.crece||process.env.TALA_ADMIN_M4_APPROVAL!=='I_APPROVE_M4_PRIVILEGED_SESSION_ONLY'||process.env.TALA_CRECE_ADMIN_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_ADMIN_ONLY'){respond(404,'text/plain','No disponible');return;}
   const token=cookieToken(req);
   if(!token||(await view.authenticateHost(req))?.canReadAdmin!==true){respond(401,'text/plain','Acceso requerido');return;}
   if(req.method!=='POST'){respond(405,'text/plain','Método no permitido');return;}
   if(req.headers.origin!=='http://'+host){respond(403,'text/plain','Origen no permitido');return;}
   if((req.headers['content-type']??'').split(';')[0]!=='application/json'){respond(415,'text/plain','Formato no permitido');return;}
   const routes={
    '/admin-lab/crece/applications':{method:'listForAdmin',required:[],optional:['limit','status','cursor']},
    '/admin-lab/crece/application-review':{method:'review',required:['applicationId','operationId','decision'],optional:['reasonCode']},
    '/admin-lab/crece/assistance':{method:'listAdminAssistance',required:[],optional:['limit','status','cursor']},
    '/admin-lab/crece/assistance-review':{method:'reviewAssistance',required:['requestId','operationId','status'],optional:['note','evidenceSha256']},
    '/admin-lab/crece/assistance-remediation':{method:'remediateAssistance',required:['requestId','operationId','note','evidenceSha256'],optional:[]}
   } as const;
   const route=Object.hasOwn(routes,req.url)?routes[req.url as keyof typeof routes]:undefined;
   if(!route){respond(404,'text/plain','No disponible');return;}
   const chunks:Buffer[]=[];let size=0;
   for await(const part of req){const b=Buffer.isBuffer(part)?part:Buffer.from(part);size+=b.length;if(size>4096){respond(413,'text/plain','Solicitud demasiado grande');return;}chunks.push(b);}
   let input:Record<string,unknown>;
   try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{respond(400,'text/plain','Solicitud inválida');return;}
   const keys:readonly string[]=[...route.required,...route.optional];
   if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k))||route.required.some(k=>!Object.hasOwn(input,k))){respond(400,'text/plain','Solicitud inválida');return;}
   if(!adminEnabled(process.env)||process.env.TALA_CRECE_ADMIN_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_ADMIN_ONLY'||process.env.TALA_ADMIN_M4_APPROVAL!=='I_APPROVE_M4_PRIVILEGED_SESSION_ONLY'||(await view.authenticateHost(req))?.canReadAdmin!==true){respond(403,'text/plain','Acceso no autorizado');return;}
   try{
    // The existing gateway authenticates the M4 session, consumes M9 grants
    // and enforces immutable decisions, evidence, quotas and transitions.
    const result=await view.crece[route.method]({...input,sessionToken:token} as never);
    respond(200,'application/json; charset=utf-8',JSON.stringify({result,testOnly:true,commercialReady:false}));
   }catch{respond(409,'text/plain','No se pudo verificar la operación. Consulta el estado antes de repetir.');}
   return;
  }
  const reviewPath=req.url==='/admin-lab/incidents/review';
  const incidentPath=req.url==='/admin-lab/incidents'||req.url==='/admin-lab/incidents/close'||reviewPath;
  if(incidentPath){
   if(!view.browserLogin||!view.incidents||process.env.TALA_NATIVE_DELIVERY_INCIDENT_ADMIN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_INCIDENT_ADMIN_ONLY'){respond(404,'text/plain','No disponible');return;}
   const token=cookieToken(req),who=await view.authenticateHost(req);
   if(!token||who?.canReadAdmin!==true){respond(401,'text/plain','Acceso requerido');return;}
   if(req.method==='GET'&&req.url==='/admin-lab/incidents'){
    const d=await view.incidents.list(token);if(d.testOnly!==true||d.commercialReady!==false||!Array.isArray(d.incidents)||d.incidents.length>100)throw Error('M11_ADMIN_INVALID');
    respond(200,'application/json; charset=utf-8',JSON.stringify({incidents:d.incidents.map(({orderId,incidentId,reason,reportedAt,status,version,reviewDecision})=>({orderId,incidentId,reason,reportedAt,status,version,reviewDecision:reviewDecision??null})),testOnly:true,commercialReady:false}));return;
   }
   if(req.method!=='POST'||(!reviewPath&&req.url!=='/admin-lab/incidents/close')){respond(405,'text/plain','Método no permitido');return;}
   if(req.headers.origin!=='http://'+host){respond(403,'text/plain','Origen no permitido');return;}
   if((req.headers['content-type']??'').split(';')[0]!=='application/json'){respond(415,'text/plain','Formato no permitido');return;}
   const chunks:Buffer[]=[];let size=0;for await(const part of req){const b=Buffer.isBuffer(part)?part:Buffer.from(part);size+=b.length;if(size>1024){respond(413,'text/plain','Solicitud demasiado grande');return;}chunks.push(b);}
   let input;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{respond(400,'text/plain','Solicitud inválida');return;}
   const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
   if(!input||Object.keys(input).length!==(reviewPath?4:3)||typeof input.orderId!=='string'||!uuid.test(input.orderId)||typeof input.incidentId!=='string'||!uuid.test(input.incidentId)||typeof input.expectedVersion!=='string'||!/^[1-9][0-9]{0,18}$/.test(input.expectedVersion)){respond(400,'text/plain','Solicitud inválida');return;}
   if(reviewPath){
    if(!view.incidents.review){respond(404,'text/plain','No disponible');return;}
    if(!['contact_customer','review_reattempt','custody_review'].includes(input.decision)){respond(400,'text/plain','Decisión inválida');return;}
    try{const d=await view.incidents.review({sessionToken:token,orderId:input.orderId,incidentId:input.incidentId,expectedVersion:input.expectedVersion,decision:input.decision});if(d.reviewRecorded!==true||d.orderId!==input.orderId||d.incidentId!==input.incidentId||d.testOnly!==true||d.commercialReady!==false)throw Error('M11_ADMIN_INVALID');respond(200,'application/json; charset=utf-8',JSON.stringify({orderId:d.orderId,incidentId:d.incidentId,reviewRecorded:true,replayed:d.replayed===true,testOnly:true,commercialReady:false}));}catch{respond(409,'text/plain','No se verificó el registro. Conserva la incidencia abierta.');}return;
   }
   try{const d=await view.incidents.close({sessionToken:token,orderId:input.orderId,incidentId:input.incidentId,expectedVersion:input.expectedVersion});if(d.closed!==true||d.testOnly!==true||d.commercialReady!==false||d.orderId!==input.orderId||d.incidentId!==input.incidentId)throw Error('M11_ADMIN_INVALID');respond(200,'application/json; charset=utf-8',JSON.stringify({orderId:d.orderId,incidentId:d.incidentId,closed:true,replayed:d.replayed===true,testOnly:true,commercialReady:false}));}catch{respond(409,'text/plain','No se verificó el cierre. Conserva la incidencia abierta.');}return;
  }
  if(req.method!=='GET'){respond(405,'text/plain','Solo lectura');return;}
  if(view.browserLogin&&req.url==='/admin-lab/style.css'){respond(200,'text/css; charset=utf-8',CSS);return;}
  const who=await view.authenticateHost(req);
  if(view.browserLogin&&who?.canReadAdmin!==true&&req.url==='/admin-lab/'){respond(200,'text/html; charset=utf-8',LOGIN_HTML());return;}

  if(who?.canReadAdmin!==true){respond(401,'text/plain','Acceso requerido',view.browserLogin?{}:{'WWW-Authenticate':'Basic realm="TALA EATS LAB", charset="UTF-8"'});return;}
  switch(req.url){
   case '/admin-lab/':{let page=view.browserLogin?HTML.replace('</header>','</header><form class="admin-logout" method="post" action="/admin-lab/logout"><button type="submit">Cerrar sesión</button></form>'):HTML;if(view.browserLogin&&view.incidents&&process.env.TALA_NATIVE_DELIVERY_INCIDENT_ADMIN_APPROVAL==='I_APPROVE_ISOLATED_NATIVE_DELIVERY_INCIDENT_ADMIN_ONLY')page=page.replace('</head>','<script src="/admin-lab/incidents.js" defer></script></head>').replace('<footer>','<section aria-labelledby="incidents-title"><h2 id="incidents-title">Incidencias de entrega</h2><p>Solo se puede cerrar una incidencia con entrega y PIN verificados. Los demás casos requieren revisión humana.</p><button id="incident-refresh">Actualizar incidencias</button><p id="incident-status" role="status"></p><div id="incidents"></div></section><footer>');if(view.browserLogin&&view.crece&&cookieToken(req)&&process.env.TALA_ADMIN_M4_APPROVAL==='I_APPROVE_M4_PRIVILEGED_SESSION_ONLY'&&process.env.TALA_CRECE_ADMIN_APPROVAL==='I_APPROVE_ISOLATED_CRECE_ADMIN_ONLY')page=page.replace('</head>','<script src="/admin-lab/crece.js" defer></script></head>').replace('<footer>','<section aria-labelledby="crece-admin-title"><h2 id="crece-admin-title">TALA EATS Crece</h2><p>Afiliaciones y atención de beneficios de prueba. Revisa cada expediente y su entregable antes de registrar una decisión.</p><nav aria-label="Gestión Crece"><button id="crece-admin-applications" type="button">Afiliaciones</button><button id="crece-admin-assistance" type="button">Beneficios asistidos</button><button id="crece-admin-refresh" type="button">Actualizar</button></nav><p id="crece-admin-status" role="status" aria-live="polite"></p><div id="crece-admin-list" class="metrics"></div></section><footer>');respond(200,'text/html; charset=utf-8',page);return;}
   case '/admin-lab/crece.js':if(!view.browserLogin||!view.crece||!cookieToken(req)||process.env.TALA_ADMIN_M4_APPROVAL!=='I_APPROVE_M4_PRIVILEGED_SESSION_ONLY'||process.env.TALA_CRECE_ADMIN_APPROVAL!=='I_APPROVE_ISOLATED_CRECE_ADMIN_ONLY'){respond(404,'text/plain','No disponible');return;}respond(200,'text/javascript; charset=utf-8',creceAdminBrowserScript);return;
   case '/admin-lab/incidents.js':if(!view.browserLogin||!view.incidents){respond(404,'text/plain','No disponible');return;}respond(200,'text/javascript; charset=utf-8',INCIDENT_JS);return;
   case '/admin-lab/style.css':respond(200,'text/css; charset=utf-8',CSS);return;
   case '/admin-lab/app.js':respond(200,'text/javascript; charset=utf-8',JS);return;
   case '/admin-lab/snapshot':{
    const d=await view.read();
    // Only the allowlisted numeric projection may cross the browser boundary.
    const pick=(data:Counts,keys:readonly string[])=>Object.fromEntries(keys.map(k=>{const n=data[k];if(!Number.isSafeInteger(n)||n!<0)throw Error('M11_ADMIN_INVALID');return [k,n];}));
    if(d.testOnly!==true||d.commercialReady!==false||!Number.isFinite(Date.parse(d.asOf)))throw Error('M11_ADMIN_INVALID');
    respond(200,'application/json; charset=utf-8',JSON.stringify({orders:pick(d.orders,ORDER_STATES),checkout:pick(d.checkout,CHECKOUT_STATES),asOf:d.asOf,testOnly:true,commercialReady:false}));return;
   }
   default:respond(404,'text/plain','No disponible');
  }
 }catch{respond(503,'text/plain','Datos no disponibles');}
}


/** Internal operations only. Existing browser dashboard stays read-only.
 * Staff/owner identity comes from M4's MFA-verified session, never from a
 * caller-supplied role. A delivered closure is an audit fact, not a refund. */
type IncidentConfig=Pick<import('../adapters/stripe-test-checkout-lab.js').StripeTestLabConfig,'usersPool'|'usersPasswordPepper'|'ordersPool'|'integrationPool'|'restaurantsPool'|'paymentsPool'>;
async function incidentAdmin(c:IncidentConfig,sessionToken:string){
 if(!adminEnabled(process.env)||process.env.TALA_ADMIN_M4_APPROVAL!=='I_APPROVE_M4_PRIVILEGED_SESSION_ONLY'||process.env.TALA_NATIVE_DELIVERY_INCIDENT_ADMIN_APPROVAL!=='I_APPROVE_ISOLATED_NATIVE_DELIVERY_INCIDENT_ADMIN_ONLY')throw Error('M11_INCIDENT_ADMIN_DISABLED');
 for(const [pool,name] of [[c.usersPool,'tala_users_v2_test'],[c.ordersPool,'tala_core_v2_test']] as const){
  const db=(await pool.query<{db:string;local:boolean}>("SELECT current_database() AS db,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(db?.db!==name||db.local!==true)throw Error('M11_ADMIN_DB_ONLY');
 }
 return requireLabAccountRole(c.usersPool,{sessionToken,secret:c.usersPasswordPepper,allowedRoles:['staff','owner']});
}
export async function listOpenDeliveryIncidentsAdminLab(c:IncidentConfig,sessionToken:string){
 await incidentAdmin(c,sessionToken);
 const rows=await c.ordersPool.query<{order_id:string;incident_id:string;reason:string;reported_at:string;status:string;version:string;review_decision:string|null}>(`
 SELECT o.id AS order_id,e.data->>'incidentId' AS incident_id,e.data->>'reason' AS reason,e.occurred_at::text AS reported_at,o.status,o.version::text,
 (SELECT z.data->>'decision' FROM tala_core_v2.order_events z WHERE z.order_id=e.order_id AND z.actor_role='admin' AND z.data->>'type'='native_delivery_incident_reviewed' AND z.data->>'incidentId'=e.data->>'incidentId' ORDER BY z.id DESC LIMIT 1) AS review_decision
 FROM tala_core_v2.order_events e JOIN tala_core_v2.orders o ON o.id=e.order_id
 WHERE e.actor_role='driver' AND e.data->>'type'='native_delivery_incident_reported' AND o.fulfillment='delivery'
 AND NOT EXISTS(SELECT 1 FROM tala_core_v2.order_events z WHERE z.order_id=e.order_id AND z.actor_role='admin' AND z.data->>'type'='native_delivery_incident_closed' AND z.data->>'incidentId'=e.data->>'incidentId')
 ORDER BY e.id DESC LIMIT 100`);
 await incidentAdmin(c,sessionToken);
 return {incidents:rows.rows.map(x=>({orderId:x.order_id,incidentId:x.incident_id,reason:x.reason,reportedAt:x.reported_at,status:x.status,version:x.version,reviewDecision:x.review_decision})),testOnly:true as const,commercialReady:false as const};
}
export async function readDeliveryIncidentsAdminLab(c:IncidentConfig,input:{sessionToken:string;orderId:string}){
 const {validUuid}=await import('./events.js'),orderId=validUuid(input.orderId);
 await incidentAdmin(c,input.sessionToken);
 const rows=await c.ordersPool.query<{incident_id:string;reason:string;reported_at:string;closed:boolean}>(`
 SELECT e.data->>'incidentId' AS incident_id,e.data->>'reason' AS reason,e.occurred_at::text AS reported_at,
 EXISTS(SELECT 1 FROM tala_core_v2.order_events z WHERE z.order_id=e.order_id AND z.actor_role='admin' AND z.data->>'type'='native_delivery_incident_closed' AND z.data->>'incidentId'=e.data->>'incidentId') AS closed
 FROM tala_core_v2.order_events e WHERE e.order_id=$1 AND e.actor_role='driver' AND e.data->>'type'='native_delivery_incident_reported'
 ORDER BY e.id DESC LIMIT 100`,[orderId]);
 return {orderId,incidents:rows.rows.map(x=>({incidentId:x.incident_id,reason:x.reason,reportedAt:x.reported_at,closed:x.closed})),testOnly:true as const,commercialReady:false as const};
}
export async function closeDeliveredIncidentAdminLab(c:IncidentConfig,input:{sessionToken:string;orderId:string;incidentId:string;expectedVersion:string}){
 const {validUuid}=await import('./events.js'),orderId=validUuid(input.orderId),incidentId=validUuid(input.incidentId);
 if(!/^[1-9][0-9]{0,18}$/.test(input.expectedVersion))throw Error('M11_INCIDENT_VERSION_INVALID');
 const actor=await incidentAdmin(c,input.sessionToken);
 const {verifyStripeDelivery}=await import('../adapters/stripe-test-dispatch-lab.js');
 await verifyStripeDelivery(c,orderId,['delivered']);
 const eventKey=createHash('sha256').update('native-delivery-incident-closed:v1|'+orderId+'|'+incidentId).digest('hex');
 const db=await c.ordersPool.connect();
 try{
  await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='10000ms'");
  const o=(await db.query<{status:string;version:string;payment_status:string;fulfillment:string;payment_method:string}>('SELECT status,version::text,payment_status,fulfillment,payment_method FROM tala_core_v2.orders WHERE id=$1 FOR UPDATE',[orderId])).rows[0];
  if(!o||o.status!=='delivered'||o.payment_status!=='paid'||o.fulfillment!=='delivery'||o.payment_method!=='stripe')throw Error('M11_INCIDENT_TERMINAL_PROOF_REQUIRED');
  const reported=await db.query("SELECT 1 FROM tala_core_v2.order_events e JOIN tala_core_v2.order_driver_assignments a ON a.order_id=e.order_id AND a.driver_id=e.actor_id WHERE e.order_id=$1 AND e.actor_role='driver' AND e.data->>'type'='native_delivery_incident_reported' AND e.data->>'incidentId'=$2",[orderId,incidentId]);
  const handoff=await db.query("SELECT 1 FROM tala_core_v2.order_handoffs h JOIN tala_core_v2.order_events e ON e.order_id=h.order_id JOIN tala_core_v2.order_driver_assignments a ON a.order_id=e.order_id AND a.driver_id=e.actor_id WHERE h.order_id=$1 AND h.pin_consumed_at IS NOT NULL AND e.actor_role='driver' AND e.previous_status='on_the_way' AND e.new_status='delivered' AND e.data @> '{\"pinVerified\":true,\"paymentVerified\":true,\"paymentProvider\":\"stripe_test\",\"cashCollected\":false}'::jsonb",[orderId]);
  if(reported.rowCount!==1||handoff.rowCount!==1)throw Error('M11_INCIDENT_TERMINAL_PROOF_REQUIRED');
  const previous=(await db.query<{data:{incidentId:string;expectedVersion:string;outcome:string}}> ('SELECT data FROM tala_core_v2.order_events WHERE order_id=$1 AND event_key=$2 AND actor_role=\'admin\'',[orderId,eventKey])).rows[0];
  if(previous){
   if(previous.data.incidentId!==incidentId||previous.data.expectedVersion!==input.expectedVersion||previous.data.outcome!=='delivered_verified')throw Error('M11_INCIDENT_CLOSE_CONFLICT');
   await db.query('COMMIT');return {orderId,incidentId,closed:true as const,replayed:true as const,testOnly:true as const,commercialReady:false as const};
  }
  if(o.version!==input.expectedVersion)throw Error('ORDER_VERSION_CONFLICT');
  await db.query("INSERT INTO tala_core_v2.order_events(order_id,event_key,previous_status,new_status,actor_role,actor_id,data) VALUES($1,$2,'delivered','delivered','admin',$3,$4::jsonb)",[orderId,eventKey,actor.userId,JSON.stringify({type:'native_delivery_incident_closed',incidentId,expectedVersion:o.version,outcome:'delivered_verified',testOnly:true})]);
  await db.query('COMMIT');return {orderId,incidentId,closed:true as const,replayed:false as const,testOnly:true as const,commercialReady:false as const};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}

/** Audit-only review of an unresolved delivery. No physical or financial transition. */
export async function reviewOpenDeliveryIncidentAdminLab(c:IncidentConfig,input:{sessionToken:string;orderId:string;incidentId:string;expectedVersion:string;decision:IncidentDecision}){
 const {validUuid}=await import('./events.js'),orderId=validUuid(input.orderId),incidentId=validUuid(input.incidentId);
 if(!/^[1-9][0-9]{0,18}$/.test(input.expectedVersion)||!['contact_customer','review_reattempt','custody_review'].includes(input.decision))throw Error('M11_INCIDENT_REVIEW_INVALID');
 const actor=await incidentAdmin(c,input.sessionToken);
 const {verifyStripeDelivery}=await import('../adapters/stripe-test-dispatch-lab.js');
 await verifyStripeDelivery(c,orderId,['picked_up','on_the_way']);
 const eventKey=createHash('sha256').update(JSON.stringify(['native-delivery-incident-review:v1',orderId,incidentId,input.expectedVersion,input.decision])).digest('hex');
 const db=await c.ordersPool.connect();
 try{
  await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='10000ms'");
  const o=(await db.query<{status:string;version:string;payment_status:string;fulfillment:string;payment_method:string}>('SELECT status,version::text,payment_status,fulfillment,payment_method FROM tala_core_v2.orders WHERE id=$1 FOR UPDATE',[orderId])).rows[0];
  if(!o||!['picked_up','on_the_way'].includes(o.status)||o.payment_status!=='paid'||o.fulfillment!=='delivery'||o.payment_method!=='stripe')throw Error('M11_INCIDENT_REVIEW_STATE');
  const reported=await db.query("SELECT 1 FROM tala_core_v2.order_events e JOIN tala_core_v2.order_driver_assignments a ON a.order_id=e.order_id AND a.driver_id=e.actor_id WHERE e.order_id=$1 AND e.actor_role='driver' AND e.data->>'type'='native_delivery_incident_reported' AND e.data->>'incidentId'=$2 AND NOT EXISTS(SELECT 1 FROM tala_core_v2.order_events z WHERE z.order_id=e.order_id AND z.actor_role='admin' AND z.data->>'type'='native_delivery_incident_closed' AND z.data->>'incidentId'=$2)",[orderId,incidentId]);
  if(reported.rowCount!==1)throw Error('M11_INCIDENT_REVIEW_SCOPE');
  if(o.version!==input.expectedVersion)throw Error('ORDER_VERSION_CONFLICT');
  await incidentAdmin(c,input.sessionToken);
  const prior=await db.query('SELECT 1 FROM tala_core_v2.order_events WHERE order_id=$1 AND event_key=$2 AND actor_role=\'admin\'',[orderId,eventKey]);
  if(prior.rowCount===1){await db.query('COMMIT');return {orderId,incidentId,reviewRecorded:true as const,replayed:true,testOnly:true as const,commercialReady:false as const};}
  await db.query("INSERT INTO tala_core_v2.order_events(order_id,event_key,previous_status,new_status,actor_role,actor_id,data) VALUES($1,$2,$3,$3,'admin',$4,$5::jsonb)",[orderId,eventKey,o.status,actor.userId,JSON.stringify({type:'native_delivery_incident_reviewed',incidentId,expectedVersion:o.version,decision:input.decision,testOnly:true})]);
  await db.query('COMMIT');return {orderId,incidentId,reviewRecorded:true as const,replayed:false,testOnly:true as const,commercialReady:false as const};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}
