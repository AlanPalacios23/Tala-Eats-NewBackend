// Existing Mini App shell, separate read-only native browse surface. No DEMO cart adapter.
import {createHash} from 'node:crypto';
import {cleanOffer} from './catalog-cart.mjs';
import {cardField,decodeCatalogPhoto} from './native-product-card.mjs';
const key=(s,b)=>createHash('sha256').update(JSON.stringify([s,b])).digest('hex').slice(0,24);
const row=r=>r&&typeof r.key==='string'&&/^[a-f0-9]{24}$/.test(r.key)&&r.pickup===true&&typeof r.delivery==='boolean'&&cardField(r.name)&&cardField(r.branch)?{key:r.key,name:cardField(r.name),branch:cardField(r.branch),pickup:true,delivery:r.delivery}:null;
const same=(a,b)=>b&&a.key===b.key&&a.name===b.name&&a.branch===b.branch&&a.delivery===b.delivery;
const unique=rows=>[...new Map(rows.map(row).filter(Boolean).map(r=>[r.key,r])).values()];
export function nativeGridButton(mini){
 if(!mini)return null;
 const url=new URL(mini.url);url.searchParams.set('space','customer');url.searchParams.set('view','native-grid');
 return {inline_keyboard:[[{text:'Explorar restaurantes',web_app:{url:url.href}}]]};
}
export async function nativeGridView(port,payload,mode){
 if(!['pickup','delivery'].includes(mode)||!payload||!['directory','menu'].includes(payload.action)||Object.keys(payload).some(k=>!['initData','action','restaurantKey'].includes(k))||payload.action==='directory'&&Object.hasOwn(payload,'restaurantKey')||payload.action==='menu'&&(typeof payload.restaurantKey!=='string'||!/^[a-f0-9]{24}$/.test(payload.restaurantKey)))throw Error('INVALID_REQUEST');
 if(typeof port?.directoryPage!=='function'||typeof port?.menu!=='function'||typeof port?.read!=='function')throw Error('OPERATION_FAILED');
 const eligible=r=>mode==='pickup'||r.delivery;
 const load=async()=>{
  const p=await port.directoryPage(0);
  if(!Array.isArray(p?.restaurants)||p.sponsored!==undefined&&!Array.isArray(p.sponsored))throw Error('OPERATION_FAILED');
  const sponsored=unique((p.sponsored??[]).slice(0,10)).filter(eligible),excluded=new Set(sponsored.map(r=>r.key));
  return {sponsored:sponsored.slice(0,6),organic:unique(p.restaurants.slice(0,30)).filter(eligible).filter(r=>!excluded.has(r.key)).slice(0,12)};
 };
 const initial=await load(),rows=[...initial.sponsored,...initial.organic];
 const products=async(r,max)=>{
  const m=await port.menu(r.key,0,'');if(!same(r,row(m?.restaurant))||!Array.isArray(m.offers))return [];
  const out=[];
  for(const raw of m.offers.slice(0,max)){
   const o=cleanOffer(raw);if(!o||key(o.storeId,o.branchId)!==r.key||cardField(o.storeName)!==r.name||cardField(o.branchName)!==r.branch)continue;
   let d=null;if(typeof port.present==='function')try{d=await port.present(o);}catch{}
   const fresh=cleanOffer(await port.read({storeId:o.storeId,branchId:o.branchId,variantId:o.variantId}));
   if(!fresh||!['storeId','branchId','variantId','version','priceMinor','name','label','storeName','branchName','tracked'].every(k=>fresh[k]===o[k])||fresh.tracked&&fresh.stock<1)continue;
   out.push({name:cardField(o.name),label:cardField(o.label),priceMinor:o.priceMinor,photo:decodeCatalogPhoto(d?.photo)?d.photo:null,description:cardField(d?.description,240)});
  }
  return out;
 };
 if(payload.action==='menu'){
  const r=rows.find(x=>x.key===payload.restaurantKey);if(!r)throw Error('OPERATION_FAILED');
  const offers=await products(r,6),fresh=await load();
  if(![...fresh.sponsored,...fresh.organic].some(x=>same(r,x)))throw Error('OPERATION_FAILED');
  return {readOnly:true,mode,restaurant:r,offers};
 }
 const cards=[];
 for(const r of initial.sponsored){
  let product=null;try{product=(await products(r,3)).find(o=>o.photo)??null;}catch{}
  cards.push({...r,photo:product?.photo??null,photoLabel:product?product.name+' — '+product.label:null});
 }
 const fresh=await load();
 return {readOnly:true,mode,sponsored:fresh.sponsored.map(r=>cards.find(c=>same(r,c))).filter(Boolean),restaurants:fresh.organic};
}
export const nativeGridCSS='.native-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:12px 0 24px}.native-grid-card{width:100%;padding:0;overflow:hidden;text-align:left;border-radius:18px;background:var(--tg-theme-secondary-bg-color,#222);border:1px solid #8884;display:flex;flex-direction:column;gap:0;min-width:0}.native-grid-card img,.native-grid-art{width:100%;aspect-ratio:4/3;object-fit:cover;display:grid;place-items:center;background:var(--tg-theme-bg-color,#121212);font-size:32px}.native-grid-body{padding:12px;display:grid;gap:6px;overflow-wrap:anywhere}.native-grid-body strong{font-size:15px}.native-grid-badge{font-size:11px;font-weight:700;color:inherit}.native-grid-card:focus-visible{outline:2px solid #ff5269;outline-offset:2px}.native-grid-close{width:100%;min-height:48px;margin:12px 0}.native-grid-product{border-radius:18px;overflow:hidden;border:1px solid #8884}.native-grid-product img{width:100%;aspect-ratio:4/3;object-fit:cover}';
function gridClient(){
 const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
 const image=(p,label)=>{const wrap=el('div','native-grid-art','🍽️');wrap.setAttribute('aria-label','Sin fotografía verificada');if(typeof p==='string'&&p.length<=175000&&/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(p)){const img=el('img');img.alt=label;img.loading='lazy';img.decoding='async';img.onerror=()=>{wrap.replaceChildren();wrap.textContent='🍽️';wrap.setAttribute('aria-label','Sin fotografía verificada');};wrap.replaceChildren(img);wrap.setAttribute('aria-label',label);img.src=p;}return wrap;};
 window.TalaNativeGrid={async mount({root,status,tg}){
  root.replaceChildren();const screen=el('div');root.append(screen);let busy=false;
  const close=()=>{const b=el('button','native-grid-close','Volver al chat');b.onclick=()=>tg.close();screen.append(b);};
  async function load(action,restaurantKey){
   if(busy||!root.contains(screen))return;busy=true;screen.replaceChildren();status.textContent='Consultando catálogo…';const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),20000);
   try{
    const response=await fetch('/telegram/api/native-grid',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:controller.signal,body:JSON.stringify({initData:tg.initData,action,...(restaurantKey?{restaurantKey}:{})})});
    const d=await response.json();if(!root.contains(screen))return;
    if(!response.ok||d.readOnly!==true)throw Error('UNAVAILABLE');
    status.textContent=d.mode==='delivery'?'Domicilio · cobertura por verificar':'Recogida · consulta de catálogo';
    if(action==='directory'){
     for(const [title,rows,sponsored] of [['Patrocinados',d.sponsored,true],['Otros restaurantes',d.restaurants,false]]){
      if(!Array.isArray(rows)||!rows.length)continue;
      screen.append(el('h2','',title));const grid=el('div','native-grid');
      for(const r of rows){const card=el('button','native-grid-card');card.type='button';card.setAttribute('aria-label','Ver menú de '+r.name+' · '+r.branch);card.append(image(r.photo,r.photoLabel?'Foto de producto: '+r.photoLabel:'Fotografía'),el('div','native-grid-body'));const body=card.lastChild;if(sponsored)body.append(el('span','native-grid-badge','Patrocinado'));body.append(el('strong','',r.name),el('span','food-meta',r.branch));if(r.photoLabel)body.append(el('span','food-meta','Foto: '+r.photoLabel));card.onclick=()=>load('menu',r.key);grid.append(card);}screen.append(grid);
     }
     if(!d.sponsored?.length&&!d.restaurants?.length)screen.append(el('p','','No hay restaurantes disponibles.'));
    }else{
     screen.append(el('h2','',d.restaurant.name),el('p','food-meta',d.restaurant.branch));const grid=el('div','native-grid');
     for(const p of d.offers??[]){const card=el('article','native-grid-product'),body=el('div','native-grid-body');body.append(el('strong','',p.name+' — '+p.label),el('strong','',new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(p.priceMinor)/100)));if(p.description)body.append(el('p','food-meta',p.description));card.append(image(p.photo,'Fotografía de '+p.name),body);grid.append(card);}screen.append(grid);if(!d.offers?.length)screen.append(el('p','','No hay productos verificables en esta página.'));
     screen.append(el('p','food-meta','Para elegir y comprar, vuelve al chat y escribe: Ver menú de '+d.restaurant.name+' sucursal '+d.restaurant.branch+'.'));
     const back=el('button','native-grid-close','Ver restaurantes');back.onclick=()=>load('directory');screen.append(back);
    }
    close();
   }catch{if(root.contains(screen)){status.textContent='No pude verificar el catálogo. Vuelve al chat o intenta nuevamente.';const retry=el('button','native-grid-close','Actualizar');retry.onclick=()=>load(action,restaurantKey);screen.append(retry);close();}}
   finally{clearTimeout(timeout);busy=false;}
  }
  await load('directory');
 }};
}
export const nativeGridScript='('+gridClient.toString()+')();';
