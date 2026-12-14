// Food pickup customization preview. No writes to cart, orders, inventory or payments.
import {createHash} from 'node:crypto';
import {normalizeCustomerText} from './customer-intents.mjs';
import {cleanCatalogChoices,cleanOffer,catalogChoiceKey} from './catalog-cart.mjs';
import {validateModifierGroups,schemaDigest,applyModifierGroup,priceModifiers} from '../whatsapp/modifiers.ts';
import {quoteOrder} from '../orders/pricing.ts';
const money=v=>{const n=BigInt(v);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
const say=text=>({text});
const flags=q=>q?.previewOnly===true&&q.cartChanged===false&&q.stockReserved===false&&q.paymentConfirmed===false&&q.commercialReady===false;
export async function nativeFoodModifierReply(raw,basket,port,now=Date.now()){
 const t=normalizeCustomerText(raw);
 if(!/^(?:personalizar|cotizar personalizacion)(?: |$)/.test(t))return null;
 const show=t.match(/^personalizar ([1-8])$/);
 const select=t.match(/^cotizar personalizacion ([1-8]) ([a-f0-9]{12}) cantidad ([1-9]|10) opciones ([0-8](?:,[1-8]){0,7}(?:;[0-8](?:,[1-8]){0,7}){0,7})$/);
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
  return say('Cotización de personalización para recoger: '+quantity+' × '+current.name+'\n'+(priced.labels.join('\n')||'Sin extras')+'\nProductos: '+money(expected.itemsMinor)+'\nServicio: '+money(expected.serviceFeeMinor)+'\nTotal de prueba: '+money(expected.totalMinor)+' MXN.\nTodavía no se agregó al carrito ni se creó un pedido.');
 }catch{return say('No pude validar esas opciones o su precio actual. Vuelve a buscar el producto y elige la personalización nuevamente. Tu carrito no cambió.');}
}
