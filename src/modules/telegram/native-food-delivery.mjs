// Delivery preview only. No raw destination, coordinates or address in chat state.
import {createHash} from 'node:crypto';
import {normalizeCustomerText} from './customer-intents.mjs';
import {cleanCatalogCart,cleanCustomBasket,linkedPickupCart,validateMappedQuote} from './catalog-cart.mjs';
import {cleanFoodCombinedLines,cleanNativeFoodCoupon} from './native-food-modifiers.mjs';
import {validateModifierGroups,schemaDigest,applyModifierGroup,priceModifiers} from '../whatsapp/modifiers.ts';
import {quoteOrder} from '../orders/pricing.ts';
import {deliveryFeeLab} from '../whatsapp/delivery-quote.ts';
const say=text=>({text});
const money=v=>{const n=BigInt(v);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const tariffVersion='fixed-lab-v1-3900-3200';
const distanceVersion=v=>typeof v==='string'&&/^distance-lab-[a-zA-Z0-9_.-]{1,27}$/.test(v);
const validVersion=v=>v===tariffVersion||distanceVersion(v);
function cleanProof(p){
 if(!p||typeof p!=='object'||Object.keys(p).sort().join('|')!=='expires|fingerprint|signature'||typeof p.fingerprint!=='string'||!hex.test(p.fingerprint)||typeof p.signature!=='string'||!hex.test(p.signature)||!Number.isSafeInteger(p.expires))return null;
 return {fingerprint:p.fingerprint,expires:p.expires,signature:p.signature};
}
export const cleanNativeDeliveryTip=v=>typeof v==='string'&&/^[1-9][0-9]{0,4}$/.test(v)&&BigInt(v)<=50000n?v:null;
function cartDigest(basket){
 const plain=cleanCatalogCart(basket?.catalogCart??[]),custom=cleanCustomBasket(basket?.catalogCustomBasket??[]);
 if(!plain||!custom||!cleanFoodCombinedLines(plain,custom)?.length)return null;
 const coupon=cleanNativeFoodCoupon(basket?.couponCode),tip=cleanNativeDeliveryTip(basket?.deliveryTipMinor);
 return createHash('sha256').update(JSON.stringify(coupon?{plain,custom,tip:tip??'0',coupon}:tip?[plain,custom,tip]:custom.length?[plain,custom]:plain)).digest('hex');
}
export function cleanNativeDeliveryReview(basket,now=Date.now()){
 const r=basket?.deliveryReview,proof=cleanProof(r?.proof),digest=cartDigest(basket);
 if(!digest||!proof||proof.expires<=now||proof.expires>now+300000||r.digest!==digest||typeof r.placeId!=='string'||!uuid.test(r.placeId)||!Number.isSafeInteger(r.placeVersion)||r.placeVersion<1||!validVersion(r.tariffVersion)||typeof r.totalMinor!=='string'||!/^[1-9][0-9]{0,11}$/.test(r.totalMinor)||!['reviewed','confirmed'].includes(r.status))return null;
 return {digest,placeId:r.placeId,placeVersion:r.placeVersion,tariffVersion:r.tariffVersion,totalMinor:r.totalMinor,proof,status:r.status};
}
export async function nativeFoodDeliveryReply(raw,basket,delivery,port){
 const t=normalizeCustomerText(raw);
 const show=/^(?:mis domicilios|ver domicilios|elegir domicilio|cotizar envio)$/.test(t);
 const selected=t.match(/^cotizar domicilio ([1-9]|1[0-5]) ([a-f0-9]{12})$/);
 const confirm=/^(?:confirmar envio|confirmo|si,? confirmo)$/.test(t);
 const prior=cleanNativeDeliveryReview(basket);
 if(confirm&&(!prior||typeof delivery.confirm!=='function')){if(basket)delete basket.deliveryReview;return say('Primero cotiza un domicilio y revisa el importe vigente. No se solicitó un pago.');}
 if(!show&&!selected&&!confirm)return say('Estás en Food · Domicilio de prueba. Busca un platillo, agrega productos y escribe «Mis domicilios». Todavía no hay pedidos ni pagos.');
 if(basket)delete basket.deliveryReview;
 try{
  const places=await delivery.places();
  if(!Array.isArray(places)||places.length>15||places.some(p=>!uuid.test(p.id??'')||!Number.isSafeInteger(p.version)||p.version<1||!/^DEMO [a-zA-Z0-9 _-]{1,45}$/.test(p.label??''))||new Set(places.map(p=>p.id)).size!==places.length)throw Error('INVALID_PLACES');
  if(!places.length)return say('No tienes domicilios ficticios autorizados. El administrador debe preparar un destino de prueba. No compartas tu dirección real.');
  const key=createHash('sha256').update(JSON.stringify(places.map(p=>[p.id,p.version,p.label]))).digest('hex').slice(0,12);
  if(show)return say('Tus domicilios de prueba:\n'+places.map((p,i)=>(i+1)+'. '+p.label).join('\n')+'\nElige un destino escribiendo «cotizar domicilio 1 '+key+'» (cambia el número según tu elección).');
  const p=confirm?places.find(x=>x.id===prior.placeId&&x.version===prior.placeVersion):places[Number(selected[1])-1];
  if(!p||(!confirm&&selected[2]!==key))return say('La lista de domicilios cambió. Consulta Mis domicilios nuevamente.');
  const custom=cleanCustomBasket(basket?.catalogCustomBasket??[]);
  const cart=cleanFoodCombinedLines(basket?.catalogCart,custom);
  if(custom?.length&&(!port?.modifierPreview||typeof delivery.confirm!=='function'))return say('No pude verificar los productos personalizados a domicilio. No voy a omitir tus ingredientes ni calcular un total parcial.');
  if(!cart?.length)return say('Tu carrito está vacío. Busca un platillo y agrega productos al carrito.');
  const input={placeId:p.id,placeVersion:p.version,cart:linkedPickupCart(cart),...(cleanNativeDeliveryTip(basket?.deliveryTipMinor)?{tipMinor:basket.deliveryTipMinor}:{}),...(cleanNativeFoodCoupon(basket?.couponCode)?{couponCode:basket.couponCode}:{}),...(custom.length?{choices:custom.map(l=>({variantId:l.variantId,schemaDigest:l.schemaDigest,selections:l.selections}))}:{})};
  const q=confirm?await delivery.confirm(input,prior.proof):await delivery.quote(input);
  if(!['native_fixed_lab_tariff','native_distance_lab_tariff'].includes(q?.source)||q.testOnly!==true||q.commercialReady!==false||q.coverageChecked!==true||q.orderCreated!==false||q.stockReserved!==false||q.paymentAuthorized!==false||q.placeId!==p.id||q.placeVersion!==p.version)throw Error('QUOTE_INVALID');
  const dynamic=q.source==='native_distance_lab_tariff';
  let deliveryFee=3900n,driverBase=3200n,tariffNote='Tarifa fija de laboratorio; no es una tarifa comercial.';
  if(dynamic){
   const p=q.pricing,tariff=q.tariff;
   if(typeof delivery.confirm!=='function'||!p||!tariff||!distanceVersion(q.tariffVersion)||p.tariffVersion!==q.tariffVersion||tariff.version!==q.tariffVersion||p.source!=='synthetic_lab')throw Error('QUOTE_INVALID');
   deliveryFee=deliveryFeeLab({distanceMeters:p.distanceMeters,source:p.source},tariff);
   if(deliveryFee>100000n||p.deliveryFeeMinor!==String(deliveryFee)||p.driverBaseMinor!==String(deliveryFee)||(p.tipMinor??'0')!==(cleanNativeDeliveryTip(basket?.deliveryTipMinor)??'0'))throw Error('QUOTE_INVALID');
   driverBase=deliveryFee;
   tariffNote=q.tariffVersion.startsWith('distance-lab-road-')?'Distancia de ruta vial LAB: '+(p.distanceMeters/1000).toFixed(2)+' km. No incluye tráfico en tiempo real, ETA ni tarifa comercial.':'Distancia en línea recta de prueba: '+(p.distanceMeters/1000).toFixed(2)+' km. No es una ruta vial, ETA ni tarifa comercial.';
  }else if(cleanNativeDeliveryTip(basket?.deliveryTipMinor)||q.pricing!==undefined||q.tariff!==undefined||(q.tariffVersion!==undefined&&q.tariffVersion!==tariffVersion))throw Error('QUOTE_INVALID');
  const baseLines=cart.map(l=>({unitMinor:BigInt(l.priceMinor),quantity:l.quantity}));
  const price=lines=>quoteOrder({lines,fulfillment:'delivery',deliveryFeeMinor:deliveryFee,driverBaseMinor:driverBase,tipMinor:BigInt(cleanNativeDeliveryTip(basket?.deliveryTipMinor)??'0')});
  const base=price(baseLines),priced=[...baseLines];
  if(custom.length){
   if(!Array.isArray(q.configured)||q.configured.length!==custom.length||!q.baseQuote)throw Error('MODIFIERS_INVALID');
   for(const l of custom){
    const m=await port.modifierPreview.describe({storeId:l.storeId,branchId:l.branchId,variantId:l.variantId});
    const groups=validateModifierGroups(m.groups);
    if(m.previewOnly!==true||m.commercialReady!==false||m.cartChanged!==false||m.stockReserved!==false||m.paymentConfirmed!==false||m.schemaDigest!==l.schemaDigest||schemaDigest(groups)!==l.schemaDigest||m.version!==l.version||m.baseUnitMinor!==l.priceMinor)throw Error('MODIFIERS_CHANGED');
    let state;for(const sel of l.selections)state=applyModifierGroup(groups,state,sel.groupId,sel.optionIds);
    const computed=priceModifiers(groups,state),unit=BigInt(l.priceMinor)+computed.extraMinor;
    const matches=q.configured.filter(x=>x.variantId===l.variantId),line=matches[0];
    if(!computed.valid||matches.length!==1||line.schemaDigest!==l.schemaDigest||JSON.stringify(line.selections)!==JSON.stringify(l.selections)||JSON.stringify(line.labels)!==JSON.stringify(l.labels)||JSON.stringify(computed.labels)!==JSON.stringify(l.labels)||line.unitMinor!==String(unit))throw Error('MODIFIERS_CHANGED');
    priced[cart.findIndex(x=>x.variantId===l.variantId)]={unitMinor:unit,quantity:l.quantity};
   }
   for(const [k,v] of Object.entries(base))if(q.baseQuote[k]!==String(v))throw Error('QUOTE_INVALID');
  }else if(q.configured!==undefined||q.baseQuote!==undefined)throw Error('QUOTE_INVALID');
  const expected=price(priced);
  validateMappedQuote({...q,quote:custom.length?q.baseQuote:q.quote,source:'real_m6_and_m1_read_contracts',m6StockReserved:false,paymentConfirmed:false},cart,base);
  for(const [k,v] of Object.entries(expected))if(q.quote[k]!==String(v))throw Error('QUOTE_INVALID');
  const code=cleanNativeFoodCoupon(basket?.couponCode);
  let discount=0n,total=expected.totalMinor;
  if(code){
   const a=q.coupon;
   if(!dynamic||!a||a.code!==code||a.previewOnly!==true||!uuid.test(a.ruleId??'')||!Number.isSafeInteger(a.revision)||a.revision<1||!Number.isSafeInteger(a.percentBps)||a.percentBps<100||a.percentBps>5000||typeof delivery.confirm!=='function')throw Error('COUPON_INVALID');
   discount=(expected.itemsMinor*BigInt(a.percentBps)+5000n)/10000n;
   total=expected.totalMinor-discount;
   if(discount<=0n||total<=0n||expected.platformGrossMinor<discount||a.discountMinor!==String(discount)||a.originalTotalMinor!==String(expected.totalMinor)||a.customerTotalMinor!==String(total)||a.platformNetMinor!==String(expected.platformGrossMinor-discount))throw Error('COUPON_INVALID');
  }else if(q.coupon!==undefined)throw Error('COUPON_INVALID');
  if(typeof delivery.confirm==='function'){
   const proof=cleanProof(q.review),now=Date.now();
   if(!proof||proof.expires<=now||proof.expires>now+300000||!validVersion(q.tariffVersion))throw Error('REVIEW_INVALID');
   if(confirm&&(q.estimateConfirmed!==true||JSON.stringify(proof)!==JSON.stringify(prior.proof)||prior.totalMinor!==String(total)||prior.tariffVersion!==q.tariffVersion))throw Error('REVIEW_CHANGED');
   basket.deliveryReview={digest:cartDigest(basket),placeId:p.id,placeVersion:p.version,tariffVersion:q.tariffVersion,totalMinor:String(total),proof,status:confirm?'confirmed':'reviewed'};
   return say('Envío de prueba a '+p.label+' · Cobertura verificada\n'+(custom.length?custom.map(l=>l.quantity+' × '+l.name+' ('+(l.labels.join(', ')||'Sin extras')+')').join('\n')+'\n':'')+'Productos: '+money(expected.itemsMinor)+'\nServicio: '+money(expected.serviceFeeMinor)+'\nEnvío LAB: '+money(expected.deliveryFeeMinor)+(expected.tipMinor? '\nPropina al repartidor: '+money(expected.tipMinor):'')+(discount?'\nDescuento '+code+': -'+money(discount):'')+'\nImporte de prueba: '+money(total)+' MXN. '+(confirm?'Cotización firmada confirmada.':'Cotización firmada vigente durante cinco minutos. Escribe «confirmar envío» para aprobar solo el importe.')+' '+tariffNote+' No hay pedido, reserva ni pago.');
  }
  return say('Envío de prueba a '+p.label+' · Cobertura verificada\nProductos: '+money(expected.itemsMinor)+'\nServicio: '+money(expected.serviceFeeMinor)+'\nEnvío LAB: '+money(expected.deliveryFeeMinor)+(expected.tipMinor? '\nPropina al repartidor: '+money(expected.tipMinor):'')+'\nImporte de prueba: '+money(expected.totalMinor)+' MXN. Tarifa fija de laboratorio; no es una tarifa comercial ni una estimación de distancia. No hay pedido, reserva ni pago.');
 }catch(e){
  if(['M11_DELIVERY_OUTSIDE_COVERAGE','M11_DELIVERY_CITY_MISMATCH'].includes(e?.message))return say('Ese destino no está dentro de la cobertura de prueba de esta sucursal. No se creó ningún pedido.');
  return say('No pude verificar el destino o el importe completo. Consulta tus domicilios y el carrito nuevamente. No hay cotización confirmada ni pago.');
 }
}
