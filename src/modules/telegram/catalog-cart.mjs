// M6 catalog cart preview only. No order creation, stock reservation or payment.
import {createHash,randomUUID} from 'node:crypto';
import {foodOrderIntent,normalizeFood,normalizeCustomerText} from './customer-intents.mjs';
import {quoteOrder} from '../orders/pricing.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text=v=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,80):'';
const money=v=>{const n=BigInt(v);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
const norm=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().replace(/^[¿¡]+|[?!.]+$/g,'');
const say=text=>({text});
const actions=text=>({text,reply_markup:{inline_keyboard:[[{text:'Ver carrito',callback_data:'catalog:cart'},{text:'Revisar pedido',callback_data:'catalog:review'}]]}});
const ref=o=>({storeId:o.storeId,branchId:o.branchId,variantId:o.variantId});
const same=(a,b)=>a.storeId===b.storeId&&a.branchId===b.branchId&&a.variantId===b.variantId;
const sameBranch=(a,b)=>a.storeId===b.storeId&&a.branchId===b.branchId;
export function cleanOffer(o){
 if(!o||!['storeId','branchId','variantId'].every(k=>typeof o[k]==='string'&&uuid.test(o[k]))||!text(o.name)||!text(o.storeName)||!text(o.label)||!text(o.branchName)||typeof o.priceMinor!=='string'||!/^[0-9]{1,10}$/.test(o.priceMinor)||BigInt(o.priceMinor)<=0n||!Number.isSafeInteger(o.version)||o.version<1||o.version>2147483646||typeof o.tracked!=='boolean'||!Number.isSafeInteger(o.stock)||o.stock<0)return null;
 return {...ref(o),name:text(o.name),label:text(o.label),storeName:text(o.storeName),branchName:text(o.branchName),priceMinor:o.priceMinor,version:o.version,tracked:o.tracked,stock:o.stock};
}
const available=(o,q)=>!o.tracked||o.stock>=q;
// Modifier-bearing items cannot enter the legacy unmodified cart in this optional LAB mode.
async function plainAllowed(port,offer){if(!port.modifierPreview)return true;const m=await port.modifierPreview.describe(ref(offer));return m.previewOnly===true&&m.version===offer.version&&m.baseUnitMinor===offer.priceMinor&&Array.isArray(m.groups)&&m.groups.length===0;}
export async function requirePlainCheckoutCart(port,lines){
 if(!port?.modifierPreview)return;
 const cart=cleanCatalogCart(lines);if(!cart?.length)throw Error('TELEGRAM_CART_INVALID');
 for(const line of cart){if(!await plainAllowed(port,line))throw Error('TELEGRAM_MODIFIER_CHECKOUT_DISABLED');}
}
const equal=(a,b)=>same(a,b)&&a.version===b.version&&a.priceMinor===b.priceMinor&&a.name===b.name&&a.label===b.label&&a.storeName===b.storeName&&a.branchName===b.branchName;
export function rememberCatalogOffers(session,rows,now=Date.now()){
 const list=rows.slice(0,8).map(cleanOffer).filter(o=>o&&available(o,1));
 const unique=list.filter((o,i)=>list.findIndex(x=>same(x,o))===i);
 if(unique.length)session.catalogChoices={offers:unique,expires:now+300000};
 else delete session.catalogChoices;
 return unique;
}
export function cleanCatalogCart(value){
 if(!Array.isArray(value)||value.length>8)return null;
 const lines=value.map(l=>{const o=cleanOffer(l);return o&&Number.isSafeInteger(l.quantity)&&l.quantity>=1&&l.quantity<=10?{...o,quantity:l.quantity}:null;});
 if(lines.some(x=>!x)||lines.some((x,i)=>!sameBranch(x,lines[0])||lines.findIndex(y=>same(x,y))!==i))return null;
 return lines;
}
// Durable custom selection stores the server offer and normalized options, not
// a payment authorization, signed review, image, or client supplied price.
export function cleanCustomBasket(value){
 if(!Array.isArray(value)||value.length>8)return null;
 const cart=cleanCatalogCart(value);if(!cart)return null;
 const ident=/^[a-z][a-z0-9_]{0,23}$/;
 const out=[];
 for(let i=0;i<cart.length;i++){
  const l=value[i],seen=new Set();
  if(typeof l.schemaDigest!=='string'||!(/^[a-f0-9]{64}$/.test(l.schemaDigest))||!Array.isArray(l.selections)||l.selections.length>8||!Array.isArray(l.labels)||l.labels.length>64||l.labels.some(x=>typeof x!=='string'||!x.trim()||x.length>160||/[\u0000-\u001f\u007f]/.test(x)))return null;
  const selections=[];
  for(const s of l.selections){
   if(!s||typeof s!=='object'||Array.isArray(s)||Object.keys(s).sort().join('|')!=='groupId|optionIds'||typeof s.groupId!=='string'||!ident.test(s.groupId)||seen.has(s.groupId)||!Array.isArray(s.optionIds)||s.optionIds.length>8||s.optionIds.some(x=>typeof x!=='string'||!ident.test(x))||new Set(s.optionIds).size!==s.optionIds.length)return null;
   seen.add(s.groupId);selections.push({groupId:s.groupId,optionIds:[...s.optionIds].sort()});
  }
  selections.sort((a,b)=>a.groupId.localeCompare(b.groupId));
  out.push({...cart[i],schemaDigest:l.schemaDigest,selections,labels:[...l.labels]});
 }
 return out;
}
export function cleanCatalogChoices(value){
 if(!value||!Number.isSafeInteger(value.expires)||!Array.isArray(value.offers)||value.offers.length>8)return null;
 const offers=value.offers.map(cleanOffer);
 if(offers.some(x=>!x)||offers.some((x,i)=>offers.findIndex(y=>same(x,y))!==i))return null;
 return {offers,expires:value.expires};
}
export function linkedPickupCart(lines){
 const cart=cleanCatalogCart(lines);if(!cart?.length)throw Error('TELEGRAM_CART_INVALID');
 return {storeId:cart[0].storeId,branchId:cart[0].branchId,lines:cart.map(l=>({variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.version}))};
}
export function validateMappedQuote(result,lines,expected){
 const cart=linkedPickupCart(lines);
 if(result?.source!=='real_m6_and_m1_read_contracts'||result.commercialReady!==false||result.m6StockReserved!==false||result.paymentConfirmed!==false||result.storeId!==cart.storeId||result.branchId!==cart.branchId||!Array.isArray(result.lines)||result.lines.length!==cart.lines.length||!result.quote)throw Error('TELEGRAM_MAPPED_QUOTE_INVALID');
 for(const key of ['policyVersion','itemsMinor','serviceFeeMinor','deliveryFeeMinor','tipMinor','totalMinor'])if(result.quote[key]!==String(expected[key]))throw Error('TELEGRAM_MAPPED_QUOTE_DIVERGENCE');
 for(const line of lines){const checked=result.lines.filter(x=>x.variantId===line.variantId);if(checked.length!==1||checked[0].expectedVersion!==line.version||checked[0].unitMinor!==line.priceMinor||checked[0].quantity!==line.quantity||checked[0].name!==line.name+' — '+line.label)throw Error('TELEGRAM_MAPPED_QUOTE_DIVERGENCE');}
 return result.quote;
}
// Approval is bound to the exact reviewed cart, not a generic yes or a provider action.
export function catalogFingerprint(lines){
 const cart=cleanCatalogCart(lines);
 if(!cart?.length)throw Error('TELEGRAM_CART_INVALID');
 return createHash('sha256').update(JSON.stringify(cart.map(l=>({storeId:l.storeId,branchId:l.branchId,variantId:l.variantId,version:l.version,quantity:l.quantity,priceMinor:l.priceMinor,name:l.name,label:l.label})))).digest('hex');
}
export function cleanCheckoutReview(v,lines){
 if(!v||!lines?.length||v.fingerprint!==catalogFingerprint(lines)||!Number.isSafeInteger(v.expires)||!/^\d{1,12}$/.test(v.totalMinor??'')||typeof v.id!=='string'||!uuid.test(v.id))return null;
 if(!['reviewed','confirmed'].includes(v.status))return null;
 return {id:v.id,fingerprint:v.fingerprint,expires:v.expires,totalMinor:v.totalMinor,status:v.status};
}
export function catalogChoiceKey(choices){const c=cleanCatalogChoices(choices);return c?createHash('sha256').update(JSON.stringify(c)).digest('hex').slice(0,12):null;}
const counts={un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5};
const indexWords={primero:1,primera:1,segundo:2,segunda:2,tercero:3,tercera:3,cuarto:4,cuarta:4,quinto:5,quinta:5};
const quantity=x=>x?(counts[x]??Number(x)):1;
const index=x=>indexWords[x]??Number(x);
export async function catalogCartReply(raw,session,port,now=Date.now()){
 if(session.journey||['merchant','driver'].includes(session.role)||typeof raw!=='string'||raw.length>240)return null;
 const button=raw.match(/^catalog:pick:([1-8]):([a-f0-9]{12})(?::([1-9]|10))?$/);
 if(button){if(catalogChoiceKey(session.catalogChoices)!==button[2])return say('Esa opción ya cambió. Busca el platillo nuevamente.');raw='agrega '+(button[3]??'1')+' opcion '+button[1];}
 const natural=foodOrderIntent(raw);
 const t=normalizeCustomerText(raw).replace(/^si,?\s+¿?(?=cuanto llevo|cuanto es|revisar)/,'').replace(/^[¿¡]+/,'').trim(),cart=cleanCatalogCart(session.catalogCart??[])??[];
 const pick=t.match(/^(?:quiero|agrega|agregame|ponme|dame|me llevo|elijo) (?:(un|una|uno|dos|tres|cuatro|cinco|[1-9]|10) (?:del |de la |de el |de )?)?(?:(?:el |la )?(primero|primera|segundo|segunda|tercero|tercera|cuarto|cuarta|quinto|quinta)|(?:opcion |numero )([1-8]))$/);
 const remove=t.match(/^(?:quita|elimina|retira) (?:la |el )?(?:opcion |producto )([1-8])(?: del carrito)?$/);
 const adjust=t.match(/^(?:deja|dejame|cambia|ajusta) (?:la |el )?(?:opcion |producto )([1-8]) (?:a|en) (un|una|uno|dos|tres|cuatro|cinco|[1-9]|10)(?: unidades)?$/);
 const singleAdjust=t.match(/^(?:dejame|deja|cambia a|solo quiero) (un|una|uno|dos|tres|cuatro|cinco|[1-9]|10)(?: unidades)?$/);
 const viewing=/^(?:carrito|ver (?:mi |el )?carrito|cuanto llevo|cuanto es|cuanto seria|cuanto sale|cual es el total|revisar (?:mi |el )?carrito|revisar pedido)$/.test(t);
 const clearing=/^(?:vaciar (?:mi |el )?carrito|quita todo)$/.test(t);
 const confirm=/^(?:si,? confirmo|confirmo|confirmar pedido)$/.test(t);
 const pay=/^(?:quiero pagar|pagar|finalizar pedido)$/.test(t);
 if(!natural&&!pick&&!remove&&!adjust&&!singleAdjust&&!viewing&&!clearing&&!confirm&&!pay)return null;
 if(cleanCustomBasket(session.catalogCustomBasket)?.length)return say('Tienes una selección personalizada guardada. Abre el catálogo para editarla, revisar el total o finalizar tu pedido de prueba.');
 if(!session.catalogChoices&&!cart.length&&!session.catalogCart&&!port)return null;
 if(port&&!cart.length&&(viewing||confirm||pay))return say('Tu carrito está vacío. Busca algo que se te antoje y elige una opción para agregarla.');
 if(clearing){session.catalogCart=[];delete session.catalogChoices;delete session.catalogReview;return say('Listo, vacié tu carrito del catálogo de prueba.');}
 if(!port||typeof port.read!=='function')return say('El catálogo de prueba no está conectado. No puedo validar tu selección en este momento.');
 if(pay||confirm&&typeof port.preview!=='function')return say('Tu carrito del catálogo está en fase de revisión. Todavía no está habilitado el pago ni la creación de pedidos desde este recorrido.');
 try{
  if(natural||pick){
   let choices=cleanCatalogChoices(session.catalogChoices);
   let selection=natural;
   if(natural&&(!Number.isSafeInteger(natural.qty)||natural.qty<1||natural.qty>10))return say('Puedes agregar de 1 a 10 órdenes de cada producto. ¿Cuántas quieres?');
   if(natural?.kind==='named'){
    const food=normalizeFood(natural.food), matches=o=>normalizeFood(o.name).includes(food);
    let candidates=choices&&choices.expires>now?choices.offers.filter(matches):[];
    // Search by product name, not the entire conversational sentence. Do not erase prior options on miss.
    if(!candidates.length){const rows=await port.search(food);if(!Array.isArray(rows))throw Error('TELEGRAM_CATALOG_INVALID');candidates=rows.map(cleanOffer).filter(o=>o&&matches(o)&&available(o,natural.qty));}
    if(cart.length)candidates=candidates.filter(o=>sameBranch(cart[0],o));
    candidates=candidates.filter(o=>available(o,(cart.find(x=>same(x,o))?.quantity??0)+natural.qty));
    if(!candidates.length)return say('No encontré esa cantidad disponible'+(cart.length?' en el restaurante de tu carrito':'')+'. Tu carrito sigue igual. ¿Buscamos otra opción?');
    const offers=rememberCatalogOffers(session,candidates,now);choices=cleanCatalogChoices(session.catalogChoices);
    if(offers.length>1){const key=catalogChoiceKey(choices);return {text:'¡Claro! '+natural.qty+' órdenes de '+food+'. ¿De cuál restaurante las prefieres?\n\n'+offers.map((o,i)=>(i+1)+'. '+o.storeName+' · '+o.name+' · '+money(BigInt(o.priceMinor)*BigInt(natural.qty))).join('\n')+'\n\nImporte de productos; el servicio se calcula en el carrito.',reply_markup:{inline_keyboard:offers.map((o,i)=>[{text:'Elegir '+(i+1)+' · '+o.storeName.slice(0,30),callback_data:'catalog:pick:'+(i+1)+':'+key+':'+natural.qty}])}};}
    selection={kind:'option',index:1,qty:natural.qty,food:null};
   }
   if(!choices||choices.expires<=now)return say('Las opciones anteriores caducaron. Busquemos nuevamente el platillo para verificar su precio y disponibilidad.');
   const chosen=choices.offers[(selection?.index??index(pick[2]??pick[3]))-1],qty=selection?.qty??quantity(pick[1]);
   if(chosen&&selection?.food&&!normalizeFood(chosen.name).includes(normalizeFood(selection.food)))return say('Esa opción es '+chosen.name+'. ¿Quieres ese platillo o prefieres que busque '+selection.food+'?');
   if(!chosen||!Number.isSafeInteger(qty)||qty<1||qty>10)return say('Elige una de las opciones disponibles y una cantidad de 1 a 10.');
   if(cart.length&&!sameBranch(cart[0],chosen))return say('Por ahora cada carrito corresponde a un solo restaurante y sucursal. Puedes vaciar el carrito si quieres cambiar de restaurante.');
   const old=cart.find(x=>same(x,chosen)),total=(old?.quantity??0)+qty;
   if(total>10||(!old&&cart.length>=8))return say('Alcanzaste el límite de productos de este piloto.');
   const current=cleanOffer(await port.read(ref(chosen)));
   if(!current||!equal(current,chosen)||old&&!equal(current,old)||!available(current,total)){delete session.catalogChoices;return say('La disponibilidad o el precio cambió. No agregué nada. Busquemos de nuevo para actualizar tu selección.');}
   if(!await plainAllowed(port,current)){delete session.catalogReview;return say('Este platillo requiere el nuevo flujo de personalización. Por ahora solo puedes cotizarlo en el catálogo de prueba.');}
   session.catalogCart=old?cart.map(x=>same(x,current)?{...current,quantity:total}:x):[...cart,{...current,quantity:qty}];
   delete session.catalogReview;
   session.role='customer';session.welcomed=true;
   return actions('¡Va! Agregué '+qty+' × '+current.name+' de '+current.storeName+'.\nSubtotal del producto: '+money(BigInt(current.priceMinor)*BigInt(total))+' MXN.\n\n¿Agregamos algo más o revisamos tu pedido?');
  }
  if(remove){
   const i=Number(remove[1])-1;if(!cart[i])return say('No encontré esa línea de tu carrito.');
   session.catalogCart=cart.filter((_,n)=>n!==i);delete session.catalogReview;return say('Listo, quité ese producto de tu carrito de prueba.');
  }
  if(adjust||singleAdjust){
   if(singleAdjust&&cart.length!==1)return say(cart.length?'¿Qué producto quieres ajustar? Indica su número en el carrito.':'Tu carrito de prueba está vacío.');
   const i=adjust?Number(adjust[1])-1:0,qty=quantity(adjust?.[2]??singleAdjust?.[1]);
   const line=cart[i];if(!line||!Number.isSafeInteger(qty)||qty<1||qty>10)return say('Elige una línea del carrito y una cantidad de 1 a 10.');
   const current=cleanOffer(await port.read(ref(line)));
   if(!current||!equal(current,line)||!available(current,qty)){delete session.catalogReview;return say('No pude validar esa cantidad al precio anterior. Tu carrito no cambió.');}
   if(!await plainAllowed(port,current)){delete session.catalogReview;return say('La personalización de este producto aún no está habilitada para el carrito.');}
   session.catalogCart=cart.map((x,n)=>n===i?{...current,quantity:qty}:x);delete session.catalogReview;
   return actions('Listo, actualicé '+current.name+' a '+qty+' unidades en tu carrito de prueba.');
  }
  if(!cart.length)return say('Tu carrito del catálogo de prueba está vacío.');
  for(const line of cart){
   const current=cleanOffer(await port.read(ref(line)));
   if(!current||!equal(current,line)||!available(current,line.quantity)){delete session.catalogReview;return say('Uno de tus productos cambió de precio o disponibilidad. No puedo confirmar el total; elimina ese producto o vuelve a elegirlo.');}
   if(!await plainAllowed(port,current)){delete session.catalogReview;return say('El carrito contiene un platillo con personalización pendiente. No se puede confirmar.');}
  }
  const q=quoteOrder({lines:cart.map(l=>({unitMinor:BigInt(l.priceMinor),quantity:l.quantity})),fulfillment:'pickup',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  let verified=false;
  if(typeof port.preview==='function'){
   try{validateMappedQuote(await port.preview(linkedPickupCart(cart)),cart,q);verified=true;}
   catch{delete session.catalogReview;return say('No pude conciliar el carrito con el motor de pedidos M1. No confirmaré un total hasta que coincidan el precio, las existencias y las reglas financieras. Tu selección se conservó.');}
  }
  if(verified){
   const prior=cleanCheckoutReview(session.catalogReview,cart);
   if(confirm){
    if(!prior||prior.expires<=now||prior.totalMinor!==String(q.totalMinor)){delete session.catalogReview;return say('Primero revisemos el importe actualizado. Todavía no he creado un pedido ni solicitado un pago.');}
    session.catalogReview={...prior,status:'confirmed'};
    return say('Tu selección de prueba está confirmada por '+money(q.totalMinor)+' MXN. Aún no se crea un pedido ni se solicita un pago. Stripe TEST no está habilitado desde el chat.');
   }
   session.catalogReview=prior&&prior.expires>now&&prior.totalMinor===String(q.totalMinor)?prior:{id:randomUUID(),fingerprint:catalogFingerprint(cart),expires:now+300000,totalMinor:String(q.totalMinor),status:'reviewed'};
  }
  return say('Tu carrito de prueba · '+cart[0].storeName+'\n'+cart.map((l,i)=>(i+1)+'. '+l.quantity+' × '+l.name+' ('+l.label+') · '+money(BigInt(l.priceMinor)*BigInt(l.quantity))).join('\n')+'\nProductos: '+money(q.itemsMinor)+'\nServicio: '+money(q.serviceFeeMinor)+'\nTotal para recoger: '+money(q.totalMinor)+' MXN\n'+(verified?'Cotización M6/M1 conciliada en pruebas; ':'Importe estimado; ')+'no hay reserva, pedido ni pago.'+(verified?' Si estás de acuerdo, puedes decir «sí, confirmo».':''));
 }catch{delete session.catalogReview;return say('No pude verificar tu carrito en el catálogo de prueba. Conservé tu selección; inténtalo de nuevo más tarde.');}
}
