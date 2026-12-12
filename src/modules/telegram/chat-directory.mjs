// Chat-native restaurant discovery. The directory remains the authority for active ads.
import {cleanOffer,rememberCatalogOffers,catalogChoiceKey} from './catalog-cart.mjs';
import {normalizeCustomerText} from './customer-intents.mjs';
import {catalogMedia,decodeCatalogPhoto} from './chat-media.mjs';
const safe=v=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,100):'';
export function cleanDirectoryBranch(x){
 if(!x||typeof x.key!=='string'||!(/^[a-f0-9]{24}$/.test(x.key))||x.pickup!==true||!safe(x.name)||!safe(x.branch))return null;
 return {key:x.key,name:safe(x.name),branch:safe(x.branch),pickup:true,delivery:x.delivery===true};
}
const unique=rows=>rows.map(cleanDirectoryBranch).filter(Boolean).filter((x,i,a)=>a.findIndex(y=>y.key===x.key)===i);
export function sponsoredBranches(page){return unique(Array.isArray(page?.sponsored)?page.sponsored.slice(0,10):[]).slice(0,6);}
export async function restaurantCover(port,r){
 // A verified product photo can illustrate its own restaurant. Never guess a photo.
 if(typeof port?.menu!=='function'||typeof port?.present!=='function')return r;
 try{
  const menu=await port.menu(r.key,0,'');
  if(cleanDirectoryBranch(menu?.restaurant)?.key!==r.key||!Array.isArray(menu.offers))return r;
  const offer=menu.offers.slice(0,8).map(cleanOffer).find(o=>o&&o.storeName===r.name&&o.branchName===r.branch&&(!o.tracked||o.stock>0));
  if(!offer)return r;
  const p=await port.present(offer),photo=p?.photo;
  if(typeof photo==='string'&&photo.length<=175000&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(photo))return {...r,photo,photoLabel:offer.name};
 }catch{}
 return r;
}
export async function chatDirectoryReply(raw,session,port,{home=false,media=false}={}){
 if(!port||typeof port.directoryPage!=='function'||typeof port.menu!=='function'||session.role!=='customer'||session.journey)return null;
 const t=normalizeCustomerText(raw);
 const browse=home||/^(?:restaurantes|ver restaurantes|que restaurantes hay|que restaurantes tienen|que hay de comer|ver catalogo|catalogo|ver menu|menu|que tienen|muestrame opciones|explorar restaurantes|restaurantes patrocinados)$/.test(t);
 const name=t.match(/^(?:ver |abrir |muestrame )?(?:el )?menu de (.{2,100})$/)?.[1],selector=/^restaurant:menu:([a-f0-9]{24})$/.exec(raw)?.[1];
 if(!browse&&!name&&!selector)return null;
 try{
  const page=await port.directoryPage(0);
  if(!Array.isArray(page?.restaurants))throw Error('DIRECTORY_INVALID');
  const sponsors=sponsoredBranches(page),active=unique(Array.isArray(page.sponsored)?page.sponsored.slice(0,10):[]),organic=unique(page.restaurants.slice(0,30)).filter(r=>!active.some(s=>s.key===r.key));
  if(name||selector){
   const candidates=unique([...active,...organic]).filter(r=>selector?r.key===selector:normalizeCustomerText(r.name)===name||normalizeCustomerText(r.name+' '+r.branch)===name);
   if(candidates.length!==1)return {text:candidates.length?'Hay más de una sucursal con ese nombre. Dime el restaurante y su sucursal.':'No encontré ese restaurante en esta lista. Dime «ver restaurantes» para consultar las opciones.'};
   const r=candidates[0],menu=await port.menu(r.key,0,'');
   if(cleanDirectoryBranch(menu?.restaurant)?.key!==r.key||!Array.isArray(menu.offers))return {text:'Ese restaurante ya no está disponible. Consulta los restaurantes nuevamente.'};
   const offers=rememberCatalogOffers(session,menu.offers.map(cleanOffer).filter(o=>o&&o.storeName===r.name&&o.branchName===r.branch));
   if(!offers.length)return {text:r.name+' no tiene platillos disponibles en este momento. ¿Buscamos otro restaurante?'};
   const money=v=>{const n=BigInt(v);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
   const lines=offers.map((o,i)=>(i+1)+'. '+o.name+' · '+o.label+' · '+money(o.priceMinor)+' MXN');
   const answer={text:r.name+' · '+r.branch+'\n\n'+lines.join('\n')+'\n\n¿Qué se te antoja? Dime el nombre o la cantidad y opción. Precios por producto; servicio y envío se calculan al revisar el pedido. Catálogo de prueba.',reply_markup:{inline_keyboard:offers.map((o,i)=>[{text:'Elegir '+(i+1)+' · '+o.name.slice(0,28),callback_data:'catalog:pick:'+(i+1)+':'+catalogChoiceKey(session.catalogChoices)}])}};
   return media?catalogMedia(answer,session,port):answer;
  }
  const lines=[];
  if(sponsors.length)lines.push('Restaurantes patrocinados',...sponsors.map(r=>r.name+' · '+r.branch+' · Patrocinado'));
  if(organic.length)lines.push('','Más restaurantes',...organic.slice(0,6).map(r=>r.name+' · '+r.branch));
  if(!sponsors.length&&!organic.length)return {text:'Por ahora no encontré restaurantes disponibles. ¿Quieres que busquemos un platillo? (Catálogo de prueba)'};
  const answer={text:(home?'¡Hola! 😊 ¿Qué se te antoja hoy?\n\n':'')+lines.join('\n').trim()+'\n\nEscribe «ver menú de» y el nombre del restaurante, o cuéntame qué quieres comer. Catálogo de prueba.'};
  if(!media||!sponsors.length||typeof port.present!=='function')return answer;
  const covers=await Promise.all(sponsors.map(r=>restaurantCover(port,r)));
  const photos=covers.filter(r=>decodeCatalogPhoto(r.photo)).map(r=>({photo:r.photo,caption:r.name+' · '+r.branch+'\nPatrocinado · '+r.photoLabel,action:'restaurant:menu:'+r.key,label:r.name}));
  return photos.length?{...answer,photos,richCatalogTitle:'Restaurantes patrocinados'}:answer;
 }catch{return {text:'No pude consultar los restaurantes en este momento. Tu carrito sigue intacto. ¿Intentamos de nuevo o buscas un platillo?'};}
}
