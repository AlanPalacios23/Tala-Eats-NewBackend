// Private, read-only Mini App served by the existing Telegram worker.
import {linkedPickupCart,cleanCheckoutReview} from './catalog-cart.mjs';
import {cleanOnboarding} from './onboarding.mjs';
import {createServer} from 'node:http';
import {verifyInitData,spaces} from './miniapp-auth.mjs';
const html='<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>TALA EATS</title><link rel="stylesheet" href="/telegram/style.css"><script src="https://telegram.org/js/telegram-web-app.js" defer></script><script src="/telegram/app.js" defer></script></head><body><main><header><span class="brand">Tala Eats</span><span class="pill">Piloto privado</span></header><h1 id="title">Tu espacio</h1><p id="status" role="status">Verificando tu acceso…</p><nav aria-label="Espacios" hidden id="nav"><button data-space="customer">Cliente</button><button data-space="merchant">Restaurante</button><button data-space="driver">Repartidor</button></nav><section id="content"></section><p class="muted">Datos de demostración. No se realizan cobros ni entregas reales.</p><div class="actions"><button id="refresh" hidden>Actualizar</button><button id="close">Volver al chat</button></div></main></body></html>';
const css=':root{color-scheme:light dark;font-family:system-ui,sans-serif;background:var(--tg-theme-bg-color,#121212);color:var(--tg-theme-text-color,#fff)}*{box-sizing:border-box}body{margin:0}main{max-width:540px;margin:auto;padding:24px 18px max(24px,env(safe-area-inset-bottom))}header{display:flex;align-items:center;justify-content:space-between;gap:12px}.brand{font-size:28px;font-weight:850;color:#ff5269;letter-spacing:-1px}.pill{font-size:12px;border:1px solid #8888;padding:6px 10px;border-radius:20px}h1{font-size:30px;margin:28px 0 8px}nav{display:flex;gap:7px;margin:24px 0}nav[hidden]{display:none}button{font:inherit;cursor:pointer;border:1px solid #8885;border-radius:12px;padding:12px;background:var(--tg-theme-secondary-bg-color,#222);color:inherit}nav button{flex:1;font-size:14px;padding:10px 4px}button[aria-pressed=true]{border:2px solid #ff5269}.panel{background:var(--tg-theme-secondary-bg-color,#222);padding:18px;border-radius:16px;margin:14px 0}.panel h2{font-size:17px;margin:0 0 12px}.panel p{margin:8px 0;overflow-wrap:anywhere}.muted,#status{color:var(--tg-theme-hint-color,#aaa);font-size:14px;line-height:1.5}.actions{display:flex;gap:10px;margin-top:16px}.actions button{flex:1;min-height:48px}.actions button[hidden]{display:none}#close{background:#d52d4a;color:white;border:0;font-weight:700}.panel{border:1px solid #8883}.panel h2{letter-spacing:-.25px}.panel p{font-size:15px;line-height:1.5}.brand{color:var(--tg-theme-text-color,#fff)}.brand::before{content:"";display:inline-block;width:10px;height:10px;background:#ff5269;border-radius:50%;margin-right:8px}button:focus-visible{outline:2px solid #ff5269;outline-offset:2px}';
const js='(()=>{const tg=window.Telegram?.WebApp;const status=document.querySelector("#status"),nav=document.querySelector("#nav"),content=document.querySelector("#content");const spaces=["customer","merchant","driver"];let space=new URLSearchParams(location.search).get("space");if(!spaces.includes(space))space="customer";let serial=0;function panel(title,lines){const e=document.createElement("article");e.className="panel";const h=document.createElement("h2");h.textContent=title;e.append(h);for(const line of lines){const p=document.createElement("p");p.textContent=line;e.append(p)}content.append(e)}async function show(){const id=++serial;content.replaceChildren();status.textContent="Verificando tu acceso…";document.querySelector("#title").textContent={customer:"Tu comida",merchant:"Tu restaurante",driver:"Tus entregas"}[space];for(const b of nav.querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.space===space));try{const r=await fetch("/telegram/api/view",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({initData:tg.initData,space}),cache:"no-store"});if(id!==serial)return;if(!r.ok)throw Error();const d=await r.json();if(id!==serial)return;nav.hidden=false;document.querySelector("#refresh").hidden=false;status.textContent="Acceso verificado · Solo demostración";for(const p of d.panels)panel(p.title,p.lines)}catch{if(id===serial){nav.hidden=true;document.querySelector("#refresh").hidden=true;status.textContent="No pudimos verificar tu acceso. Cierra esta ventana y vuelve a abrirla desde el bot."}}}document.querySelector("#close").onclick=()=>tg?.close();document.querySelector("#refresh").onclick=()=>show();if(!tg?.initData){status.textContent="Abre esta Mini App desde TALA EATS en Telegram.";return}tg.ready();tg.expand();nav.onclick=e=>{const s=e.target.dataset.space;if(spaces.includes(s)){space=s;show()}};show()})();';
const resources=new Map([['/telegram/',['text/html; charset=utf-8',html]],['/telegram/style.css',['text/css; charset=utf-8',css]],['/telegram/app.js',['text/javascript; charset=utf-8',js]]]);
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self' https://telegram.org; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'"};
const names={tacos:'Tacos al pastor',burger:'Hamburguesa',quesadilla:'Quesadilla'};
export function pilotView(space,session){
 if(!spaces.includes(space))throw Error('TELEGRAM_SPACE_INVALID');
 const demo=session?.journey?.order;
 const active=demo&&!['recogido','entregado','cancelado'].includes(demo.status);
 if(space==='merchant')return {panels:[{title:'Tu negocio',lines:['Demostración del espacio comercial','Comisión prevista: 17%','No hay negocio vinculado ni ventas reales.']},{title:'Pedido de prueba',lines:active?[demo.id,'Estado: '+demo.status,'Continúa la simulación desde el chat de Telegram.']:['No hay pedido DEMO activo.','Inicia una demostración desde el espacio cliente.']},{title:'Operación',lines:['Este panel solo muestra datos de prueba. No acepta pedidos reales ni modifica el catálogo.']}]};
 if(space==='driver')return {panels:[{title:'Entrega de prueba',lines:active&&session?.journey?.mode==='delivery'?[demo.id,'Estado: '+demo.status,(['listo','asignado','en camino'].includes(demo.status)?'Continúa la simulación desde el chat de Telegram.':'Esperando a que el restaurante termine la preparación de prueba.')]:['Sin entregas asignadas en este piloto. No hay entrega DEMO activa.','Las entregas reales y la ubicación no están habilitadas.']},{title:'Tu espacio',lines:['Demostración sin cuenta de repartidor verificada. No hay GPS, asignación ni liquidaciones reales.']}]};
 const j=session?.journey;
 const catalogPanel=session?.catalogCart?.length?[{title:'Carrito M6 · Catálogo de prueba',lines:[...session.catalogCart.map(l=>l.quantity+' × '+l.name+' ('+l.label+')'),'Revisa el total actualizado en el chat.']}]:[];
 return {panels:[...catalogPanel,{title:'Tu carrito de prueba',lines:j?.lines?.length?j.lines.map(l=>l.quantity+' × '+names[l.id]+(l.without?' · sin '+l.without:'')):['Aún no tienes productos. Pídelos en el chat.']},{title:'Tu pedido simulado',lines:j?.order?[j.order.id,'Estado: '+j.order.status,'Modalidad: '+(j.mode==='delivery'?'Entrega a domicilio DEMO':'Recogida DEMO')]:['No tienes un pedido confirmado.']},{title:'Tus preferencias',lines:session?.food?[session.food.food,session.food.without?'Sin '+session.food.without:'Sin cambios adicionales']:['Cuéntame qué se te antoja en el chat.']}]};
}
export function createMiniAppServer({token,allowed,state,access,customerAccess}){
 if(customerAccess&&(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_TELEGRAM_BROWSER_APPROVAL!=='I_APPROVE_SYNTHETIC_LOOPBACK_CUSTOMER_ACCESS_ONLY'))throw Error('TELEGRAM_BROWSER_LAB_ONLY');
 return createServer(async(req,res)=>{
  const send=(status,body,type='application/json; charset=utf-8')=>{res.writeHead(status,{...headers,'Content-Type':type});res.end(body);};
  let path;try{path=new URL(req.url,'http://localhost').pathname;}catch{return send(400,'{}');}
  if(req.method==='GET'&&resources.has(path)){const [type,body]=resources.get(path);return send(200,body,type);}
  const accountPath=path==='/telegram/api/customer';
  if(req.method!=='POST'||(path!=='/telegram/api/view'&&!(accountPath&&customerAccess)))return send(404,'{}');
  if(accountPath){
   const authority='127.0.0.1:'+req.socket.localPort;
   if(req.socket.localAddress!=='127.0.0.1'||req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==authority||req.headers.origin!=='http://'+authority||req.headers['x-tala-demo-client']!=='miniapp-lab'||req.headers['x-forwarded-for']||req.headers['x-forwarded-host']||req.headers['forwarded'])return send(403,'{}');
  }
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return send(415,'{}');
  try{
   const chunks=[];let size=0;
   for await(const chunk of req){size+=chunk.length;if(size>12000){return send(413,'{}');}chunks.push(chunk);}
   const payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   const user=verifyInitData(payload.initData,{token,allowed});
   if(accountPath){
    if(!access||cleanOnboarding(state.get(user.id).onboarding)?.role!=='customer')return send(403,'{}');
    if(!['register','challenge','verify','login','profile','logout','delivery-list','delivery-quote','delivery-confirm','purchase-start','purchase-status','purchase-receipt'].includes(payload.action)||!payload.body||typeof payload.body!=='object'||Array.isArray(payload.body))return send(400,'{}');
    const handles=(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('tala_demo_session='));
    if(handles.length>1)return send(401,'{}');
    const needsCart=['delivery-quote','delivery-confirm','purchase-start'].includes(payload.action);
    const stateSnapshot=state.get(user.id);
    const cart=needsCart?linkedPickupCart(stateSnapshot.catalogCart):undefined;
    const review=payload.action==='purchase-start'?cleanCheckoutReview(stateSnapshot.catalogReview,stateSnapshot.catalogCart):null;
    if(payload.action==='purchase-start'&&(!review||review.status!=='confirmed'||review.expires<=Date.now()||review.id!==payload.body.reviewId))return send(409,'{"error":"CONFIRMED_REVIEW_REQUIRED"}');
    const result=await customerAccess.run({action:payload.action,initData:payload.initData,body:payload.body,handle:handles[0]?.slice('tala_demo_session='.length),...(cart?{cart}:{}),...(review?{review}:{})});
    if(result.handle)res.setHeader('Set-Cookie','tala_demo_session='+result.handle+'; HttpOnly; SameSite=Strict; Path=/telegram/api/customer; Max-Age=900');
    if(result.clear)res.setHeader('Set-Cookie','tala_demo_session=; HttpOnly; SameSite=Strict; Path=/telegram/api/customer; Max-Age=0');
    return send(200,JSON.stringify(result.data));
   }
   if(!spaces.includes(payload.space))return send(400,'{}');
   const session=state.get(user.id);
   if(access){const consent=cleanOnboarding(session.onboarding);if(!consent?.role)return send(403,'{"error":"ONBOARDING_REQUIRED"}');if(!access.has(user.id)&&consent.role!==payload.space)return send(403,'{"error":"ONBOARDING_ROLE_REQUIRED"}');access.grant(user.id);}
   return send(200,JSON.stringify(pilotView(payload.space,session)));
  }catch{return send(401,'{"error":"UNAUTHORIZED"}');}
 });
}
