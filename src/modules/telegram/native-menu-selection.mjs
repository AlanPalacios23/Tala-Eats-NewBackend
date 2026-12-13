// Trusted table menu choices; cart writes use only the existing M11 group port.
import {createHash} from 'node:crypto';
import {cleanOffer} from './catalog-cart.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const money=v=>{const n=BigInt(v);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
export function cleanNativeMenuSelection(v){
 if(!v||!uuid.test(v.visitId??'')||!(/^[a-f0-9]{8}$/.test(v.code??''))||!Number.isSafeInteger(v.expires)||!Number.isSafeInteger(v.ownVersion)||v.ownVersion<0||!Array.isArray(v.offers)||v.offers.length<1||v.offers.length>6)return null;
 const offers=v.offers.map(cleanOffer);
 if(offers.some(x=>!x)||offers.some((x,i)=>offers.findIndex(y=>y.variantId===x.variantId)!==i))return null;
 return {visitId:v.visitId,code:v.code,expires:v.expires,ownVersion:v.ownVersion,offers};
}
// A callback is trusted only from the authenticated bot's private message,
// within the original offer window; its data cannot provide actor or price.
export function nativeSelectionCallback(update,botId,allowed,now=Date.now()){
 const q=update?.callback_query,m=q?.message,f=q?.from;
 const match=typeof q?.data==='string'?q.data.match(/^native:(choose|set):([1-6]):([a-f0-9]{8})(?::([1-9]|[1-9]\d|100))?$/):null;
 if(!match||(match[1]==='set')!==Boolean(match[4])||!Number.isSafeInteger(update.update_id)||update.update_id<0||typeof q.id!=='string'||!q.id.length||q.id.length>128||!Number.isSafeInteger(f?.id)||f.is_bot!==false||!allowed.has(String(f.id))||m?.chat?.type!=='private'||m.chat.id!==f.id||m.from?.id!==botId||m.from.is_bot!==true||!Number.isSafeInteger(m.date)||m.date*1000>now+60000||now-m.date*1000>=300000||m.forward_origin||m.is_automatic_forward)return null;
 return {update_id:update.update_id,message:{message_id:m.message_id,date:m.date,from:f,chat:m.chat,text:'Elegir '+match[2]+' '+match[3]+(match[4]?' cantidad '+match[4]:'')},callbackId:q.id};
}
export function selectionIntent(raw){
 if(typeof raw!=='string')return null;
 const t=raw.trim().toLowerCase();
 const m=t.match(/^elegir ([1-6]) ([a-f0-9]{8})(?: cantidad ([1-9]|[1-9]\d|100))?$/);
 if(m)return {kind:m[3]?'set':'choose',index:Number(m[1]),code:m[2],quantity:Number(m[3]??1)};
 if(/^(?:ver (?:mi )?carrito|mi carrito|carrito)$/.test(t))return {kind:'cart'};
 return null;
}
const stable=(a,b)=>b&&['storeId','branchId','variantId','name','label','version','priceMinor'].every(k=>a[k]===b[k]);
const operationId=(visitId,code,updateId)=>{
 const s=createHash('sha256').update(JSON.stringify(['telegram-group-set:v1',visitId,code,updateId])).digest('hex');
 return s.slice(0,8)+'-'+s.slice(8,12)+'-4'+s.slice(13,16)+'-8'+s.slice(17,20)+'-'+s.slice(20,32);
};
function cartText(cart){
 const own=cart.ownQuote,group=cart.quote;
 return 'Tu selección de prueba:\n'+(own?.lines?.length?own.lines.map(l=>l.quantity+' × '+l.name+' · '+money(BigInt(l.unitMinor)*BigInt(l.quantity))).join('\n'):'Aún no tienes productos.')+'\nTu total estimado: '+money(own?.totalMinor??0)+' MXN\nTotal de la mesa: '+money(group?.totalMinor??0)+' MXN\nNo se reservó inventario ni se realizó ningún cobro.';
}
export async function nativeSelectionReply(raw,session,port,updateId,now=Date.now()){
 const intent=selectionIntent(raw);
 if(!intent)return null;
 if(typeof port.cartPreview!=='function'||typeof port.cartReplace!=='function')return {text:'La selección de productos aún no está habilitada en este entorno.'};
 if(intent.kind==='cart')return {text:cartText(await port.cartPreview())};
 const current=cleanNativeMenuSelection(session.nativeMenuSelection);
 if(!current||current.visitId!==port.visit.sessionId||current.code!==intent.code||current.expires<=now||!current.offers[intent.index-1])return {text:'Esta ficha ya no está vigente. Vuelve a consultar el menú.'};
 const selected=current.offers[intent.index-1];
 const fresh=cleanOffer(await port.read(selected));
 if(!stable(selected,fresh)||fresh.tracked&&fresh.stock<intent.quantity)return {text:'Cambió el precio o disponibilidad. Consulta nuevamente el menú.'};
 const modifiers=await port.describeModifiers(selected);
 if(modifiers.version!==selected.version||modifiers.baseUnitMinor!==selected.priceMinor||!Array.isArray(modifiers.groups))throw Error('DINE_IN_MENU_MODIFIERS_CHANGED');
 if(modifiers.groups.length){
  return {text:'Este producto tiene opciones de personalización:\n'+modifiers.groups.map(g=>g.title+': '+g.options.map(o=>o.title+' (+'+money(o.extraMinor)+')').join(', ')).join('\n').slice(0,2800)+'\nLa personalización todavía no puede guardarse en el carrito de mesa. No agregué el producto.'};
 }
 if(intent.kind==='choose')return {text:'Elegiste '+selected.name+' — '+selected.label+'. ¿Cuántas unidades quieres? Se fijará la cantidad de este producto, no se sumará a la anterior.',reply_markup:{inline_keyboard:[1,2,3,6,10].map(n=>[{text:String(n)+' unidad(es)',callback_data:'native:set:'+intent.index+':'+intent.code+':'+n}])}};
 if(!Number.isSafeInteger(updateId)||updateId<0)throw Error('DINE_IN_MENU_UPDATE_INVALID');
 const own=await port.cartPreview();
 if(own.ownVersion!==current.ownVersion)return {text:'Tu selección cambió desde que viste esta ficha. Vuelve a consultar el menú antes de modificarla.'};
 const lines=own.ownLines.filter(l=>l.variantId!==selected.variantId);
 lines.push({variantId:selected.variantId,quantity:intent.quantity,expectedVariantVersion:selected.version});
 await port.assertVisit();
 await port.cartReplace({operationId:operationId(current.visitId,current.code,updateId),expectedVersion:current.ownVersion,lines});
 delete session.nativeMenuSelection;
 return {text:'Guardé tu cantidad en el carrito de la mesa.\n'+cartText(await port.cartPreview()),reply_markup:{keyboard:[[{text:'Ver menú'}],[{text:'Mi carrito'}]],resize_keyboard:true,one_time_keyboard:true}};
}
