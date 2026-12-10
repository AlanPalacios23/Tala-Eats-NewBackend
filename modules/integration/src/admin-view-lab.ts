/** Independent, loopback-only, read-only administration view. No Telegram
 * roles, customer identifiers, addresses, provider credentials or mutations. */
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {Pool} from 'pg';
import {timingSafeEqual,createHash} from 'node:crypto';
import {requireLabAccountRole} from '../../users/src/auth.js';
const ORDER_STATES=['awaiting_payment','received','confirmed','preparing','ready','assigned','picked_up','on_the_way','delivered','cancelled'] as const;
const CHECKOUT_STATES=['started','reserved','order_created','payment_created','verified','review','expired'] as const;
type Counts=Record<string,number>;
export type AdminSnapshot={orders:Counts;checkout:Counts;asOf:string;testOnly:true;commercialReady:false};
export type AdminView={authenticateHost:(req:IncomingMessage)=>Promise<{canReadAdmin?:boolean}|null>;read:()=>Promise<AdminSnapshot>};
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
const HTML='<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TALA EATS · Administración LAB</title><link rel="stylesheet" href="/admin-lab/style.css"><script src="/admin-lab/app.js" defer></script></head><body><main><header><strong>TALA EATS</strong><span>Administración · LAB</span></header><h1>Resumen operativo</h1><p class="subtitle">Monitoreo interno de pedidos y pagos de prueba.</p><nav aria-label="Secciones"><a href="#overview">Resumen</a><a href="#orders-title">Pedidos</a><a href="#payments-title">Pagos</a></nav><p id="status" role="status" aria-live="polite">Consultando datos…</p><button id="refresh">Actualizar resumen</button><section aria-labelledby="overview"><h2 id="overview">Actividad general</h2><div id="summary" class="metrics"></div></section><details class="admin-details"><summary id="orders-title">Pedidos con tarjeta</summary><p class="subtitle">Distribución por estado · Acumulado del laboratorio</p><div id="orders" class="metrics"></div></details><details class="admin-details"><summary id="payments-title">Conciliación Stripe TEST</summary><p class="subtitle">Operaciones de checkout, no ingresos ni saldo disponible.</p><div id="checkout" class="metrics"></div></details><footer>Solo lectura · Entorno aislado. Los contadores corresponden a datos de prueba; las consultas entre módulos no constituyen una instantánea contable atómica. Sin operaciones comerciales.</footer></main></body></html>';
const CSS=':root{color-scheme:light dark;font:16px system-ui,sans-serif;--accent:#d52d4a}*{box-sizing:border-box}body{margin:0}main{max-width:960px;margin:auto;padding:24px 16px}header{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid #8885;padding:12px 0}header strong{letter-spacing:-.5px;font-size:24px}header span,footer,#status{font-size:14px;color:GrayText}h1{font-size:clamp(26px,5vw,36px);margin:28px 0 8px}h2{font-size:20px}section{margin-top:24px}.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:12px}.metric{border:1px solid #8885;border-radius:16px;padding:16px;display:grid;gap:8px;min-width:0}.metric span{font-size:14px;color:GrayText}.metric strong{font-size:28px;font-variant-numeric:tabular-nums}button{min-height:48px;padding:12px 20px;border:0;border-radius:12px;background:var(--accent);color:white;font:inherit;font-weight:700}button:disabled{opacity:.6}button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}nav{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0}nav a{display:inline-flex;align-items:center;min-height:44px;padding:8px 15px;border-radius:24px;border:1px solid #8885;color:inherit;text-decoration:none;font-weight:650}nav a:focus-visible{outline:2px solid var(--accent);outline-offset:3px}.subtitle{color:GrayText;line-height:1.5;margin:0 0 14px}.summary-metric{border-top:3px solid var(--accent)}#summary .metric strong{font-size:34px}h2,summary{scroll-margin-top:16px}.admin-details{margin-top:20px;border:1px solid #8885;border-radius:16px;padding:12px 16px}.admin-details summary{cursor:pointer;min-height:44px;padding:10px 0;font-size:20px;font-weight:700}.admin-details summary:focus-visible{outline:2px solid var(--accent);outline-offset:3px}@media(max-width:360px){header{flex-wrap:wrap}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.metric{padding:12px}.metric span{overflow-wrap:anywhere}}footer{margin-top:32px;border-top:1px solid #8885;padding-top:16px;line-height:1.5}';
const JS="(function adminClient(){\n const $=(id)=>document.getElementById(id);\n const button=$('refresh'),status=$('status');\n const labels={awaiting_payment:'Pendientes de pago',received:'Recibidos',confirmed:'Aceptados',preparing:'En preparación',ready:'Listos',assigned:'Asignados',picked_up:'Recogidos',on_the_way:'En camino',delivered:'Entregados',cancelled:'Cancelados',started:'Iniciados',reserved:'Reservados',order_created:'Pedido creado',payment_created:'Pago pendiente',verified:'Conciliados',review:'En revisión',expired:'Vencidos'};\n const orderKeys=['awaiting_payment','received','confirmed','preparing','ready','assigned','picked_up','on_the_way','delivered','cancelled'],checkoutKeys=['started','reserved','order_created','payment_created','verified','review','expired'];\n let busy=false;\n const read=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid');const o=v;const out={};for(const k of keys){const n=o[k];if(typeof n!=='number'||!Number.isSafeInteger(n)||n<0)throw Error('invalid');out[k]=n}return out};\n const sum=(o,keys)=>keys.reduce((n,k)=>n+(o[k]??0),0);\n function render(id,items,summary=false){const root=$(id);root.replaceChildren();for(const [label,value] of items){const card=document.createElement('article'),name=document.createElement('span'),count=document.createElement('strong');card.className=summary?'metric summary-metric':'metric';name.textContent=label;count.textContent=String(value);card.append(name,count);root.append(card)}}\n const clear=()=>{for(const id of ['summary','orders','checkout'])$(id).replaceChildren()};\n async function refresh(){if(busy)return;busy=true;button.disabled=true;status.textContent='Actualizando…';const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);try{\n  const r=await fetch('/admin-lab/snapshot',{cache:'no-store',signal:controller.signal});if(!r.ok)throw Error('unavailable');const d=await r.json();if(d.testOnly!==true||d.commercialReady!==false||!Number.isFinite(Date.parse(d.asOf)))throw Error('invalid');\n  const orders=read(d.orders,orderKeys),checkout=read(d.checkout,checkoutKeys);\n  render('summary',[['Pedidos activos',sum(orders,['received','confirmed','preparing','ready','assigned','picked_up','on_the_way'])],['Entregados',orders.delivered??0],['Checkout en revisión',checkout.review??0],['Pagos conciliados',checkout.verified??0]],true);\n  render('orders',orderKeys.map(k=>[labels[k],orders[k]]));render('checkout',checkoutKeys.map(k=>[labels[k],checkout[k]]));\n  status.textContent='Datos de prueba · Última consulta '+new Date(d.asOf).toLocaleTimeString('es-MX');\n }catch{clear();status.textContent='No pudimos verificar los datos. Actualiza para volver a consultar.'}finally{clearTimeout(timeout);busy=false;button.disabled=false}}\n for(const link of document.querySelectorAll('nav a'))link.addEventListener('click',()=>{const target=document.getElementById(link.hash.slice(1));if(target?.parentElement?.tagName==='DETAILS')target.parentElement.open=true});button.onclick=refresh;refresh();\n})();";
export async function handleAdminView(req:IncomingMessage,res:ServerResponse,view:AdminView){
 const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
 const respond=(code:number,type:string,body:string,extra:Record<string,string>={})=>{res.writeHead(code,{...headers,'Content-Type':type,...extra});res.end(body);};
 const host=req.headers.host??'';
 if(!/^127\.0\.0\.1:\d{1,5}$/.test(host)||Number(host.split(':')[1])!==req.socket.localPort||req.headers.forwarded||Object.keys(req.headers).some(k=>k.startsWith('x-forwarded-'))||req.headers['sec-fetch-site']==='cross-site'){respond(403,'text/plain','Acceso local requerido');return;}
 if(req.method!=='GET'){respond(405,'text/plain','Solo lectura');return;}
 try{
  const who=await view.authenticateHost(req);
  if(who?.canReadAdmin!==true){respond(401,'text/plain','Acceso requerido',{'WWW-Authenticate':'Basic realm="TALA EATS LAB", charset="UTF-8"'});return;}
  switch(req.url){
   case '/admin-lab/':respond(200,'text/html; charset=utf-8',HTML);return;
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
