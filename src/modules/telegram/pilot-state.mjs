// Single-worker private pilot storage. No raw messages, names, phone numbers or credentials.
import {cleanNativeTastePreference} from './native-taste-preference.mjs';
import {cleanNativeDiscoveryContext} from './native-discovery-context.mjs';
import {cleanRecommendationPreference} from './recommendations.mjs';
import {cleanOnboarding} from './onboarding.mjs';
import {cleanNativeFoodMode,cleanNativeFoodBasket} from './native-food-entry.mjs';
import {cleanConfiguredReviewState,cleanTableRefund} from './native-configured-review.mjs';
import {cleanNativeMenuPage} from './native-menu.mjs';
import {cleanNativeCartEdit,cleanNativeMenuSelection} from './native-menu-selection.mjs';
import {createHmac,randomUUID} from 'node:crypto';
import {openSync,closeSync,fsyncSync,writeFileSync,readFileSync,lstatSync,renameSync,unlinkSync,constants} from 'node:fs';
import {cleanCatalogCart,cleanCatalogChoices,cleanCheckoutReview,cleanCustomBasket} from './catalog-cart.mjs';
import {join} from 'node:path';
const roles=new Set(['customer','merchant','driver']);
const foods=new Set('taco tacos tacos al pastor pastor asada hamburguesa hamburguesas pizza quesadilla quesadillas birria pozole enchilada enchiladas torta tortas sushi pollo burrito burritos tamal tamales ensalada ensaladas comida'.split(' ').concat(['tacos al pastor']));
const exclusions=new Set(['cebolla','cilantro','queso','chile','salsa','mayonesa','jitomate']);
const portions=new Set(['una orden','dos ordenes','tres ordenes','individuales']);
const products=new Set(['tacos','burger','quesadilla']);
const states=new Set(['confirmado','aceptado','preparando','listo','recogido','asignado','en camino','entregado','cancelado']);
const DAY=86400000,TTL=7*DAY,MAX=256*1024;
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
export function cleanSession(s,restore=false){
 if(!plain(s))throw Error('TELEGRAM_STATE_INVALID');
 const out={};
 const memoryDisabled=s.nativeMemoryDisabled===true;
 const recommendation=cleanRecommendationPreference(s.recommendation);if(recommendation&&!memoryDisabled)out.recommendation=recommendation;
 const consent=cleanOnboarding(s.onboarding);if(consent)out.onboarding=consent;
 if(roles.has(s.role))out.role=s.role;
 if(consent?.role==='customer'&&s.role==='customer'){if(memoryDisabled)out.nativeMemoryDisabled=true;else{const taste=cleanNativeTastePreference(s.nativeTastePreference);if(taste)out.nativeTastePreference=taste;}}
 const mode=cleanNativeFoodMode(s.nativeFoodMode);if(consent?.role==='customer'&&s.role==='customer'){
  if(mode)out.nativeFoodMode=mode;
  const basket=cleanNativeFoodBasket(s.nativeFoodBasket,restore||!mode,mode==='delivery');if(basket){if(!mode||memoryDisabled)delete basket.discoveryContext;out.nativeFoodBasket=basket;}
 }
 if(consent?.role==='customer'&&s.role==='customer'&&!memoryDisabled&&!mode&&typeof s.nativeTableContext?.scope==='string'&&s.nativeTableContext.scope.startsWith('table:')){const context=cleanNativeDiscoveryContext(s.nativeTableContext,s.nativeTableContext.scope);if(context)out.nativeTableContext=context;}
 const menu=cleanNativeMenuPage(s.nativeMenuPage);if(consent?.role==='customer'&&menu&&!memoryDisabled)out.nativeMenuPage=menu;
 const selection=cleanNativeMenuSelection(s.nativeMenuSelection);if(consent?.role==='customer'&&selection)out.nativeMenuSelection=selection;
 const edit=cleanNativeCartEdit(s.nativeCartEdit);if(consent?.role==='customer'&&edit)out.nativeCartEdit=edit;
 const refund=cleanTableRefund(s.nativeTableRefund);if(consent?.role==='customer'&&refund)out.nativeTableRefund=refund;
 const configured=cleanConfiguredReviewState(s.nativeConfiguredReview);if(consent?.role==='customer'&&configured)out.nativeConfiguredReview=configured;
 if(s.welcomed===true)out.welcomed=true;
 // QR payload is not kept on disk; only bounded semantic state.
 if(!memoryDisabled&&plain(s.food)&&foods.has(s.food.food)){
  out.food={food:s.food.food};
  if(exclusions.has(s.food.without))out.food.without=s.food.without;
  if(portions.has(s.food.portion))out.food.portion=s.food.portion;
  if(s.food.economical===true)out.food.economical=true;
 }
 if(s.journey!==undefined){
  const j=s.journey;
  if(!plain(j)||!Array.isArray(j.lines)||j.lines.length>3)throw Error('TELEGRAM_STATE_INVALID');
  const lines=j.lines.map(l=>{
   if(!plain(l)||!products.has(l.id)||!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>10||!(l.without===null||exclusions.has(l.without)))throw Error('TELEGRAM_STATE_INVALID');
   return {id:l.id,quantity:l.quantity,without:l.without};
  });
  if(new Set(lines.map(l=>l.id)).size!==lines.length)throw Error('TELEGRAM_STATE_INVALID');
  const mode=j.mode??'pickup';
  if(!['pickup','delivery'].includes(mode))throw Error('TELEGRAM_STATE_INVALID');
  let order=null;
  if(j.order!==null){
   if(!plain(j.order)||!/^DEMO-[A-F0-9]{8}$/.test(j.order.id)||!states.has(j.order.status)||!lines.length)throw Error('TELEGRAM_STATE_INVALID');
   if(mode==='pickup'&&['asignado','en camino','entregado'].includes(j.order.status)||mode==='delivery'&&j.order.status==='recogido')throw Error('TELEGRAM_STATE_INVALID');
   order={id:j.order.id,status:j.order.status};
   if(j.order.status==='en camino'){
    if(!/^[a-f0-9]{64}$/.test(j.order.pinDigest??'')||!Number.isSafeInteger(j.order.pinAttempts)||j.order.pinAttempts<0||j.order.pinAttempts>3)throw Error('TELEGRAM_STATE_INVALID');
    order.pinDigest=j.order.pinDigest;order.pinAttempts=j.order.pinAttempts;
   }
  }
  // Review confirmation is intentionally invalidated after process restart.
  const review=!restore&&plain(j.review)&&Number.isSafeInteger(j.review.expires)&&j.review.snapshot===JSON.stringify({lines,mode})?{snapshot:j.review.snapshot,expires:j.review.expires}:null;
  out.journey={lines,review,order,mode};
 }
 if(s.catalogCustomBasket!==undefined){const basket=cleanCustomBasket(s.catalogCustomBasket);if(!basket)throw Error('TELEGRAM_STATE_INVALID');if(basket.length)out.catalogCustomBasket=basket;}
 if(s.catalogCart!==undefined){const cart=cleanCatalogCart(s.catalogCart);if(!cart)throw Error('TELEGRAM_STATE_INVALID');out.catalogCart=cart;}
 if(!restore&&s.catalogReview!==undefined){const review=cleanCheckoutReview(s.catalogReview,out.catalogCart);if(review)out.catalogReview=review;}
 if(!restore&&s.catalogChoices!==undefined){const choices=cleanCatalogChoices(s.catalogChoices);if(choices)out.catalogChoices=choices;}
 return out;
}
function checkMode(s,mode,type){
 if((type==='directory'?!s.isDirectory():!s.isFile())||s.isSymbolicLink()||s.uid!==process.getuid()||(s.mode&0o777)!==mode)throw Error('TELEGRAM_STATE_PERMISSIONS');
}
export function openPilotState({directory,botId,token,allowed,clock=Date.now}){
 if(!Number.isSafeInteger(botId)||botId<1||typeof token!=='string'||!(allowed instanceof Set)||allowed.size>20)throw Error('TELEGRAM_STATE_CONFIG');
 checkMode(lstatSync(directory),0o700,'directory');
 const path=join(directory,'state-'+botId+'.json');
 const key=id=>createHmac('sha256',token).update('tala-pilot:'+String(id)).digest('hex');
 const authorized=new Set([...allowed].map(key));
 let records={};
 let loaded;
 try{
  const st=lstatSync(path);checkMode(st,0o600,'file');if(st.size>MAX)throw Error('TELEGRAM_STATE_SIZE');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{loaded=JSON.parse(readFileSync(fd,'utf8'));}finally{closeSync(fd);}
 }catch(e){if(e.code!=='ENOENT')throw Error('TELEGRAM_STATE_LOAD_FAILED');}
 if(loaded!==undefined){
  if(!plain(loaded)||loaded.version!==1||!plain(loaded.records)||Object.keys(loaded.records).length>20)throw Error('TELEGRAM_STATE_INVALID');
  for(const [k,v] of Object.entries(loaded.records)){
   if(!authorized.has(k))continue;
   if(!plain(v)||!Number.isSafeInteger(v.at)||!Array.isArray(v.seen)||v.seen.length>512||v.seen.some(x=>!Number.isSafeInteger(x.id)||x.id<0||!Number.isSafeInteger(x.at)))throw Error('TELEGRAM_STATE_INVALID');
   if(clock()-v.at>TTL)continue;
   records[k]={at:v.at,session:cleanSession(v.session,true),seen:v.seen.filter(x=>clock()-x.at<=DAY)};
  }
 }
 function save(next){
  const data=JSON.stringify({version:1,records:Object.fromEntries(Object.entries(next).map(([k,v])=>[k,{...v,session:cleanSession(v.session,true)}]))});
  if(Buffer.byteLength(data)>MAX)throw Error('TELEGRAM_STATE_SIZE');
  const tmp=join(directory,'.state-'+randomUUID());
  let fd;
  try{
   fd=openSync(tmp,'wx',0o600);writeFileSync(fd,data,'utf8');fsyncSync(fd);closeSync(fd);fd=undefined;
   renameSync(tmp,path);
   const dirfd=openSync(directory,constants.O_RDONLY|constants.O_DIRECTORY);
   try{fsyncSync(dirfd);}finally{closeSync(dirfd);}
  }finally{if(fd!==undefined)closeSync(fd);try{unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
 }
 // Rewrite even on startup to remove expired/unauthorized state from the persisted snapshot.
 save(records);
 const record=id=>{const k=key(id);if(!authorized.has(k))throw Error('TELEGRAM_STATE_UNAUTHORIZED');return {k,v:records[k]};};
 return {
  get(id){const {v}=record(id);return v&&clock()-v.at<=TTL?structuredClone(v.session):{};},
  seen(id,updateId){const {v}=record(id);return !!v?.seen.some(x=>x.id===updateId&&clock()-x.at<=DAY);},
  commit(id,updateId,session){
   const {k,v}=record(id);const now=clock();
   if(!Number.isSafeInteger(updateId)||updateId<0)throw Error('TELEGRAM_UPDATE_INVALID');
   if(v?.seen.some(x=>x.id===updateId&&now-x.at<=DAY))return false;
   const next=Object.fromEntries(Object.entries(records).filter(([,x])=>now-x.at<=TTL));
   next[k]={at:now,session:cleanSession(session),seen:[...(v?.seen??[]).filter(x=>now-x.at<=DAY),{id:updateId,at:now}].slice(-512)};
   save(next);records=next;return true;
  }
 };
}
