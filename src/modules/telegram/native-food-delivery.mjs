// Delivery preview only. No raw destination, coordinates or address in chat state.
import {createHash} from 'node:crypto';
import {normalizeCustomerText} from './customer-intents.mjs';
import {cleanCatalogCart,linkedPickupCart,validateMappedQuote} from './catalog-cart.mjs';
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
function cartDigest(basket){
 const cart=cleanCatalogCart(basket?.catalogCart??[]);
 if(!cart?.length||basket?.catalogCustomBasket?.length)return null;
 return createHash('sha256').update(JSON.stringify(cart)).digest('hex');
}
export function cleanNativeDeliveryReview(basket,now=Date.now()){
 const r=basket?.deliveryReview,proof=cleanProof(r?.proof),digest=cartDigest(basket);
 if(!digest||!proof||proof.expires<=now||proof.expires>now+300000||r.digest!==digest||typeof r.placeId!=='string'||!uuid.test(r.placeId)||!Number.isSafeInteger(r.placeVersion)||r.placeVersion<1||!validVersion(r.tariffVersion)||typeof r.totalMinor!=='string'||!/^[1-9][0-9]{0,11}$/.test(r.totalMinor)||!['reviewed','confirmed'].includes(r.status))return null;
 return {digest,placeId:r.placeId,placeVersion:r.placeVersion,tariffVersion:r.tariffVersion,totalMinor:r.totalMinor,proof,status:r.status};
}
export async function nativeFoodDeliveryReply(raw,basket,delivery){
 const t=normalizeCustomerText(raw);
 const show=/^(?:mis domicilios|ver domicilios|elegir domicilio|cotizar envio)$/.test(t);
 const selected=t.match(/^cotizar domicilio ([1-9]|1[0-5]) ([a-f0-9]{12})$/);
 const confirm=/^(?:confirmar envio|confirmo|si,? confirmo)$/.test(t);
 const prior=cleanNativeDeliveryReview(basket);
 if(confirm&&(!prior||typeof delivery.confirm!=='function')){if(basket)delete basket.deliveryReview;return say('Primero cotiza un domicilio y revisa el importe vigente. No se solicitó un pago.');}
 if(!show&&!selected&&!confirm)return say('Estás en Food · Domicilio de prueba. Prepara un carrito para recoger, vuelve a domicilio y escribe «Mis domicilios». Todavía no hay pedidos ni pagos.');
 if(basket)delete basket.deliveryReview;
 try{
  const places=await delivery.places();
  if(!Array.isArray(places)||places.length>15||places.some(p=>!uuid.test(p.id??'')||!Number.isSafeInteger(p.version)||p.version<1||!/^DEMO [a-zA-Z0-9 _-]{1,45}$/.test(p.label??''))||new Set(places.map(p=>p.id)).size!==places.length)throw Error('INVALID_PLACES');
  if(!places.length)return say('No tienes domicilios ficticios autorizados. El administrador debe preparar un destino de prueba. No compartas tu dirección real.');
  const key=createHash('sha256').update(JSON.stringify(places.map(p=>[p.id,p.version,p.label]))).digest('hex').slice(0,12);
  if(show)return say('Tus domicilios de prueba:\n'+places.map((p,i)=>(i+1)+'. '+p.label).join('\n')+'\nElige un destino escribiendo «cotizar domicilio 1 '+key+'» (cambia el número según tu elección).');
  const p=confirm?places.find(x=>x.id===prior.placeId&&x.version===prior.placeVersion):places[Number(selected[1])-1];
  if(!p||(!confirm&&selected[2]!==key))return say('La lista de domicilios cambió. Consulta Mis domicilios nuevamente.');
  if(basket?.catalogCustomBasket?.length)return say('La entrega de productos personalizados todavía requiere integración. No voy a omitir tus ingredientes ni calcular un total parcial.');
  const cart=cleanCatalogCart(basket?.catalogCart??[]);
  if(!cart?.length)return say('Tu carrito está vacío. Agrega productos para recoger y luego vuelve a domicilio.');
  const input={placeId:p.id,placeVersion:p.version,cart:linkedPickupCart(cart)};
  const q=confirm?await delivery.confirm(input,prior.proof):await delivery.quote(input);
  if(!['native_fixed_lab_tariff','native_distance_lab_tariff'].includes(q?.source)||q.testOnly!==true||q.commercialReady!==false||q.coverageChecked!==true||q.orderCreated!==false||q.stockReserved!==false||q.paymentAuthorized!==false||q.placeId!==p.id||q.placeVersion!==p.version)throw Error('QUOTE_INVALID');
  const dynamic=q.source==='native_distance_lab_tariff';
  let deliveryFee=3900n,driverBase=3200n,tariffNote='Tarifa fija de laboratorio; no es una tarifa comercial.';
  if(dynamic){
   const p=q.pricing,tariff=q.tariff;
   if(typeof delivery.confirm!=='function'||!p||!tariff||!distanceVersion(q.tariffVersion)||p.tariffVersion!==q.tariffVersion||tariff.version!==q.tariffVersion||p.source!=='synthetic_lab')throw Error('QUOTE_INVALID');
   deliveryFee=deliveryFeeLab({distanceMeters:p.distanceMeters,source:p.source},tariff);
   if(deliveryFee>100000n||p.deliveryFeeMinor!==String(deliveryFee)||p.driverBaseMinor!==String(deliveryFee))throw Error('QUOTE_INVALID');
   driverBase=deliveryFee;
   tariffNote='Distancia en línea recta de prueba: '+(p.distanceMeters/1000).toFixed(2)+' km. No es una ruta vial, ETA ni tarifa comercial.';
  }else if(q.pricing!==undefined||q.tariff!==undefined||(q.tariffVersion!==undefined&&q.tariffVersion!==tariffVersion))throw Error('QUOTE_INVALID');
  const expected=quoteOrder({lines:cart.map(l=>({unitMinor:BigInt(l.priceMinor),quantity:l.quantity})),fulfillment:'delivery',deliveryFeeMinor:deliveryFee,driverBaseMinor:driverBase,tipMinor:0n});
  // Reuse existing mapped quote validator; verify all remaining money fields too.
  validateMappedQuote({...q,source:'real_m6_and_m1_read_contracts',m6StockReserved:false,paymentConfirmed:false},cart,expected);
  for(const [k,v] of Object.entries(expected))if(q.quote[k]!==String(v))throw Error('QUOTE_INVALID');
  if(typeof delivery.confirm==='function'){
   const proof=cleanProof(q.review),now=Date.now();
   if(!proof||proof.expires<=now||proof.expires>now+300000||!validVersion(q.tariffVersion))throw Error('REVIEW_INVALID');
   if(confirm&&(q.estimateConfirmed!==true||JSON.stringify(proof)!==JSON.stringify(prior.proof)||prior.totalMinor!==String(expected.totalMinor)||prior.tariffVersion!==q.tariffVersion))throw Error('REVIEW_CHANGED');
   basket.deliveryReview={digest:cartDigest(basket),placeId:p.id,placeVersion:p.version,tariffVersion:q.tariffVersion,totalMinor:String(expected.totalMinor),proof,status:confirm?'confirmed':'reviewed'};
   return say('Envío de prueba a '+p.label+' · Cobertura verificada\nProductos: '+money(expected.itemsMinor)+'\nServicio: '+money(expected.serviceFeeMinor)+'\nEnvío LAB: '+money(expected.deliveryFeeMinor)+'\nImporte de prueba: '+money(expected.totalMinor)+' MXN. '+(confirm?'Cotización firmada confirmada.':'Cotización firmada vigente durante cinco minutos. Escribe «confirmar envío» para aprobar solo el importe.')+' '+tariffNote+' No hay pedido, reserva ni pago.');
  }
  return say('Envío de prueba a '+p.label+' · Cobertura verificada\nProductos: '+money(expected.itemsMinor)+'\nServicio: '+money(expected.serviceFeeMinor)+'\nEnvío LAB: '+money(expected.deliveryFeeMinor)+'\nImporte de prueba: '+money(expected.totalMinor)+' MXN. Tarifa fija de laboratorio; no es una tarifa comercial ni una estimación de distancia. No hay pedido, reserva ni pago.');
 }catch(e){
  if(['M11_DELIVERY_OUTSIDE_COVERAGE','M11_DELIVERY_CITY_MISMATCH'].includes(e?.message))return say('Ese destino no está dentro de la cobertura de prueba de esta sucursal. No se creó ningún pedido.');
  return say('No pude verificar el destino o el importe completo. Consulta tus domicilios y el carrito nuevamente. No hay cotización confirmada ni pago.');
 }
}
