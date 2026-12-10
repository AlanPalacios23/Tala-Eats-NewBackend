/** Independent, loopback-only, read-only administration view. No Telegram
 * roles, customer identifiers, addresses, provider credentials or mutations. */
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {Pool} from 'pg';
import {timingSafeEqual,createHash} from 'node:crypto';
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
const HTML='<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TALA EATS · Administración LAB</title><link rel="stylesheet" href="/admin-lab/style.css"><script src="/admin-lab/app.js" defer></script></head><body><main><header><strong>TALA EATS</strong><span>Administración · LAB</span></header><h1>Resumen operativo</h1><p id="status" role="status" aria-live="polite">Consultando datos…</p><button id="refresh">Actualizar resumen</button><section aria-labelledby="orders-title"><h2 id="orders-title">Pedidos con tarjeta</h2><div id="orders" class="metrics"></div></section><section aria-labelledby="payments-title"><h2 id="payments-title">Conciliación Stripe TEST</h2><div id="checkout" class="metrics"></div></section><footer>Solo lectura · Entorno aislado. Los contadores corresponden a datos de prueba; las consultas entre módulos no constituyen una instantánea contable atómica. Sin operaciones comerciales.</footer></main></body></html>';
const CSS=':root{color-scheme:light dark;font:16px system-ui,sans-serif;--accent:#d52d4a}*{box-sizing:border-box}body{margin:0}main{max-width:960px;margin:auto;padding:24px 16px}header{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid #8885;padding:12px 0}header strong{letter-spacing:-.5px;font-size:24px}header span,footer,#status{font-size:14px;color:GrayText}h1{font-size:clamp(26px,5vw,36px);margin:28px 0 8px}h2{font-size:20px}section{margin-top:24px}.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:12px}.metric{border:1px solid #8885;border-radius:16px;padding:16px;display:grid;gap:8px;min-width:0}.metric span{font-size:14px;color:GrayText}.metric strong{font-size:28px;font-variant-numeric:tabular-nums}button{min-height:48px;padding:12px 20px;border:0;border-radius:12px;background:var(--accent);color:white;font:inherit;font-weight:700}button:disabled{opacity:.6}button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}footer{margin-top:32px;border-top:1px solid #8885;padding-top:16px;line-height:1.5}';
const JS='(()=>{const $=id=>document.getElementById(id),button=$("refresh"),status=$("status");const labels={awaiting_payment:"Pendientes de pago",received:"Recibidos",confirmed:"Aceptados",preparing:"En preparación",ready:"Listos",assigned:"Asignados",picked_up:"Recogidos",on_the_way:"En camino",delivered:"Entregados",cancelled:"Cancelados",started:"Iniciados",reserved:"Reservados",order_created:"Pedido creado",payment_created:"Pago pendiente",verified:"Conciliados",review:"En revisión",expired:"Vencidos"};let busy=false;function render(id,data){const root=$(id);root.replaceChildren();for(const [key,value] of Object.entries(data)){if(!Object.hasOwn(labels,key)||!Number.isSafeInteger(value)||value<0)continue;const card=document.createElement("article"),label=document.createElement("span"),count=document.createElement("strong");card.className="metric";label.textContent=labels[key];count.textContent=String(value);card.append(label,count);root.append(card)}}async function refresh(){if(busy)return;busy=true;button.disabled=true;status.textContent="Actualizando…";const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);try{const r=await fetch("/admin-lab/snapshot",{cache:"no-store",signal:controller.signal});if(!r.ok)throw Error();const d=await r.json();if(d.testOnly!==true||d.commercialReady!==false)throw Error();render("orders",d.orders);render("checkout",d.checkout);status.textContent="Datos de prueba · "+new Date(d.asOf).toLocaleTimeString("es-MX")}catch{$("orders").replaceChildren();$("checkout").replaceChildren();status.textContent="No pudimos verificar los datos. Actualiza para volver a consultar."}finally{clearTimeout(timeout);busy=false;button.disabled=false}}button.onclick=refresh;refresh()})();';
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
