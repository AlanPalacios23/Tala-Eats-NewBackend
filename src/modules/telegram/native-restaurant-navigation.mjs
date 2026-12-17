// P4.2: resolve restaurant names against a fresh bounded directory; never trust user-supplied selectors.
import {createHash} from 'node:crypto';
import {normalizeCustomerText} from './customer-intents.mjs';
import {cleanOffer,cleanCatalogCart,cleanCustomBasket,rememberCatalogOffers,catalogChoiceKey} from './catalog-cart.mjs';
import {visualFoodChoices} from './native-food-visual-catalog.mjs';
const key=(store,branch)=>createHash('sha256').update(JSON.stringify([store,branch])).digest('hex').slice(0,24);
const label=v=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,80):'';
const clean=r=>r&&typeof r.key==='string'&&/^[a-f0-9]{24}$/.test(r.key)&&r.pickup===true&&typeof r.delivery==='boolean'&&label(r.name)&&label(r.branch)?{key:r.key,name:label(r.name),branch:label(r.branch),pickup:true,delivery:r.delivery}:null;
const same=(a,b)=>b&&a.key===b.key&&a.name===b.name&&a.branch===b.branch&&a.delivery===b.delivery;
const sameOffer=(a,b)=>b&&['storeId','branchId','variantId','version','priceMinor','name','label','storeName','branchName','tracked'].every(k=>a[k]===b[k]);
export function nativeRestaurantIntent(raw){
 if(typeof raw!=='string'||raw.length>180||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const t=normalizeCustomerText(raw);
 const m=t.match(/^(?:ver menu de|muestrame el menu de|abre el menu de|quiero ver el menu de|ver restaurante) ([\p{L}\p{N}][\p{L}\p{N} '&.-]{0,79})(?: sucursal ([\p{L}\p{N}][\p{L}\p{N} '&.-]{0,59}))?$/u);
 // Names may contain spaces, but a trailing transaction clause is never a menu request.
 if(!m||/\b(?:paga|pagar|confirma|confirmar|agrega|compra|comprar|cancela|cancelar)\b/.test(m[1]+' '+(m[2]??'')))return null;
 const parts=m[1].split(' sucursal ');
 if(parts.length>2||parts.length===2&&m[2])return null;
 return {name:parts[0],branch:parts[1]??m[2]??null};
}
export async function nativeRestaurantMenuReply(intent,basket,port,mode){
 const say=text=>({text});
 delete basket.catalogChoices;delete basket.discoveryContext;
 if(typeof port?.directoryPage!=='function'||typeof port?.menu!=='function'||typeof port?.read!=='function')return say('No puedo consultar el menú por restaurante en este servicio. Busca un platillo.');
 try{
  const list=async()=>{
   const p=await port.directoryPage(0);
   if(!Array.isArray(p?.restaurants)||p.sponsored!==undefined&&!Array.isArray(p.sponsored))throw Error('DIRECTORY_INVALID');
   return [...new Map([...p.restaurants.slice(0,30),...(p.sponsored??[]).slice(0,10)].map(clean).filter(Boolean).filter(r=>mode==='pickup'||r.delivery).map(r=>[r.key,r])).values()];
  };
  const rows=await list(),matches=rows.filter(r=>normalizeCustomerText(r.name)===intent.name&&(!intent.branch||normalizeCustomerText(r.branch)===intent.branch));
  if(!matches.length)return say('No encontré ese restaurante en el directorio consultado de este servicio. Escribe «Ver restaurantes» y usa el nombre que aparece.');
  if(matches.length>1)return say('Encontré varias sucursales de '+matches[0].name+'. ¿Cuál prefieres?\n'+matches.slice(0,6).map(r=>'Ver menú de '+r.name+' sucursal '+r.branch).join('\n'));
  const r=matches[0],cart=cleanCatalogCart(basket.catalogCart??[]),custom=cleanCustomBasket(basket.catalogCustomBasket??[]);
  if(!cart||!custom)return say('No pude verificar tu carrito actual.');
  if([...cart,...custom].some(l=>key(l.storeId,l.branchId)!==r.key))return say('Tu carrito pertenece a otra sucursal. No lo cambié. Revísalo antes de elegir productos de '+r.name+'.');
  const menu=await port.menu(r.key,0,'');
  if(!same(r,clean(menu?.restaurant))||!Array.isArray(menu.offers))return say('El menú ya no está disponible. Consulta el directorio nuevamente.');
  const offers=[];
  for(const raw of menu.offers.slice(0,8)){
   const o=cleanOffer(raw);
   if(!o||key(o.storeId,o.branchId)!==r.key||o.storeName!==r.name||o.branchName!==r.branch)continue;
   const current=cleanOffer(await port.read({storeId:o.storeId,branchId:o.branchId,variantId:o.variantId}));
   if(!sameOffer(o,current)||current.tracked&&current.stock<1)continue;
   const existing=[...cart,...custom].filter(l=>l.variantId===current.variantId).reduce((n,l)=>n+l.quantity,0);
   if(existing>=10||current.tracked&&current.stock<=existing||!existing&&cart.length+custom.length>=8||custom.some(l=>l.variantId===current.variantId))continue;
   offers.push(current);
  }
  if(!(await list()).some(x=>same(r,x)))return say('La sucursal ya no está disponible. Consulta el directorio nuevamente.');
  const visible=rememberCatalogOffers(basket,offers.slice(0,6));
  if(!visible.length)return say('No encontré productos verificables para tu carrito en '+r.name+'.');
  const code=catalogChoiceKey(basket.catalogChoices);
  const answer={text:visible.map((o,i)=>(i+1)+'. '+o.name+' — '+o.label+' · $'+(BigInt(o.priceMinor)/100n)+'.'+String(BigInt(o.priceMinor)%100n).padStart(2,'0')+' MXN').join('\n'),reply_markup:{inline_keyboard:visible.map((o,i)=>[{text:'Elegir '+(i+1),callback_data:'catalog:pick:'+(i+1)+':'+code}])}};
  const visual=await visualFoodChoices(answer,basket,port);
  return {...visual,text:r.name+' · '+r.branch+'\n'+visual.text+(visual===answer?'\nEscribe «Agrega 1 opción 1» para elegir.':'')+(mode==='delivery'?'\nCobertura y envío se verifican al cotizar.':'')+'\nPrimera página del menú. No agregué productos.'};
 }catch{delete basket.catalogChoices;return say('No pude verificar ese menú. No agregué productos ni confirmé precios.');}
}
