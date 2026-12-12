// Read-only native Telegram media. Bytes never enter durable state or purchase authority.
import {cleanCatalogChoices,catalogChoiceKey} from './catalog-cart.mjs';
export function decodeCatalogPhoto(value){
 if(typeof value!=='string'||value.length>175000)return null;
 const m=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(value);if(!m)return null;
 const bytes=Buffer.from(m[2],'base64');if(bytes.length<12||bytes.length>128*1024||bytes.toString('base64')!==m[2])return null;
 const valid=m[1]==='png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):m[1]==='jpeg'?bytes[0]===255&&bytes[1]===216&&bytes.at(-2)===255&&bytes.at(-1)===217:bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
 return valid?{bytes,mime:'image/'+m[1],ext:m[1]}:null;
}
export async function catalogMedia(reply,session,port){
 const choices=cleanCatalogChoices(session.catalogChoices),rows=reply?.reply_markup?.inline_keyboard;
 if(!choices||choices.expires<=Date.now()||typeof port?.present!=='function'||!Array.isArray(rows))return reply;
 const key=catalogChoiceKey(choices),selected=[];
 for(const row of rows){const m=/^catalog:pick:([1-8]):([a-f0-9]{12})(?::(?:[1-9]|10))?$/.exec(row?.[0]?.callback_data??'');if(m&&m[2]===key&&!selected.includes(Number(m[1])))selected.push(Number(m[1]));}
 const photos=(await Promise.all(selected.slice(0,6).map(async i=>{const o=choices.offers[i-1];if(!o)return null;try{const p=await port.present(o);if(!decodeCatalogPhoto(p?.photo))return null;const v=BigInt(o.priceMinor);return {photo:p.photo,caption:i+'. '+o.name+' · '+o.storeName+'\n$'+v/100n+'.'+String(v%100n).padStart(2,'0')+' MXN por unidad',action:rows.find(row=>row?.[0]?.callback_data?.startsWith('catalog:pick:'+i+':'+key))?.[0]?.callback_data,label:o.name};}catch{return null;}}))).filter(Boolean);
 return photos.length?{...reply,photos}:reply;
}
const escapeHTML=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
// Rich media is a separately opted-in transport, not a prerequisite to read or select.
export function richCatalogForm(chatId,reply){
 const items=(Array.isArray(reply.photos)?reply.photos.slice(0,6):[]).map(p=>({...p,file:decodeCatalogPhoto(p?.photo)})).filter(p=>p.file);
 if(!items.length)return null;
 const form=new FormData();form.set('chat_id',String(chatId));
 const media=items.map((p,i)=>{const id='p'+i;form.set(id,new Blob([p.file.bytes],{type:p.file.mime}),id+'.'+p.file.ext);return {id,media:{type:'photo',media:'attach://'+id}};});
 const action=/^(?:restaurant:menu:[a-f0-9]{24}|catalog:pick:[1-8]:[a-f0-9]{12}(?::(?:[1-9]|10))?)$/;
 let html='<h3>'+escapeHTML(reply.richCatalogTitle||'Opciones del catálogo')+'</h3>';
 for(let i=0;i<items.length;i+=2){const pair=items.slice(i,i+2);const images=pair.map((_,j)=>'<img src="tg://photo?id=p'+(i+j)+'"/>').join('');html+=pair.length===2?'<tg-collage>'+images+'</tg-collage>':images;html+='<p>'+pair.map(p=>action.test(p.action??'')?'<tg-button type="callback_data" style="link" data="'+escapeHTML(p.action)+'">'+escapeHTML(p.label||p.caption)+'</tg-button>'+ (reply.richCatalogTitle?' · Patrocinado':''):escapeHTML(p.caption)).join(' · ')+'</p>';}
 html+='<p>'+escapeHTML(reply.text).replace(/\n/g,'</p><p>')+'</p>';
 form.set('rich_message',JSON.stringify({html,media}));if(reply.reply_markup)form.set('reply_markup',JSON.stringify(reply.reply_markup));return form;
}
export async function sendCatalogReply(api,chatId,reply,{rich=false}={}){
 const {photos,richCatalogTitle,...message}=reply;
 if(rich){const form=richCatalogForm(chatId,reply);if(form){try{await api('sendRichMessage',form);return;}catch(e){if(!['TELEGRAM_HTTP_400','TELEGRAM_HTTP_404'].includes(e?.message))throw e;}}}
 // Text is the canonical accessible fallback, with all native selection actions.
 await api('sendMessage',{chat_id:chatId,...message});
 const items=(Array.isArray(photos)?photos.slice(0,6):[]).map(p=>({file:decodeCatalogPhoto(p?.photo),caption:typeof p?.caption==='string'?p.caption.slice(0,1024):''})).filter(p=>p.file);
 if(!items.length)return;
 const form=new FormData();form.set('chat_id',String(chatId));
 if(items.length===1){const {file,caption}=items[0];form.set('photo',new Blob([file.bytes],{type:file.mime}),'catalog.'+file.ext);form.set('caption',caption);await api('sendPhoto',form);return;}
 const payload=items.map(({file,caption},i)=>{const name='photo'+i;form.set(name,new Blob([file.bytes],{type:file.mime}),name+'.'+file.ext);return {type:'photo',media:'attach://'+name,caption};});
 form.set('media',JSON.stringify(payload));await api('sendMediaGroup',form);
}
