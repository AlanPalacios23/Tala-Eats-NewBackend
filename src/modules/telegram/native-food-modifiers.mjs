// Food pickup customization preview and authenticated draft staging. No order, stock or payment writes.
import {createHash} from 'node:crypto';
import {normalizeCustomerText} from './customer-intents.mjs';
import {cleanCatalogChoices,cleanOffer,catalogChoiceKey,cleanCatalogCart,cleanCustomBasket,linkedPickupCart,validateMappedQuote} from './catalog-cart.mjs';
import {validateModifierGroups,schemaDigest,applyModifierGroup,priceModifiers} from '../whatsapp/modifiers.ts';
import {quoteOrder} from '../orders/pricing.ts';
const money=v=>{const n=BigInt(v);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
const say=text=>({text});
const flags=q=>q?.previewOnly===true&&q.cartChanged===false&&q.stockReserved===false&&q.paymentConfirmed===false&&q.commercialReady===false;
export function cleanFoodCombinedLines(plain,custom){
 const a=cleanCatalogCart(plain??[]),b=cleanCustomBasket(custom??[]);
 return a&&b?cleanCatalogCart([...a,...b]):null;
}
// A transient review is bound to the exact normalized basket; never kept after restore.
export function cleanNativeFoodCoupon(v){return typeof v==='string'&&/^[A-Z0-9_-]{4,16}$/.test(v)?v:null;}
function customBasketDigest(basket){
 const plain=cleanCatalogCart(basket.catalogCart??[]),custom=cleanCustomBasket(basket.catalogCustomBasket??[]);
 const coupon=cleanNativeFoodCoupon(basket.couponCode);
 if(!plain||!custom||(!custom.length&&!coupon)||!cleanFoodCombinedLines(plain,custom)?.length)return null;
 return createHash('sha256').update(JSON.stringify(coupon?[plain,custom,coupon]:[plain,custom])).digest('hex');
}
function cleanSignedReview(r){
 if(!r||typeof r!=='object'||Object.keys(r).sort().join('|')!=='expires|fingerprint|signature'||!/^[a-f0-9]{64}$/.test(r.fingerprint??'')||!/^[a-f0-9]{64}$/.test(r.signature??'')||!Number.isSafeInteger(r.expires))return null;
 return {fingerprint:r.fingerprint,expires:r.expires,signature:r.signature};
}
export function cleanNativeFoodCustomReview(basket){
 const r=basket.customReview,digest=customBasketDigest(basket),proof=cleanSignedReview(r?.proof);
 if(!digest||r?.digest!==digest||!proof||typeof r.totalMinor!=='string'||!/^[1-9][0-9]{0,11}$/.test(r.totalMinor)||!['reviewed','confirmed'].includes(r.status))return null;
 const evidenceId=r.evidenceId;
 if(evidenceId!==undefined&&(r.status!=='confirmed'||typeof evidenceId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(evidenceId)))return null;
 return {digest,proof,totalMinor:r.totalMinor,status:r.status,...(evidenceId?{evidenceId}:{})};
}
function validateSignedQuote(q,input,details,expected,now){
 const proof=cleanSignedReview(q?.review);
 if(!proof||proof.expires<=now||proof.expires>now+300000||q.testOnly!==true||q.commercialReady!==false||q.orderCreated!==false||q.stockReserved!==false||q.usageReserved!==false||q.paymentAuthorized!==false||q.paymentConfirmed!==false||q.fulfillment!=='pickup'||q.storeId!==input.cart.storeId||q.branchId!==input.cart.branchId||q.totals?.currency!=='MXN'||q.totals.fulfillment!=='pickup'||!Array.isArray(q.lines)||q.lines.length!==details.length)throw Error('SIGNED_REVIEW_MISMATCH');
 for(const [key,value] of Object.entries(expected))if(q.totals[key]!==String(value))throw Error('SIGNED_REVIEW_MISMATCH');
 if(input.couponCode){
  const c=q.coupon;
  if(!c||c.code!==input.couponCode||!Number.isSafeInteger(c.percentBps)||c.percentBps<100||c.percentBps>5000||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(c.ruleId??'')||!Number.isSafeInteger(c.revision)||c.revision<1||!/^20\d{2}-\d{2}-\d{2}$/.test(c.expiresOn??''))throw Error('SIGNED_COUPON_MISMATCH');
  const discount=(expected.itemsMinor*BigInt(c.percentBps)+5000n)/10000n,net=expected.platformGrossMinor-discount;
  if(discount<=0n||net<0n||c.discountMinor!==String(discount)||q.finalTotalMinor!==String(expected.totalMinor-discount)||q.merchantPayableMinor!==String(expected.merchantPayableMinor)||q.platformNetMinor!==String(net)||q.additionalPlatformFundingMinor!=='0')throw Error('SIGNED_COUPON_MISMATCH');
 }else if(q.coupon!==null||q.finalTotalMinor!==String(expected.totalMinor))throw Error('SIGNED_REVIEW_MISMATCH');
 for(const d of details){
  const matches=q.lines.filter(l=>l.variantId===d.variantId),l=matches[0];
  if(matches.length!==1||l.name!==d.name||l.version!==d.version||l.quantity!==d.quantity||l.baseUnitMinor!==d.baseUnitMinor||l.unitMinor!==d.unitMinor||l.schemaDigest!==d.schemaDigest||JSON.stringify(l.selections)!==JSON.stringify(d.selections)||JSON.stringify(l.labels)!==JSON.stringify(d.labels))throw Error('SIGNED_REVIEW_MISMATCH');
 }
 return proof;
}
export async function nativeFoodModifierReply(raw,basket,port,now=Date.now(),delivery=false){
 const t=normalizeCustomerText(raw);
 if(!/^(?:personalizar|cotizar personalizacion|guardar personalizacion|quitar personalizacion)(?: |$)/.test(t))return null;
 const remove=t.match(/^quitar personalizacion ([1-8])$/);
 if(remove){const lines=cleanCustomBasket(basket.catalogCustomBasket??[]);if(!lines?.[Number(remove[1])-1])return say('No encontré esa personalización. Consulta Mi carrito.');basket.catalogCustomBasket=lines.filter((_,i)=>i!==Number(remove[1])-1);delete basket.catalogReview;return say('Quité la personalización de tu carrito de prueba.');}
 const show=t.match(/^personalizar ([1-8])$/);
 const save=t.startsWith('guardar personalizacion ');
 const select=t.match(/^(?:cotizar|guardar) personalizacion ([1-8]) ([a-f0-9]{12}) cantidad ([1-9]|10) opciones ([0-8](?:,[1-8]){0,7}(?:;[0-8](?:,[1-8]){0,7}){0,7})$/);
 if(!show&&!select)return say('Busca un platillo y escribe «personalizar 1», usando el número de la opción.');
 if(!port.modifierPreview||typeof port.read!=='function')return say('Las personalizaciones aún no están disponibles en este catálogo.');
 const choices=cleanCatalogChoices(basket.catalogChoices),index=Number((show??select)[1]);
 const chosen=choices?.offers[index-1];
 if(!chosen||choices.expires<=now)return say('Las opciones caducaron. Busca nuevamente el producto.');
 try{
  const ref={storeId:chosen.storeId,branchId:chosen.branchId,variantId:chosen.variantId};
  const current=cleanOffer(await port.read(ref));
  if(!current||!Object.keys(ref).every(k=>current[k]===ref[k])||current.version!==chosen.version||current.priceMinor!==chosen.priceMinor||current.name!==chosen.name||current.label!==chosen.label||current.tracked&&current.stock<1)throw Error('STALE');
  const description=await port.modifierPreview.describe(ref);
  const groups=validateModifierGroups(description.groups),digest=schemaDigest(groups);
  if(!flags(description)||description.schemaDigest!==digest||description.version!==current.version||description.baseUnitMinor!==current.priceMinor)throw Error('STALE');
  if(!groups.length)return say('Este producto no requiere personalización. Puedes agregarlo normalmente.');
  const code=createHash('sha256').update(JSON.stringify([catalogChoiceKey(choices),index,digest])).digest('hex').slice(0,12);
  if(show)return say('Personaliza '+current.name+' (precio base '+money(current.priceMinor)+'):\n'+groups.map((g,i)=>(i+1)+'. '+g.title+' (elige '+g.min+'–'+g.max+'):\n'+g.options.map((o,j)=>(j+1)+') '+o.title+' (+'+money(o.extraMinor)+')').join('\n')).join('\n')+'\nEscribe «cotizar personalización '+index+' '+code+' cantidad 1 opciones '+groups.map(g=>g.min===0?'0':Array.from({length:g.min},(_,i)=>i+1).join(',')).join(';')+'». Cambia los números según prefieras; 0 significa omitir un grupo opcional.');
  const quantity=Number(select[3]),numbers=select[4].split(';').map(s=>s.split(',').map(Number));
  if(select[2]!==code||numbers.length!==groups.length||current.tracked&&current.stock<quantity)throw Error('STALE');
  let state;
  const selections=groups.map((g,i)=>{
   const indexes=numbers[i].length===1&&numbers[i][0]===0?[]:numbers[i];
   if(indexes.some(n=>n<1||n>g.options.length))throw Error('INVALID');
   const optionIds=indexes.map(n=>g.options[n-1].id);
   state=applyModifierGroup(groups,state,g.id,optionIds);
   return {groupId:g.id,optionIds};
  });
  const priced=priceModifiers(groups,state);
  if(!priced.valid)throw Error('INVALID');
  const unit=BigInt(current.priceMinor)+priced.extraMinor;
  const expected=quoteOrder({lines:[{unitMinor:unit,quantity}],fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  const q=await port.modifierPreview.preview({ref,expectedVersion:current.version,expectedBaseUnitMinor:current.priceMinor,schemaDigest:digest,quantity,selections});
  if(!flags(q)||q.schemaDigest!==digest||q.version!==current.version||q.baseUnitMinor!==current.priceMinor||q.quantity!==quantity||q.currency!=='MXN'||q.extraUnitMinor!==String(priced.extraMinor)||q.illustrativeUnitMinor!==String(unit)||q.itemsMinor!==String(expected.itemsMinor)||q.serviceFeeMinor!==String(expected.serviceFeeMinor)||q.illustrativeTotalMinor!==String(expected.totalMinor)||JSON.stringify(q.labels)!==JSON.stringify(priced.labels))throw Error('DIVERGENCE');
  if(save){
   const prior=cleanCustomBasket(basket.catalogCustomBasket??[]);
   if(!prior)throw Error('CART_INVALID');
   const line=cleanCustomBasket([{...current,quantity,schemaDigest:digest,selections,labels:q.labels}])?.[0];
   if(!line)throw Error('CART_INVALID');
   const next=[...prior.filter(x=>x.variantId!==line.variantId),line];
   if(!cleanFoodCombinedLines(basket.catalogCart,next))return say('El carrito debe pertenecer a una sola sucursal y no repetir variantes. Quita la variante anterior o vacía el carrito para cambiar de restaurante.');
   basket.catalogCustomBasket=next;delete basket.catalogReview;
   return say('Guardé '+quantity+' × '+current.name+' con tu personalización en el carrito de prueba. Revisa Mi carrito para verificar toda la selección. No hay reserva ni pago.');
  }
  return say((delivery?'Productos personalizados · vista previa sin envío: ':'Cotización de personalización para recoger: ')+quantity+' × '+current.name+'\n'+(priced.labels.join('\n')||'Sin extras')+'\nProductos: '+money(expected.itemsMinor)+ (delivery?' MXN.':'\nServicio: '+money(expected.serviceFeeMinor)+'\nTotal de prueba: '+money(expected.totalMinor)+' MXN.')+'\nTodavía no se agregó al carrito ni se creó un pedido.\nPara guardar esta selección escribe «guardar personalización '+index+' '+code+' cantidad '+quantity+' opciones '+select[4]+'».');
 }catch{return say('No pude validar esas opciones o su precio actual. Vuelve a buscar el producto y elige la personalización nuevamente. Tu carrito no cambió.');}
}

/** Read-only aggregate preview. Never promote a customized estimate to checkout evidence. */
export async function nativeFoodCombinedCartReply(raw,basket,port,signed){
 const t=normalizeCustomerText(raw),custom=cleanCustomBasket(basket.catalogCustomBasket??[]),coupon=cleanNativeFoodCoupon(basket.couponCode);
 if(!custom||(!custom.length&&!coupon))return null;
 if(/^(?:vaciar (?:mi |el )?carrito|quita todo)$/.test(t)){
  basket.catalogCart=[];basket.catalogCustomBasket=[];delete basket.catalogChoices;delete basket.catalogReview;delete basket.customReview;delete basket.couponCode;
  return say('Vacié tu carrito de Food de prueba.');
 }
 if(!/^(?:mi carrito|carrito|ver (?:mi |el )?carrito|cuanto llevo|cuanto es|cuanto seria|cuanto sale|cual es el total|revisar (?:mi |el )?carrito|revisar pedido|confirmar pedido|confirmo|si,? confirmo)$/.test(t))return null;
 delete basket.catalogReview;
 const plain=cleanCatalogCart(basket.catalogCart??[]),all=cleanFoodCombinedLines(plain,custom);
 const summary=(plain??[]).map((l,i)=>'Producto '+(i+1)+': '+l.quantity+' × '+l.name).concat(custom.map((l,i)=>'Personalización '+(i+1)+': '+l.quantity+' × '+l.name+' ('+(l.labels.join(', ')||'Sin extras')+')')).join('\n');
 const confirm=/^(?:confirmar pedido|confirmo|si,? confirmo)$/.test(t),prior=cleanNativeFoodCustomReview(basket);
 delete basket.customReview;
 if(confirm&&(!signed||!prior||prior.proof.expires<=Date.now()))return say(signed?'Primero revisa la cotización firmada vigente de tu carrito. No se creó ningún pedido.':'La confirmación integral de pedidos personalizados todavía no está habilitada. No se creó ningún pedido.');
 try{
  if(!all?.length||typeof port.preview!=='function'||!port.modifierPreview)throw Error('MAPPING_REQUIRED');
  const base=quoteOrder({lines:all.map(l=>({unitMinor:BigInt(l.priceMinor),quantity:l.quantity})),fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  validateMappedQuote(await port.preview(linkedPickupCart(all)),all,base);
  const priced=[],details=[];
  for(const l of all){
   const ref={storeId:l.storeId,branchId:l.branchId,variantId:l.variantId},fresh=cleanOffer(await port.read(ref));
   if(!fresh||!Object.keys(ref).every(k=>fresh[k]===ref[k])||fresh.version!==l.version||fresh.priceMinor!==l.priceMinor||fresh.name!==l.name||fresh.label!==l.label||fresh.tracked&&fresh.stock<l.quantity)throw Error('STALE');
   const m=await port.modifierPreview.describe(ref),groups=validateModifierGroups(m.groups),digest=schemaDigest(groups),configured=custom.find(x=>x.variantId===l.variantId);
   if(!flags(m)||m.schemaDigest!==digest||m.version!==l.version||m.baseUnitMinor!==l.priceMinor)throw Error('STALE');
   if(!configured){if(groups.length)throw Error('MODIFIERS_CHANGED');priced.push({unitMinor:BigInt(l.priceMinor),quantity:l.quantity});details.push({variantId:l.variantId,name:l.name+' — '+l.label,version:l.version,quantity:l.quantity,baseUnitMinor:l.priceMinor,unitMinor:l.priceMinor,schemaDigest:digest,selections:[],labels:[]});continue;}
   if(configured.schemaDigest!==digest)throw Error('STALE');
   let state;for(const sel of configured.selections)state=applyModifierGroup(groups,state,sel.groupId,sel.optionIds);
   const price=priceModifiers(groups,state);if(!price.valid||JSON.stringify(price.labels)!==JSON.stringify(configured.labels))throw Error('STALE');
   const unit=BigInt(l.priceMinor)+price.extraMinor,expected=quoteOrder({lines:[{unitMinor:unit,quantity:l.quantity}],fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
   const q=await port.modifierPreview.preview({ref,expectedVersion:l.version,expectedBaseUnitMinor:l.priceMinor,schemaDigest:digest,quantity:l.quantity,selections:configured.selections});
   if(!flags(q)||q.schemaDigest!==digest||q.version!==l.version||q.baseUnitMinor!==l.priceMinor||q.quantity!==l.quantity||q.currency!=='MXN'||q.extraUnitMinor!==String(price.extraMinor)||q.illustrativeUnitMinor!==String(unit)||q.itemsMinor!==String(expected.itemsMinor)||q.serviceFeeMinor!==String(expected.serviceFeeMinor)||q.illustrativeTotalMinor!==String(expected.totalMinor)||JSON.stringify(q.labels)!==JSON.stringify(price.labels))throw Error('DIVERGENCE');
   priced.push({unitMinor:unit,quantity:l.quantity});
   details.push({variantId:l.variantId,name:l.name+' — '+l.label,version:l.version,quantity:l.quantity,baseUnitMinor:l.priceMinor,unitMinor:String(unit),schemaDigest:digest,selections:configured.selections,labels:price.labels});
  }
  validateMappedQuote(await port.preview(linkedPickupCart(all)),all,base);
  const q=quoteOrder({lines:priced,fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  if(signed){
   const input={cart:linkedPickupCart(all),choices:details.map(d=>({variantId:d.variantId,schemaDigest:d.schemaDigest,selections:d.selections})),...(coupon?{couponCode:coupon}:{})};
   const verified=confirm?await signed.confirm(input,prior.proof):await signed.preview(input);
   const proof=validateSignedQuote(verified,input,details,q,Date.now());
   if(confirm&&(verified.reviewConfirmed!==true||JSON.stringify(proof)!==JSON.stringify(prior.proof)||prior.totalMinor!==verified.finalTotalMinor))throw Error('SIGNED_REVIEW_CHANGED');
   const evidenceId=verified.evidenceId;
   if(evidenceId!==undefined&&(!confirm||typeof evidenceId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(evidenceId)))throw Error('SIGNED_REVIEW_EVIDENCE_INVALID');
   basket.customReview={digest:customBasketDigest(basket),proof,totalMinor:verified.finalTotalMinor,status:confirm?'confirmed':'reviewed',...(evidenceId?{evidenceId}:{})};
   return say('Carrito Food · Recogida de prueba\n'+summary+'\nProductos con extras: '+money(q.itemsMinor)+'\nServicio: '+money(q.serviceFeeMinor)+(coupon?'\nCupón '+coupon+': −'+money(verified.coupon.discountMinor):'')+'\nTotal validado: '+money(verified.finalTotalMinor)+' MXN.\n'+(confirm?'Cotización firmada confirmada.':'Revisión firmada vigente. Puedes decir «sí, confirmo» para aprobar esta cotización.')+' No se creó un pedido ni se solicitó un pago.');
  }
  return say('Carrito Food · Recogida de prueba\n'+summary+'\nProductos con extras: '+money(q.itemsMinor)+'\nServicio: '+money(q.serviceFeeMinor)+'\nImporte estimado de toda la selección: '+money(q.totalMinor)+' MXN. Falta la revisión firmada del pedido personalizado; no hay reserva, confirmación ni pago.');
 }catch{return say('Tu selección se conservó:\n'+summary+'\nNo pude verificar el importe completo. Revisa los productos y sus personalizaciones. No hay total confirmado ni pago.');}
}
