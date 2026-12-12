import {createHash} from 'node:crypto';
import {cleanCatalogChoices,cleanCatalogCart,cleanCheckoutReview,catalogChoiceKey,catalogCartReply,rememberCatalogOffers,linkedPickupCart,cleanCustomBasket} from './catalog-cart.mjs';
import {quoteOrder} from '../orders/pricing.ts';
import {cleanOnboarding} from './onboarding.mjs';

export function cartViewButton(mini,label='Abrir mi carrito',browse=false){
 if(!mini)return null;
 const url=new URL(mini.url);url.searchParams.set('space','customer');url.searchParams.set('view','catalog');url.searchParams.set('key','cart');if(browse)url.searchParams.set('browse','restaurants');
 return {inline_keyboard:[[{text:label,web_app:{url:url.href}}]]};
}
const keyPattern=/^[a-f0-9]{12}$/;
const revision=s=>createHash('sha256').update(JSON.stringify([s.catalogCart??[],s.catalogReview??null,s.catalogChoices??null,s.catalogCustomBasket??null])).digest('hex').slice(0,24);
export function visualCatalogReply(reply,session,mini,{chatFirst=false}={}){
 const choices=cleanCatalogChoices(session.catalogChoices);
 if(!mini||!choices||choices.expires<=Date.now())return reply;
 const rows=reply?.reply_markup?.inline_keyboard;
 if(!rows?.length||!rows.every(row=>row.length===1&&/^catalog:pick:[1-8]:[a-f0-9]{12}(?::(?:[1-9]|10))?$/.test(row[0].callback_data??'')))return reply;
 const url=new URL(mini.url);
 url.searchParams.set('space','customer');url.searchParams.set('view','catalog');
 url.searchParams.set('key',catalogChoiceKey(choices));
 const qty=Number(rows[0][0].callback_data.split(':')[4]??1);url.searchParams.set('qty',String(qty));
 if(chatFirst){
  // Preserve exact authoritative offer labels, quantities, price basis and callback keys.
  // The optional expanded catalog never replaces the native selection actions.
  return {...reply,reply_markup:{inline_keyboard:[...rows,[{text:'Ver catálogo completo (opcional)',web_app:{url:url.href}}]]}};
 }
 const restaurants=new Set(choices.offers.map(o=>o.storeId)).size;
 const budgetIntro=/^Estas opciones de prueba encajan en tu presupuesto de \$[0-9]+\.[0-9]{2} MXN:/.exec(reply.text??'')?.[0];
 return {text:(budgetIntro?budgetIntro.replace(/:$/,'.')+' Los importes del catálogo son por producto; el servicio se calcula en el carrito. ':'¡Encontré '+choices.offers.length+(choices.offers.length===1?' opción':' opciones')+(restaurants>1?' de '+restaurants+' restaurantes':'')+'! ')+(qty>1?'Ya dejé seleccionadas '+qty+' órdenes. ':'')+'Abre el catálogo para comparar precios y elegir lo que más se te antoje. 🛍️',reply_markup:{inline_keyboard:[[{text:'🍽️ Ver catálogo',web_app:{url:url.href}}]]}};
}
export function catalogProjection(session,key,now=Date.now()){
 if(cleanOnboarding(session.onboarding)?.role!=='customer'||session.journey)throw Error('ROLE_REQUIRED');
 const cartOnly=key==='cart';
 const choices=cartOnly?{offers:[],expires:null}:cleanCatalogChoices(session.catalogChoices);
 if(!cartOnly&&(!keyPattern.test(key??'')||!choices||choices.expires<=now||catalogChoiceKey(choices)!==key))throw Error('CATALOG_EXPIRED');
 const cart=cleanCatalogCart(session.catalogCart??[])??[];
 const basket=cleanCustomBasket(session.catalogCustomBasket??[])??[];
 const review=cleanCheckoutReview(session.catalogReview,cart);
 const quote=cart.length?quoteOrder({lines:cart.map(l=>({unitMinor:BigInt(l.priceMinor),quantity:l.quantity})),fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n}):null;
 const summary=quote?{itemsMinor:String(quote.itemsMinor),serviceFeeMinor:String(quote.serviceFeeMinor),totalMinor:String(quote.totalMinor),verified:Boolean(review&&review.expires>now&&review.totalMinor===String(quote.totalMinor))}:null;
 return {key,revision:revision(session),expires:choices.expires,summary,offers:choices.offers.map((o,i)=>({index:i+1,name:o.name,restaurant:o.storeName,branch:o.branchName,label:o.label,priceMinor:o.priceMinor,maxQuantity:Math.max(0,Math.min(10,o.tracked?o.stock:10)-(cart.find(l=>l.variantId===o.variantId&&l.branchId===o.branchId)?.quantity??0)),compatible:!(cart.length||basket.length)||(cart[0]??basket[0]).storeId===o.storeId&&(cart[0]??basket[0]).branchId===o.branchId})),cart:cart.map(o=>({name:o.name,restaurant:o.storeName,quantity:o.quantity,priceMinor:o.priceMinor})),...(basket.length?{customBasket:basket.map((l,i)=>({index:i+1,name:l.name,restaurant:l.storeName,quantity:l.quantity,labels:l.labels}))}:{}),review:review&&review.expires>now?{id:review.id,status:review.status,totalMinor:review.totalMinor}:null};
}
// Presentation is transient and server-derived; no media in state, choice keys or prices.
async function presentCatalog(port,session,result){
 result={...result,...(typeof port.couponPreview==='function'?{couponPreviewEnabled:true}:{}),...(typeof port.directory==='function'&&typeof port.menu==='function'?{directoryEnabled:true}:{})};
 if(!result.offers.length||(typeof port.present!=='function'&&!port.modifierPreview))return result;
 const choices=cleanCatalogChoices(session.catalogChoices);if(!choices||catalogChoiceKey(choices)!==result.key)return result;
 const safeText=(x,n)=>typeof x==='string'?x.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,n):'';
 const offers=await Promise.all(result.offers.map(async(o,i)=>{
  let enriched=o;const ref=choices.offers[i];
  if(typeof port.present==='function')try{const p=await port.present(ref);if(p){const category=safeText(p.category,60),description=safeText(p.description,240);const photo=typeof p.photo==='string'&&p.photo.length<=175000&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(p.photo)?p.photo:null;enriched={...o,...(category?{category}:{}),...(description?{description}:{}),...(photo?{photo}:{})}}}catch{}
  if(port.modifierPreview)try{
   const m=await port.modifierPreview.describe(ref);
   if(m.version!==ref.version||m.baseUnitMinor!==ref.priceMinor||m.previewOnly!==true||!Array.isArray(m.groups))return {...enriched,modifierUnavailable:true};
   if(m.groups.length)enriched={...enriched,modifier:{schemaDigest:m.schemaDigest,groups:m.groups,previewOnly:true}};
   else if(typeof m.schemaDigest==='string'&&/^[a-f0-9]{64}$/.test(m.schemaDigest))enriched={...enriched,plainSchemaDigest:m.schemaDigest};
  }catch{return {...enriched,modifierUnavailable:true}}
  return enriched;
 }));
 return {...result,offers};
}
export async function runCatalogView({state,port,userId,payload,clock=Date.now,customCheckout}){
 const action=payload.action;
 const customFields=['revision','index','quantity','schemaDigest','selections','couponCode','lines','basket'];
 const fields={customStage:['revision','index','quantity','schemaDigest','selections'],customRemove:['revision','index'],customClear:['revision'],customQuote:customFields,customConfirm:[...customFields,'review'],customSimulate:[...customFields,'review','evidenceId'],view:[],directory:['revision','offset'],menu:['revision','restaurantKey','offset','query'],search:['revision','query'],modifierQuote:['revision','index','quantity','schemaDigest','selections'],couponQuote:['revision','code'],add:['revision','index','quantity'],review:['revision'],confirm:['revision','reviewId'],remove:['revision','index'],adjust:['revision','index','quantity']};
 if(!Object.hasOwn(fields,action)||Object.keys(payload).some(k=>!['initData','action','key',...fields[action]].includes(k)))throw Error('INVALID_REQUEST');
 const before=state.get(userId),current=catalogProjection(before,payload.key,clock());
 if(action==='view')return presentCatalog(port,before,current);
 if(payload.revision!==current.revision)throw Error('CART_CHANGED');
 const basket=cleanCustomBasket(before.catalogCustomBasket??[]);
 if(!basket)throw Error('INVALID_REQUEST');
 if(['customStage','customRemove','customClear'].includes(action)){
  if(typeof customCheckout!=='function'||current.cart.length||!port.modifierPreview)throw Error('INVALID_REQUEST');
  let next=[...basket];
  if(action==='customClear')next=[];
  else if(action==='customRemove'){
   if(!Number.isSafeInteger(payload.index)||payload.index<1||payload.index>basket.length)throw Error('INVALID_REQUEST');
   next.splice(payload.index-1,1);
  }else{
   if(!Number.isSafeInteger(payload.index)||payload.index<1||payload.index>current.offers.length||!Number.isSafeInteger(payload.quantity)||payload.quantity<1||payload.quantity>10||typeof payload.schemaDigest!=='string'||!(/^[a-f0-9]{64}$/.test(payload.schemaDigest))||!Array.isArray(payload.selections))throw Error('INVALID_REQUEST');
   const ref=cleanCatalogChoices(before.catalogChoices).offers[payload.index-1],selected=current.offers[payload.index-1];
   if(!selected.compatible||payload.quantity>selected.maxQuantity)throw Error('INVALID_REQUEST');
   const preliminary=cleanCustomBasket([{...ref,quantity:payload.quantity,schemaDigest:payload.schemaDigest,selections:payload.selections,labels:[]}]);
   if(!preliminary)throw Error('INVALID_REQUEST');
   const l=preliminary[0],q=await port.modifierPreview.preview({ref,expectedVersion:ref.version,expectedBaseUnitMinor:ref.priceMinor,schemaDigest:l.schemaDigest,quantity:l.quantity,selections:l.selections});
   if(q.previewOnly!==true||q.cartChanged!==false||q.commercialReady!==false||q.stockReserved!==false||q.paymentConfirmed!==false||q.schemaDigest!==l.schemaDigest||q.quantity!==l.quantity)throw Error('OPERATION_FAILED');
   const saved=cleanCustomBasket([{...l,labels:q.labels}]);if(!saved)throw Error('OPERATION_FAILED');
   const previous=next.findIndex(x=>x.variantId===ref.variantId);
   if(previous>=0)next[previous]=saved[0];else next.push(saved[0]);
  }
  next=cleanCustomBasket(next);if(!next)throw Error('INVALID_REQUEST');
  const after={...before};if(next.length)after.catalogCustomBasket=next;else delete after.catalogCustomBasket;
  delete after.catalogReview;
  await state.commitCatalog(userId,before,after);
  return presentCatalog(port,after,{...catalogProjection(after,payload.key,clock()),message:action==='customStage'?'Guardé tu selección personalizada. Puedes seguir explorando.':'Selección actualizada.'});
 }
 if(basket.length&&['add','remove','adjust','review','confirm','couponQuote'].includes(action))throw Error('INVALID_REQUEST');
 // Separate same-branch pickup basket. Never mix with or clear the legacy cart.
 if(['customQuote','customConfirm','customSimulate'].includes(action)){
  if(typeof customCheckout!=='function'||current.cart.length||!port.modifierPreview||payload.couponCode!==undefined&&(typeof payload.couponCode!=='string'||!(/^[A-Z0-9_-]{4,16}$/i.test(payload.couponCode.trim()))))throw Error('INVALID_REQUEST');
  const single=['index','quantity','schemaDigest','selections'],mapped=[];
  if(payload.basket!==undefined&&payload.basket!==true)throw Error('INVALID_REQUEST');
  if(payload.basket===true){
   if(!basket.length||payload.lines!==undefined||single.some(k=>Object.hasOwn(payload,k)))throw Error('INVALID_REQUEST');
   for(const l of basket)mapped.push({ref:l,l});
  }else{
   if(basket.length||payload.lines!==undefined&&single.some(k=>Object.hasOwn(payload,k)))throw Error('INVALID_REQUEST');
   const lines=payload.lines??[Object.fromEntries(single.map(k=>[k,payload[k]]))];
   if(!Array.isArray(lines)||lines.length<1||lines.length>8)throw Error('INVALID_REQUEST');
   const offers=cleanCatalogChoices(before.catalogChoices)?.offers??[],seen=new Set();
   for(const l of lines){
    if(!l||typeof l!=='object'||Array.isArray(l)||Object.keys(l).sort().join('|')!=='index|quantity|schemaDigest|selections'||!Number.isSafeInteger(l.index)||l.index<1||l.index>offers.length||seen.has(l.index)||!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>10||!Array.isArray(l.selections)||typeof l.schemaDigest!=='string'||!(/^[a-f0-9]{64}$/.test(l.schemaDigest)))throw Error('INVALID_REQUEST');
    const ref=offers[l.index-1],selected=current.offers[l.index-1];
    if(!selected.compatible||l.quantity>selected.maxQuantity||mapped.length&&(ref.storeId!==mapped[0].ref.storeId||ref.branchId!==mapped[0].ref.branchId))throw Error('INVALID_REQUEST');
    seen.add(l.index);mapped.push({ref,l});
   }
  }
  mapped.sort((a,b)=>a.ref.variantId.localeCompare(b.ref.variantId));
  const ref=mapped[0].ref;
  const input={cart:{storeId:ref.storeId,branchId:ref.branchId,lines:mapped.map(({ref,l})=>({variantId:ref.variantId,quantity:l.quantity,expectedVariantVersion:ref.version}))},choices:mapped.map(({ref,l})=>({variantId:ref.variantId,schemaDigest:l.schemaDigest,selections:l.selections})),...(payload.couponCode?{couponCode:payload.couponCode.trim().toUpperCase()}:{})};
  const request={input};
  if(action!=='customQuote'){
   const review=payload.review;
   if(!review||Object.keys(review).sort().join('|')!=='expires|fingerprint|signature'||!(/^[a-f0-9]{64}$/.test(review.signature??''))||!(/^[a-f0-9]{64}$/.test(review.fingerprint??''))||!Number.isSafeInteger(review.expires)||review.expires<=clock())throw Error('CONFIRMED_REVIEW_REQUIRED');
   request.review=review;
   request.operationId=createHash('sha256').update('telegram-custom-review:'+review.signature).digest('hex').slice(0,32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
   if(action==='customSimulate'){if(typeof payload.evidenceId!=='string'||!(/^[a-f0-9-]{36}$/.test(payload.evidenceId)))throw Error('CONFIRMED_REVIEW_REQUIRED');request.evidenceId=payload.evidenceId;}
  }
  const q=await customCheckout(action==='customQuote'?'custom-quote':action==='customConfirm'?'custom-confirm':'custom-simulate',request);
  if(q?.testOnly!==true||q.commercialReady!==false||!(/^[1-9][0-9]{0,8}$/.test(q.totalMinor??'')))throw Error('OPERATION_FAILED');
  if(action==='customQuote'&&(!q.review||q.paymentConfirmed!==false)||action==='customConfirm'&&(!q.evidenceId||q.paymentConfirmed!==false||q.expired)||action==='customSimulate'&&(q.offlineSimulation!==true||q.remotePaymentVerified!==false||q.providerSessionCreated!==false||q.status!=='received'||!q.orderId))throw Error('OPERATION_FAILED');
  let projection=current;
  if(action==='customSimulate'&&payload.basket===true){const after={...before};delete after.catalogCustomBasket;try{await state.commitCatalog(userId,before,after);projection=catalogProjection(after,payload.key,clock());}catch{ /* Payment already received: retain same evidence for retry or history. */ }}
  return {...projection,customCheckoutEnabled:true,...(action==='customQuote'?{customQuote:q}:action==='customConfirm'?{customConfirmation:q}:{customReceipt:q}),message:action==='customQuote'?'Revisa tu pedido personalizado.':action==='customConfirm'?'Confirmación guardada. Todavía no hay un pago.':'Pedido de prueba recibido. No se realizó ningún cargo real.'};
 }
 if(action==='couponQuote'){
  if(typeof port.couponPreview!=='function'||typeof payload.code!=='string'||!(/^[A-Z0-9_-]{4,16}$/i.test(payload.code.trim()))||!current.cart.length)throw Error('INVALID_REQUEST');
  const result=await presentCatalog(port,before,current);
  try{
   const cart=cleanCatalogCart(before.catalogCart);
   if(port.modifierPreview)for(const line of cart){const m=await port.modifierPreview.describe(line);if(m.version!==line.version||m.baseUnitMinor!==line.priceMinor||m.groups.length)throw Error('OPERATION_FAILED');}
   const q=await port.couponPreview(linkedPickupCart(cart),payload.code);
   if(q.previewOnly!==true||q.cartChanged!==false||q.commercialReady!==false||q.usageReserved!==false||q.redeemed!==false||q.published!==false||q.paymentConfirmed!==false||q.originalTotalMinor!==current.summary?.totalMinor||q.itemsMinor!==current.summary?.itemsMinor||q.serviceFeeMinor!==current.summary?.serviceFeeMinor)throw Error('OPERATION_FAILED');
   return {...result,couponQuote:{code:q.code,discountMinor:q.discountMinor,originalTotalMinor:q.originalTotalMinor,totalMinor:q.illustrativeTotalMinor},message:'Simulación de cupón. El descuento no se aplicó al carrito ni al pago.'};
  }catch{return {...result,message:'No pude verificar ese cupón de prueba. Tu carrito y total original siguen iguales.'};}
 }
 if(action==='modifierQuote'){
  if(!port.modifierPreview||!Number.isSafeInteger(payload.index)||payload.index<1||payload.index>current.offers.length||!Number.isSafeInteger(payload.quantity)||payload.quantity<1||payload.quantity>10||!Array.isArray(payload.selections)||typeof payload.schemaDigest!=='string')throw Error('INVALID_REQUEST');
  const selected=current.offers[payload.index-1],ref=cleanCatalogChoices(before.catalogChoices).offers[payload.index-1];
  if(!selected.compatible||payload.quantity>selected.maxQuantity)throw Error('INVALID_REQUEST');
  const result=await presentCatalog(port,before,current);
  try{
   const q=await port.modifierPreview.preview({ref,expectedVersion:ref.version,expectedBaseUnitMinor:ref.priceMinor,schemaDigest:payload.schemaDigest,quantity:payload.quantity,selections:payload.selections});
   if(q.previewOnly!==true||q.cartChanged!==false||q.commercialReady!==false||q.stockReserved!==false||q.paymentConfirmed!==false)throw Error('OPERATION_FAILED');
   return {...result,modifierQuote:{index:payload.index,quantity:q.quantity,labels:q.labels,itemsMinor:q.itemsMinor,serviceFeeMinor:q.serviceFeeMinor,totalMinor:q.illustrativeTotalMinor},message:'Cotización de personalización de prueba. No se agregó al carrito.'};
  }catch{return {...result,message:'No pude verificar la personalización. Revisa las opciones y vuelve a cotizar. Tu carrito sigue igual.'};}
 }
 const after=structuredClone(before);
 const safeBranch=x=>x&&typeof x.key==='string'&&/^[a-f0-9]{24}$/.test(x.key)&&typeof x.name==='string'&&x.name.trim()&&typeof x.branch==='string'&&x.branch.trim()&&x.pickup===true?{key:x.key,name:x.name.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,100),branch:x.branch.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,100),pickup:true,delivery:x.delivery===true}:null;
 if(action==='directory'){
  if(typeof port.directory!=='function')throw Error('INVALID_REQUEST');
  const offset=payload.offset??0;if(!Number.isSafeInteger(offset)||offset<0||offset>=300||offset%30!==0)throw Error('INVALID_REQUEST');
  const page=typeof port.directoryPage==='function'?await port.directoryPage(offset):offset===0?{restaurants:await port.directory(),nextOffset:null}:null;if(!page)throw Error('INVALID_REQUEST');const rows=page.restaurants;if(!Array.isArray(rows))throw Error('OPERATION_FAILED');
  const restaurants=rows.slice(0,30).map(safeBranch).filter(Boolean).filter((x,i,a)=>a.findIndex(y=>y.key===x.key)===i);
  const sponsored=offset===0&&Array.isArray(page.sponsored)?page.sponsored.slice(0,10).map(safeBranch).filter(Boolean).filter((x,i,a)=>a.findIndex(y=>y.key===x.key)===i):[];
  return {...current,offers:[],restaurants,...(sponsored.length?{sponsored}:{}),directoryEnabled:true,directoryOffset:offset,directoryNextOffset:Number.isSafeInteger(page.nextOffset)&&page.nextOffset>offset&&page.nextOffset<300?page.nextOffset:null,message:restaurants.length?'Elige un restaurante para ver su menú.':'No hay restaurantes disponibles para recoger por ahora.'};
 }
 if(action==='menu'){
  if(typeof port.menu!=='function'||typeof payload.restaurantKey!=='string'||!(/^[a-f0-9]{24}$/.test(payload.restaurantKey)))throw Error('INVALID_REQUEST');
  const offset=payload.offset??0,query=typeof payload.query==='string'?payload.query.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().replace(/\s+/g,' '):'';
  if(!Number.isSafeInteger(offset)||offset<0||offset>5000||(payload.query!==undefined&&typeof payload.query!=='string')||(query&&!/^[a-z0-9 ]{2,64}$/.test(query)))throw Error('INVALID_REQUEST');
  const result=await port.menu(payload.restaurantKey,offset,query),restaurant=safeBranch(result?.restaurant);
  if(!restaurant||restaurant.key!==payload.restaurantKey||!Array.isArray(result.offers))return {...current,offers:[],restaurants:[],directoryEnabled:true,message:'Este restaurante ya no está disponible. Actualiza la lista.'};
  const page={menuOffset:offset,menuQuery:query,menuNextOffset:Number.isSafeInteger(result.nextOffset)&&result.nextOffset>offset&&result.nextOffset<=5000?result.nextOffset:null};
  const offers=rememberCatalogOffers(after,result.offers,clock());
  if(!offers.length){if(before.catalogChoices!==undefined)await state.commitCatalog(userId,before,after);return {...catalogProjection(after,'cart',clock()),restaurant,...page,directoryEnabled:true,message:'No hay productos disponibles en esta página.'};}
  await state.commitCatalog(userId,before,after);
  return presentCatalog(port,after,{...catalogProjection(after,catalogChoiceKey(after.catalogChoices),clock()),restaurant,...page,directoryEnabled:true,message:'Explora el menú de '+restaurant.name+'.'});
 }
 if(action==='search'){
  const query=typeof payload.query==='string'?payload.query.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().replace(/\s+/g,' '):'';
  if(!/^[a-z0-9 ]{2,64}$/.test(query)||/\d{4,}/.test(query))throw Error('INVALID_REQUEST');
  const rows=await port.search(query);if(!Array.isArray(rows))throw Error('OPERATION_FAILED');
  const offers=rememberCatalogOffers(after,rows,clock());
  if(!offers.length){if(before.catalogChoices!==undefined)await state.commitCatalog(userId,before,after);return presentCatalog(port,after,{...catalogProjection(after,'cart',clock()),message:'No encontré ese platillo. Prueba con otro nombre. Tu carrito sigue guardado.'});}
  await state.commitCatalog(userId,before,after);
  return presentCatalog(port,after,{...catalogProjection(after,catalogChoiceKey(after.catalogChoices),clock()),message:'Encontré '+offers.length+' opciones. ¿Cuál se te antoja?'});
 }
 let command;
 if(action==='add'){
  if(!Number.isSafeInteger(payload.index)||payload.index<1||payload.index>current.offers.length||!Number.isSafeInteger(payload.quantity)||payload.quantity<1||payload.quantity>10)throw Error('INVALID_REQUEST');
  command='catalog:pick:'+payload.index+':'+current.key+':'+payload.quantity;
 }else if(action==='remove'){
  if(!Number.isSafeInteger(payload.index)||payload.index<1||payload.index>current.cart.length)throw Error('INVALID_REQUEST');
  command='quita producto '+payload.index;
 }else if(action==='adjust'){
  if(!Number.isSafeInteger(payload.index)||payload.index<1||payload.index>current.cart.length||!Number.isSafeInteger(payload.quantity)||payload.quantity<1||payload.quantity>10)throw Error('INVALID_REQUEST');
  command='ajusta producto '+payload.index+' a '+payload.quantity;
 }else if(action==='review')command='revisar carrito';
 else{
  if(!current.review||current.review.id!==payload.reviewId||current.review.status!=='reviewed')throw Error('CONFIRMED_REVIEW_REQUIRED');
  command='confirmar pedido';
 }
 const reply=await catalogCartReply(command,after,port,clock());
 if(!reply)throw Error('OPERATION_FAILED');
 // Existing cart logic validates prices, branch, stock and review. Do not trust client prices.
 if(action==='add'&&revision(before)===revision(after))return presentCatalog(port,before,{...current,message:reply.text});
 await state.commitCatalog(userId,before,after);
 // On inventory drift the cart module may invalidate choices; return explicit expiry.
 try{return await presentCatalog(port,after,{...catalogProjection(after,payload.key,clock()),message:reply.text});}
 catch(e){if(e.message==='CATALOG_EXPIRED')return presentCatalog(port,after,{...catalogProjection(after,'cart',clock()),message:reply.text});throw e;}
}
