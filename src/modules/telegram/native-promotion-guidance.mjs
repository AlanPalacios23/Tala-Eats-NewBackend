// P3.3: explicit coupon consultation, never application or redemption.
import {normalizeCustomerText} from './customer-intents.mjs';
import {cleanCatalogCart,cleanCustomBasket,linkedPickupCart} from './catalog-cart.mjs';
import {quoteOrder} from '../orders/pricing.ts';
const money=n=>'$'+BigInt(n)/100n+'.'+String(BigInt(n)%100n).padStart(2,'0');
export function nativePromotionIntent(raw){
 if(typeof raw!=='string'||raw.length>180||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const t=normalizeCustomerText(raw);
 if(/^(?:hay promociones|que promociones hay|tienen descuentos|hay descuentos|que descuentos hay|que cupones hay|ver promociones)$/.test(t))return {kind:'guidance'};
 const m=t.match(/^(?:consulta(?:r)? cupon|verifica(?:r)? cupon|cuanto ahorro con el cupon|cuanto ahorro con cupon) ([a-z0-9_-]{4,16})$/);
 return m?{kind:'preview',code:m[1].toUpperCase()}:null;
}
const invalid=()=>({text:'No pude verificar ese cupón para este carrito. Puede estar vencido, agotado, no corresponder a la sucursal o no estar disponible. No apliqué ningún descuento.',protect_content:true});
export async function nativePromotionReply(intent,basket,port,mode){
 if(mode==='table')return {text:'Todavía no tengo una consulta verificada de promociones para el servicio en mesa. Pregunta al restaurante. No apliqué ningún descuento.'};
 if(intent.kind==='guidance')return {text:'No tengo un listado verificable de promociones activas. Si tienes un código, escribe «Consulta cupón CODIGO». No voy a inventar ofertas ni aplicar descuentos automáticamente.'};
 if(mode==='delivery')return {text:'Para domicilio, el descuento depende de la cotización de tu dirección y carrito. Usa «Aplicar cupón» y luego cotiza tu domicilio para verificarlo. Esta consulta no aplicó ningún cupón.',protect_content:true};
 if(mode!=='pickup'||typeof port?.couponPreview!=='function'||typeof port?.modifierPreview?.describe!=='function')return {text:'La consulta de cupones para recogida todavía no está disponible en este servicio.',protect_content:true};
 const cart=cleanCatalogCart(basket?.catalogCart??[]),custom=cleanCustomBasket(basket?.catalogCustomBasket??[]);
 if(!cart||!custom)return invalid();
 if(custom.length)return {text:'Tu carrito tiene personalizaciones. Para verificar un descuento con extras, usa el flujo existente de cupón y revisión de carrito. No modifiqué nada.',protect_content:true};
 if(!cart.length)return {text:'Agrega primero los productos a tu carrito para consultar cuánto ahorrarías. No apliqué ningún cupón.',protect_content:true};
 try{
  for(const l of cart){
   const m=await port.modifierPreview.describe({storeId:l.storeId,branchId:l.branchId,variantId:l.variantId});
   if(m?.previewOnly!==true||m.cartChanged!==false||m.stockReserved!==false||m.paymentConfirmed!==false||m.commercialReady!==false||m.version!==l.version||m.baseUnitMinor!==l.priceMinor||!Array.isArray(m.groups)||m.groups.length)return invalid();
  }
  const q=quoteOrder({fulfillment:'pickup',lines:cart.map(l=>({unitMinor:BigInt(l.priceMinor),quantity:l.quantity})),deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  const p=await port.couponPreview(linkedPickupCart(cart),intent.code);
  if(p?.code!==intent.code||p.currency!=='MXN'||p.basePolicy!==q.policyVersion||p.financing!=='platform_funded_original_fee_base'||p.previewOnly!==true||p.cartChanged!==false||p.stockReserved!==false||p.paymentConfirmed!==false||p.commercialReady!==false||p.redeemed!==false||p.published!==false||p.usageReserved!==false||!Number.isSafeInteger(p.percentBps)||p.percentBps<100||p.percentBps>5000||!Number.isSafeInteger(p.remainingUsesIllustrative)||p.remainingUsesIllustrative<1||!/^20\d{2}-\d{2}-\d{2}$/.test(p.expiresOn??''))return invalid();
  const discount=(q.itemsMinor*BigInt(p.percentBps)+5000n)/10000n;
  if(discount<=0n||q.platformGrossMinor<discount||p.additionalPlatformFundingMinor!=='0'||p.itemsMinor!==String(q.itemsMinor)||p.serviceFeeMinor!==String(q.serviceFeeMinor)||p.deliveryFeeMinor!=='0'||p.tipMinor!=='0'||p.originalTotalMinor!==String(q.totalMinor)||p.discountMinor!==String(discount)||p.discountedItemsMinor!==String(q.itemsMinor-discount)||p.illustrativeTotalMinor!==String(q.totalMinor-discount)||p.illustrativeMerchantPayableMinor!==String(q.merchantPayableMinor)||p.illustrativePlatformNetMinor!==String(q.platformGrossMinor-discount))return invalid();
  // Recheck modifiers after the backend preview; a changed configuration is not a plain-cart quote.
  for(const l of cart){
   const m=await port.modifierPreview.describe({storeId:l.storeId,branchId:l.branchId,variantId:l.variantId});
   if(m?.previewOnly!==true||m.cartChanged!==false||m.stockReserved!==false||m.paymentConfirmed!==false||m.commercialReady!==false||m.version!==l.version||m.baseUnitMinor!==l.priceMinor||!Array.isArray(m.groups)||m.groups.length)return invalid();
  }
  return {text:'Cupón '+p.code+' · consulta de prueba para recogida.\nProductos: '+money(q.itemsMinor)+'\nServicio: '+money(q.serviceFeeMinor)+'\nAhorro estimado: '+money(discount)+' ('+(p.percentBps/100)+'%)\nTotal sin cupón: '+money(q.totalMinor)+'\nTotal estimado con cupón: '+money(q.totalMinor-discount)+' MXN.\nVigencia informada: '+p.expiresOn+'. Sujeto a nueva validación y disponibilidad de usos. No se aplicó ni reservó el cupón. Si quieres usarlo, escribe «Aplicar cupón '+p.code+'» y revisa el carrito.',protect_content:true};
 }catch{return invalid();}
}
