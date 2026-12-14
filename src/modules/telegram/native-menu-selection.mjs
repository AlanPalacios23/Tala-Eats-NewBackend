// Trusted table menu choices; cart writes use only the existing M11 group port.
import {createHash,randomBytes} from 'node:crypto';
import {cleanOffer} from './catalog-cart.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const money=v=>{const n=BigInt(v);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
function cleanPendingCustom(v){
 if(!v||!Number.isSafeInteger(v.index)||v.index<1||v.index>6||!Number.isSafeInteger(v.quantity)||v.quantity<1||v.quantity>10||!/^[a-f0-9]{64}$/.test(v.schemaDigest??'')||!/^[1-9][0-9]{0,8}$/.test(v.totalMinor??'')||!Array.isArray(v.selections)||v.selections.length>8)return null;
 const id=/^[a-z][a-z0-9_]{0,23}$/;
 if(v.selections.some(g=>!g||!id.test(g.groupId??'')||!Array.isArray(g.optionIds)||g.optionIds.length>8||g.optionIds.some(o=>!id.test(o))||new Set(g.optionIds).size!==g.optionIds.length)||new Set(v.selections.map(g=>g.groupId)).size!==v.selections.length)return null;
 return {index:v.index,quantity:v.quantity,schemaDigest:v.schemaDigest,totalMinor:v.totalMinor,selections:v.selections.map(g=>({groupId:g.groupId,optionIds:[...g.optionIds]}))};
}
export function cleanNativeMenuSelection(v){
 if(!v||!uuid.test(v.visitId??'')||!(/^[a-f0-9]{8}$/.test(v.code??''))||!Number.isSafeInteger(v.expires)||!Number.isSafeInteger(v.ownVersion)||v.ownVersion<0||!Array.isArray(v.offers)||v.offers.length<1||v.offers.length>6)return null;
 const offers=v.offers.map(cleanOffer);
 if(offers.some(x=>!x)||offers.some((x,i)=>offers.findIndex(y=>y.variantId===x.variantId)!==i))return null;
 return {visitId:v.visitId,code:v.code,expires:v.expires,ownVersion:v.ownVersion,offers,...(/^[a-f0-9]{64}$/.test(v.modifierDigest??'')?{modifierDigest:v.modifierDigest}:{}),...(cleanPendingCustom(v.pendingCustom)?{pendingCustom:cleanPendingCustom(v.pendingCustom)}:{})};
}
// A callback is trusted only from the authenticated bot's private message,
// within the original offer window; its data cannot provide actor or price.
export function cleanNativeCartEdit(v){
 if(!v||!uuid.test(v.visitId??'')||!/^[a-f0-9]{8}$/.test(v.code??'')||!Number.isSafeInteger(v.expires)||!Number.isSafeInteger(v.ownVersion)||v.ownVersion<0||!Array.isArray(v.lines)||v.lines.length>50)return null;
 const lines=v.lines.map(l=>l&&uuid.test(l.variantId??'')&&Number.isSafeInteger(l.quantity)&&l.quantity>=1&&l.quantity<=100&&Number.isSafeInteger(l.expectedVariantVersion)&&l.expectedVariantVersion>=1?{variantId:l.variantId,quantity:l.quantity,expectedVariantVersion:l.expectedVariantVersion}:null);
 if(lines.some(x=>!x)||new Set(lines.map(x=>x.variantId)).size!==lines.length)return null;
 const customIds=v.customIds??[];if(!Array.isArray(customIds)||customIds.length+lines.length>50||customIds.some(x=>typeof x!=='string'||!/^[a-f0-9]{64}$/.test(x))||new Set(customIds).size!==customIds.length)return null;
 return {visitId:v.visitId,code:v.code,expires:v.expires,ownVersion:v.ownVersion,lines,customIds};
}
export function nativeSelectionCallback(update,botId,allowed,now=Date.now()){
 const q=update?.callback_query,m=q?.message,f=q?.from;
 const match=typeof q?.data==='string'?q.data.match(/^native:(choose|set|edit|remove|change|review):([1-9]|[1-4]\d|50):([a-f0-9]{8})(?::([1-9]|[1-9]\d|100))?$/):null;
 if(!match||(['set','change'].includes(match[1]))!==Boolean(match[4])||(['choose','set'].includes(match[1])&&Number(match[2])>6)||!Number.isSafeInteger(update.update_id)||update.update_id<0||typeof q.id!=='string'||!q.id.length||q.id.length>128||!Number.isSafeInteger(f?.id)||f.is_bot!==false||!allowed.has(String(f.id))||m?.chat?.type!=='private'||m.chat.id!==f.id||m.from?.id!==botId||m.from.is_bot!==true||!Number.isSafeInteger(m.date)||m.date*1000>now+60000||now-m.date*1000>=300000||m.forward_origin||m.is_automatic_forward)return null;
 if(match[1]==='review'){
  const text=['Revisar mi selección','Revisar la mesa','Ver revisión de mesa','Recuperar mi carrito'][Number(match[2])-1];
  return text?{update_id:update.update_id,message:{message_id:m.message_id,date:m.date,from:f,chat:m.chat,text},callbackId:q.id}:null;
 }
 return {update_id:update.update_id,message:{message_id:m.message_id,date:m.date,from:f,chat:m.chat,text:({choose:'Elegir',set:'Elegir',edit:'Editar',remove:'Quitar',change:'Editar'})[match[1]]+' '+match[2]+' '+match[3]+(match[4]?' cantidad '+match[4]:'')},callbackId:q.id};
}
export function selectionIntent(raw){
 if(typeof raw!=='string')return null;
 const t=raw.trim().toLowerCase();
 const save=t.match(/^guardar personalizacion ([1-6]) ([a-f0-9]{8})$/);if(save)return {kind:'saveCustom',index:Number(save[1]),code:save[2],quantity:1};
 const discard=t.match(/^quitar personalizacion ([1-9]|[1-4]\d|50) ([a-f0-9]{8})$/);if(discard)return {kind:'removeCustom',index:Number(discard[1]),code:discard[2]};
 const m=t.match(/^elegir ([1-6]) ([a-f0-9]{8})(?: cantidad ([1-9]|[1-9]\d|100))?$/);
 if(m)return {kind:m[3]?'set':'choose',index:Number(m[1]),code:m[2],quantity:Number(m[3]??1)};
 const customize=t.match(/^personalizar ([1-6]) ([a-f0-9]{8}) cantidad ([1-9]|10) opciones ([0-8](?:,[1-8])?(?:,[1-8])?(?:,[1-8])?(?:,[1-8])?(?:,[1-8])?(?:,[1-8])?(?:,[1-8])?(?:;[0-8](?:,[1-8]){0,7}){0,7})$/);
 if(customize)return {kind:'customize',index:Number(customize[1]),code:customize[2],quantity:Number(customize[3]),options:customize[4].split(';').map(g=>g.split(',').map(Number))};
 const edit=t.match(/^(editar|quitar) ([1-9]|[1-4]\d|50) ([a-f0-9]{8})(?: cantidad ([1-9]|[1-9]\d|100))?$/);
 if(edit&&!(edit[1]==='quitar'&&edit[4]))return {kind:edit[1]==='quitar'?'remove':edit[4]?'change':'edit',index:Number(edit[2]),code:edit[3],quantity:Number(edit[4]??1)};
 if(/^(?:ver (?:mi )?carrito|mi carrito|carrito)$/.test(t))return {kind:'cart'};
 return null;
}
const stable=(a,b)=>b&&['storeId','branchId','variantId','name','label','version','priceMinor'].every(k=>a[k]===b[k]);
const operationId=(visitId,code,updateId)=>{
 const s=createHash('sha256').update(JSON.stringify(['telegram-group-set:v1',visitId,code,updateId])).digest('hex');
 return s.slice(0,8)+'-'+s.slice(8,12)+'-4'+s.slice(13,16)+'-8'+s.slice(17,20)+'-'+s.slice(20,32);
};
function cartText(cart,labels){
 const own=cart?.ownQuote,group=cart?.quote;
 const details=labels.length?labels.join('\n'):'Aún no tienes productos. Explora el menú para elegir algo.';
 const ownTotal=own?.totalMinor!=null?'Tu total estimado: '+money(own.totalMinor)+' MXN':labels.length?'Tu total estimado: no disponible':'Tu total estimado: $0.00 MXN';
 const groupTotal=group?.totalMinor!=null?'Total estimado de la mesa: '+money(group.totalMinor)+' MXN':'Total estimado de la mesa: no disponible';
 return ['Mi carrito',details,ownTotal+'\n'+groupTotal,...(!cart||labels.length&&!own?['No hay total confirmado. Puedes quitar productos o volver a consultar el menú.']:[]),'No se reservó inventario ni se realizó ningún cobro.'].join('\n\n');
}
async function showOwnCart(session,port,now){
 delete session.nativeMenuSelection;delete session.nativeCartEdit;
 const own=typeof port.readOwnDraft==='function'?await port.readOwnDraft():await port.cartPreview();
 const code=randomBytes(4).toString('hex');
 const edit=cleanNativeCartEdit({visitId:port.visit.sessionId,code,expires:now+300000,ownVersion:own.ownVersion,lines:own.ownLines,customIds:(own.customLines??[]).map(x=>x.configurationId)});
 if(!edit)throw Error('DINE_IN_MENU_CART_INVALID');
 session.nativeCartEdit=edit;
 let quote=null;try{quote=await port.cartPreview();}catch{/* unavailable quote; removal remains possible */}
 if(quote&&quote.ownVersion!==edit.ownVersion)throw Error('DINE_IN_MENU_CART_CHANGED');
 const keyboard=[];
 const labels=[];
 for(let i=0;i<edit.lines.length;i++){
  const l=edit.lines[i];
  const q=quote?.ownQuote?.lines?.find(x=>x.variantId===l.variantId);
  let name=q?.name;
  if(!name){try{name=cleanOffer(await port.read({...port.visit,variantId:l.variantId}))?.name;}catch{/* unavailable catalog */}}
  name??='Producto '+(i+1)+' (requiere revisión)';
  const subtotal=q&&q.quantity===l.quantity&&typeof q.unitMinor==='string'&&/^[0-9]+$/.test(q.unitMinor)?' · '+money(BigInt(q.unitMinor)*BigInt(l.quantity))+' MXN':'';
  labels.push((i+1)+'. '+l.quantity+' × '+name+subtotal);
  keyboard.push([{text:'Editar '+(i+1),callback_data:'native:edit:'+(i+1)+':'+code},...(edit.lines.length>45?[]:[{text:'Quitar '+(i+1),callback_data:'native:remove:'+(i+1)+':'+code}])]);
 }
 const custom=(own.customLines??[]).map((l,i)=>(i+1)+'. '+l.quantity+' × '+l.name+' ('+l.labels.join(', ')+')');
 if(custom.length){let estimate=null;try{if(typeof port.previewConfigured==='function')estimate=await port.previewConfigured();}catch{/* stored selections remain visible */}
 if(estimate&&estimate.ownVersion!==edit.ownVersion)throw Error('DINE_IN_MENU_CART_CHANGED');
 const totals=estimate?'\nTu total estimado: '+money(estimate.ownQuote?.totalMinor??0)+' MXN\nTotal estimado de la mesa: '+money(estimate.groupTotalMinor)+' MXN.':'\nNo hay cotización vigente.';
 await port.assertVisit();return {text:'Personalizaciones guardadas:\n'+custom.join('\n')+'\nProductos sin personalización:\n'+(labels.join('\n')||'Ninguno')+totals+'\nRevisa la selección completa antes de confirmar.',reply_markup:{keyboard:[...edit.lines.map((_,i)=>[{text:'Editar '+(i+1)+' '+code},...(edit.lines.length>45?[]:[{text:'Quitar '+(i+1)+' '+code}])]),...custom.map((_,i)=>[{text:'Quitar personalizacion '+(i+1)+' '+code}]),...(typeof port.previewReview==='function'?[[{text:'Revisar mi selección'},{text:'Revisar la mesa'}],[{text:'Ver revisión de mesa'}]]:[]),...(typeof port.restore==='function'?[[{text:'Recuperar mi carrito'}]]:[]),[{text:'Ver menú'}]],resize_keyboard:true,one_time_keyboard:true}};}
 if(typeof port.previewReview==='function'&&edit.lines.length){
  keyboard.unshift([{text:'Revisar mi selección',callback_data:'native:review:1:'+code},{text:'Revisar la mesa',callback_data:'native:review:2:'+code}],
   [{text:'Ver revisión de mesa',callback_data:'native:review:3:'+code}]);
 }
 if(typeof port.restore==='function')keyboard.push([{text:'Recuperar mi carrito',callback_data:'native:review:4:'+code}]);
 await port.assertVisit();
 return {text:cartText(quote,labels),reply_markup:keyboard.length?{inline_keyboard:keyboard}:{keyboard:[[{text:'Ver menú'}],[{text:'Bebidas'},{text:'Postres'}]],resize_keyboard:true,one_time_keyboard:true}};
}
export async function nativeSelectionReply(raw,session,port,updateId,now=Date.now()){
 const intent=selectionIntent(raw);
 if(!intent)return null;
 if(typeof port.cartPreview!=='function'||typeof port.cartReplace!=='function')return {text:'La selección de productos aún no está habilitada en este entorno.'};
 if(intent.kind==='cart')return showOwnCart(session,port,now);
 if(intent.kind==='removeCustom'){
  const edit=cleanNativeCartEdit(session.nativeCartEdit);
  if(!edit||edit.visitId!==port.visit.sessionId||edit.code!==intent.code||edit.expires<=now||!edit.customIds[intent.index-1]||typeof port.removeCustomization!=='function')return {text:'Abre Mi carrito nuevamente.'};
  await port.assertVisit();await port.removeCustomization({operationId:operationId(edit.visitId,edit.code,updateId),expectedVersion:edit.ownVersion,configurationId:edit.customIds[intent.index-1]});
  return showOwnCart(session,port,now);
 }
 if(['edit','remove','change'].includes(intent.kind)){
  const edit=cleanNativeCartEdit(session.nativeCartEdit);
  if(!edit||edit.visitId!==port.visit.sessionId||edit.code!==intent.code||edit.expires<=now||!edit.lines[intent.index-1])return {text:'Esta edición caducó. Abre Mi carrito nuevamente.'};
  const selected=edit.lines[intent.index-1];
  const own=await port.readOwnDraft();
  if(own.ownVersion!==edit.ownVersion)return {text:'Tu carrito cambió. Abre Mi carrito nuevamente.'};
  if(intent.kind==='edit')return {text:'¿Qué cantidad quieres conservar? También puedes quitar el producto.',reply_markup:{inline_keyboard:[...[1,2,3,6,10,20].map(n=>[{text:String(n)+' unidad(es)',callback_data:'native:change:'+intent.index+':'+intent.code+':'+n}]),[{text:'Quitar producto',callback_data:'native:remove:'+intent.index+':'+intent.code}]]}};
  if(!Number.isSafeInteger(updateId)||updateId<0)throw Error('DINE_IN_MENU_UPDATE_INVALID');
  const lines=own.ownLines.filter(l=>l.variantId!==selected.variantId);
  if(intent.kind==='change'){
   if(intent.quantity>=selected.quantity){
    const fresh=cleanOffer(await port.read({...port.visit,variantId:selected.variantId}));
    if(!fresh||fresh.version!==selected.expectedVariantVersion||fresh.tracked&&fresh.stock<intent.quantity)return {text:'Cambió la disponibilidad o el precio. Quita el producto o vuelve a elegirlo desde el menú.'};
    const modifiers=await port.describeModifiers(fresh);
    if(modifiers.version!==fresh.version||modifiers.baseUnitMinor!==fresh.priceMinor||!Array.isArray(modifiers.groups)||modifiers.groups.length)return {text:'Cambió la configuración del producto. No modifiqué la cantidad.'};
   }
   lines.push({...selected,quantity:intent.quantity});
  }
  await port.assertVisit();
  await port.cartReplace({operationId:operationId(edit.visitId,edit.code,updateId),expectedVersion:edit.ownVersion,lines});
  delete session.nativeMenuSelection;delete session.nativeCartEdit;
  const result=await showOwnCart(session,port,now);
  return {...result,text:(intent.kind==='remove'?'Quité el producto.':'Actualicé la cantidad.')+'\n'+result.text};
 }
 const current=cleanNativeMenuSelection(session.nativeMenuSelection);
 if(!current||current.visitId!==port.visit.sessionId||current.code!==intent.code||current.expires<=now||!current.offers[intent.index-1])return {text:'Esta ficha ya no está vigente. Vuelve a consultar el menú.'};
 const selected=current.offers[intent.index-1];
 if(intent.kind==='saveCustom'){
  const pending=current.pendingCustom;
  if(!pending||pending.index!==intent.index||typeof port.saveCustomization!=='function')return {text:'La cotización ya no está vigente. Vuelve a personalizar el producto.'};
  await port.assertVisit();
  await port.saveCustomization({operationId:operationId(current.visitId,current.code,updateId),expectedVersion:current.ownVersion,line:{variantId:selected.variantId,quantity:pending.quantity,expectedVariantVersion:selected.version,schemaDigest:pending.schemaDigest,selections:pending.selections,expectedTotalMinor:pending.totalMinor}});
  delete session.nativeMenuSelection;delete session.nativeCartEdit;
  return {text:'Guardé tu personalización en el carrito de la mesa. Todavía no reservé inventario ni autoricé el pago. Consulta Mi carrito para revisar y confirmar.'};
 }
 const fresh=cleanOffer(await port.read(selected));
 if(!stable(selected,fresh)||fresh.tracked&&fresh.stock<intent.quantity)return {text:'Cambió el precio o disponibilidad. Consulta nuevamente el menú.'};
 const modifiers=await port.describeModifiers(selected);
 if(modifiers.version!==selected.version||modifiers.baseUnitMinor!==selected.priceMinor||!Array.isArray(modifiers.groups))throw Error('DINE_IN_MENU_MODIFIERS_CHANGED');
 if(modifiers.groups.length){
  if(intent.kind==='customize'){
   if(typeof port.previewModifiers!=='function'||!current.modifierDigest||current.modifierDigest!==modifiers.schemaDigest||intent.options.length!==modifiers.groups.length)return {text:'Las opciones cambiaron. Vuelve a elegir el producto para personalizarlo.'};
   const selections=[];
   for(let i=0;i<modifiers.groups.length;i++){
    const group=modifiers.groups[i],numbers=intent.options[i];
    const indexes=numbers.length===1&&numbers[0]===0?[]:numbers;
    if(indexes.some(n=>n<1||n>group.options.length)||new Set(indexes).size!==indexes.length||indexes.length<group.min||indexes.length>group.max)return {text:'La selección no cumple las opciones de '+group.title+'. Revisa las cantidades permitidas.'};
    selections.push({groupId:group.id,optionIds:indexes.map(n=>group.options[n-1].id)});
   }
   const preview=await port.previewModifiers({ref:selected,expectedVersion:selected.version,expectedBaseUnitMinor:selected.priceMinor,schemaDigest:current.modifierDigest,quantity:intent.quantity,selections});
   await port.assertVisit();
   if(!preview?.previewOnly||preview.schemaDigest!==modifiers.schemaDigest||preview.version!==selected.version||preview.baseUnitMinor!==selected.priceMinor||preview.quantity!==intent.quantity||!Array.isArray(preview.labels))throw Error('DINE_IN_MENU_MODIFIERS_CHANGED');
   if(typeof port.saveCustomization==='function'){
    const pending=cleanPendingCustom({index:intent.index,quantity:intent.quantity,schemaDigest:preview.schemaDigest,totalMinor:preview.illustrativeTotalMinor,selections});
    if(!pending)throw Error('DINE_IN_MENU_MODIFIERS_CHANGED');
    session.nativeMenuSelection={...current,pendingCustom:pending};
    return {text:'Vista previa de '+intent.quantity+' × '+selected.name+'\n'+(preview.labels.join('\n')||'Sin extras')+'\nTotal estimado con servicio: '+money(preview.illustrativeTotalMinor)+' MXN.\nPara guardar sin pagar, elige Guardar personalización.',reply_markup:{keyboard:[[{text:'Guardar personalizacion '+intent.index+' '+intent.code}],[{text:'Ver menú'}]],resize_keyboard:true,one_time_keyboard:true}};
   }
   return {text:'Vista previa de '+intent.quantity+' × '+selected.name+'\n'+(preview.labels.join('\n')||'Sin extras')+'\nTotal estimado con servicio: '+money(preview.illustrativeTotalMinor)+' MXN.\nAún no guardé esta personalización en el carrito ni autoricé el pago.'};
  }
  session.nativeMenuSelection={...current,modifierDigest:modifiers.schemaDigest};
  return {text:'Este producto tiene opciones de personalización:\n'+modifiers.groups.map((g,i)=>(i+1)+'. '+g.title+' (elige '+g.min+'–'+g.max+'):\n'+g.options.map((o,j)=>(j+1)+') '+o.title+' (+'+money(o.extraMinor)+')').join('\n')).join('\n')+'\nPara cotizar, indica los números de cada grupo separados por punto y coma (0 si es opcional). Ejemplo de formato: Personalizar '+intent.index+' '+intent.code+' cantidad 1 opciones '+modifiers.groups.map(g=>g.min===0?'0':Array.from({length:g.min},(_,i)=>i+1).join(',')).join(';')+'\nSolo vista previa. No agregué el producto.'};
 }
 if(intent.kind==='customize')return {text:'El producto ya no tiene esas opciones. Consulta el menú nuevamente.'};
 if(intent.kind==='choose')return {text:'Elegiste '+selected.name+' — '+selected.label+'. ¿Cuántas unidades quieres? Se fijará la cantidad de este producto, no se sumará a la anterior.',reply_markup:{inline_keyboard:[1,2,3,6,10].map(n=>[{text:String(n)+' unidad(es)',callback_data:'native:set:'+intent.index+':'+intent.code+':'+n}])}};
 if(!Number.isSafeInteger(updateId)||updateId<0)throw Error('DINE_IN_MENU_UPDATE_INVALID');
 const own=typeof port.readOwnDraft==='function'?await port.readOwnDraft():await port.cartPreview();
 if(own.ownVersion!==current.ownVersion)return {text:'Tu selección cambió desde que viste esta ficha. Vuelve a consultar el menú antes de modificarla.'};
 const lines=own.ownLines.filter(l=>l.variantId!==selected.variantId);
 lines.push({variantId:selected.variantId,quantity:intent.quantity,expectedVariantVersion:selected.version});
 await port.assertVisit();
 await port.cartReplace({operationId:operationId(current.visitId,current.code,updateId),expectedVersion:current.ownVersion,lines});
 delete session.nativeMenuSelection;delete session.nativeCartEdit;
 let summary;try{summary=cartText(await port.cartPreview());}catch{summary='La cantidad quedó guardada; todavía no puedo confirmar un total actualizado. Consulta Mi carrito.';}
 return {text:'Guardé tu cantidad en el carrito de la mesa.\n'+summary,reply_markup:{keyboard:[[{text:'Ver menú'}],[{text:'Mi carrito'}]],resize_keyboard:true,one_time_keyboard:true}};
}
