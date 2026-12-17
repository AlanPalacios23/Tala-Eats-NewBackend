import test from 'node:test';
import assert from 'node:assert/strict';
import {nativePromotionIntent,nativePromotionReply} from '../src/modules/telegram/native-promotion-guidance.mjs';
import {nativeMenuIntent,nativeMenuReply} from '../src/modules/telegram/native-menu.mjs';
import {createNativeFoodEntry,NATIVE_FOOD_APPROVAL} from '../src/modules/telegram/native-food-entry.mjs';
import {quoteOrder} from '../src/modules/orders/pricing.ts';
import {POLICY_VERSION} from '../src/modules/telegram/onboarding.mjs';
const a={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
const intent=nativePromotionIntent('Consulta cupón AHORRO10');
const basket=()=>({catalogCart:[{...a,quantity:2}],couponCode:'OTRO10'});
function fixture(){
 const calls=[];
 const q=quoteOrder({fulfillment:'pickup',lines:[{unitMinor:10000n,quantity:2}],deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
 const discount=2000n;
 const p={code:'AHORRO10',percentBps:1000,expiresOn:'2099-12-31',remainingUsesIllustrative:2,currency:'MXN',basePolicy:q.policyVersion,financing:'platform_funded_original_fee_base',previewOnly:true,cartChanged:false,stockReserved:false,paymentConfirmed:false,commercialReady:false,redeemed:false,published:false,usageReserved:false,additionalPlatformFundingMinor:'0',itemsMinor:String(q.itemsMinor),serviceFeeMinor:String(q.serviceFeeMinor),deliveryFeeMinor:'0',tipMinor:'0',originalTotalMinor:String(q.totalMinor),discountMinor:String(discount),discountedItemsMinor:String(q.itemsMinor-discount),illustrativeTotalMinor:String(q.totalMinor-discount),illustrativeMerchantPayableMinor:String(q.merchantPayableMinor),illustrativePlatformNetMinor:String(q.platformGrossMinor-discount)};
 const port={discover:async()=>[],modifierPreview:{describe:async()=>({previewOnly:true,cartChanged:false,stockReserved:false,paymentConfirmed:false,commercialReady:false,version:1,baseUnitMinor:'10000',groups:[]})},couponPreview:async(cart,code)=>{calls.push({cart,code});return {...p};}};
 return {port,calls,p};
}
test('P3.3 explicit consultation never intercepts application, payment or untrusted input',()=>{
 assert.deepEqual(nativePromotionIntent('¿Hay promociones?'),{kind:'guidance'});
 assert.deepEqual(intent,{kind:'preview',code:'AHORRO10'});
 assert.deepEqual(nativePromotionIntent('Cuánto ahorro con el cupón ahorro10'),intent);
 for(const raw of ['Aplicar cupón AHORRO10','Consulta cupón AHORRO10 y paga','Consulta cupón @usuario','Consulta cupón https://example.org'])assert.equal(nativePromotionIntent(raw),null);
 assert.ok(nativeMenuIntent('¿Hay descuentos?').promotion);
});
test('P3.3 canonical coupon consultation calculates exact savings and preserves original basket',async()=>{
 const {port,calls}=fixture(),b=basket(),before=structuredClone(b);
 const r=await nativePromotionReply(intent,b,port,'pickup');
 assert.match(r.text,/Ahorro estimado: \$20\.00 \(10%\)/);
 assert.match(r.text,/Total sin cupón: \$214\.00/);
 assert.match(r.text,/Total estimado con cupón: \$194\.00/);
 assert.match(r.text,/No se aplicó ni reservó/);
 assert.deepEqual(b,before);assert.equal(r.protect_content,true);
 assert.deepEqual(calls,[{cart:{storeId:a.storeId,branchId:a.branchId,lines:[{variantId:a.variantId,quantity:2,expectedVariantVersion:1}]},code:'AHORRO10'}]);
});
test('P3.3 fails closed on unavailable or inconsistent coupon evidence',async()=>{
 for(const patch of [{code:'OTRO10'},{usageReserved:true},{redeemed:true},{published:true},{remainingUsesIllustrative:0},{discountMinor:'999'},{illustrativeTotalMinor:'1'},{additionalPlatformFundingMinor:'1'}]){
  const {port,p}=fixture();port.couponPreview=async()=>({...p,...patch});const b=basket(),before=structuredClone(b);
  const r=await nativePromotionReply(intent,b,port,'pickup');assert.match(r.text,/No pude verificar/);assert.doesNotMatch(r.text,/Total estimado con cupón/);assert.deepEqual(b,before);
 }
 const {port}=fixture();port.couponPreview=async()=>{throw Error('M11_CRECE_COUPON_EXPIRED');};
 assert.match((await nativePromotionReply(intent,basket(),port,'pickup')).text,/No pude verificar/);
});
test('P3.3 modifier drift, empty cart, delivery and table guidance do not claim a verified discount',async()=>{
 const {port,calls}=fixture();let reads=0;const describe=port.modifierPreview.describe;
 port.modifierPreview.describe=async()=>({...await describe(),groups:++reads>1?[{id:'required'}]:[]});
 assert.match((await nativePromotionReply(intent,basket(),port,'pickup')).text,/No pude verificar/);
 assert.equal(calls.length,1);
 assert.match((await nativePromotionReply(intent,{catalogCart:[]},port,'pickup')).text,/Agrega primero/);
 assert.match((await nativePromotionReply(intent,basket(),port,'delivery')).text,/cotiza tu domicilio/);
 assert.match((await nativePromotionReply({kind:'guidance'},basket(),port,'pickup')).text,/No tengo un listado verificable/);
 const r=await nativeMenuReply('¿Hay promociones?',{}, {visit:{sessionId:a.variantId},assertVisit:async()=>{}},null);
 assert.match(r.text,/servicio en mesa/);assert.equal(calls.length,1);
});
test('P3.3 authenticated Food route leaves applied coupon and cart unchanged, denies failed proof',async()=>{
 const {port,calls}=fixture();
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',TALA_TELEGRAM_NATIVE_FOOD_APPROVAL:NATIVE_FOOD_APPROVAL};
 const entry=withCustomer=>createNativeFoodEntry({env,allowed:new Set(['17']),registration:{withCustomer}});
 const update={update_id:1,message:{text:'Consulta cupón AHORRO10',chat:{type:'private',id:17},from:{id:17,is_bot:false}}};
 const s={role:'customer',onboarding:{version:POLICY_VERSION,acceptedAt:1,role:'customer'},nativeFoodMode:'pickup',nativeFoodBasket:basket()},before=structuredClone(s);
 const r=await entry(async(u,work)=>work('internal')).handle(update,port,s);
 assert.match(r.text,/Ahorro estimado/);assert.deepEqual(s,before);
 const denied=await entry(async()=>{throw Error('TELEGRAM_NATIVE_ACCOUNT_REQUIRED');}).handle(update,port,s);
 assert.doesNotMatch(denied.text,/AHORRO10/);assert.deepEqual(s,before);assert.equal(calls.length,1);
});
