/** Private TEST catalog entry. Telegram start payloads are destination pointers,
 * never credentials; every page requires the existing native M4 customer proof.
 */
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const BOT=/^[A-Za-z][A-Za-z0-9_]{4,31}$/;
const UUID_PART=/^[A-Za-z0-9_-]{22}$/;
export const creceCatalogStartIntent=raw=>typeof raw==='string'&&/^\/start(?:@[A-Za-z0-9_]{5,32})?\s+c1_/.test(raw);
export function creceCatalogChatApproved(env){
 return env.NODE_ENV==='test'&&env.CORE_V2_INTEGRATION_RUNTIME==='isolated-lab'&&env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED==='false'&&env.CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED==='false'&&env.CORE_V2_INTEGRATION_PAYOUTS_ENABLED==='false'&&env.TALA_CRECE_PUBLICATION_APPROVAL==='I_APPROVE_ISOLATED_CRECE_PUBLICATION_ONLY'&&env.TALA_TELEGRAM_CRECE_OWNER_APPROVAL==='I_APPROVE_ISOLATED_TELEGRAM_CRECE_OWNER_ONLY';
}
function encode(id){
 if(typeof id!=='string'||!UUID.test(id))throw Error('CRECE_CATALOG_POINTER_INVALID');
 return Buffer.from(id.replaceAll('-',''),'hex').toString('base64url');
}
function decode(part){
 if(!UUID_PART.test(part))throw Error('CRECE_CATALOG_POINTER_INVALID');
 const bytes=Buffer.from(part,'base64url');
 if(bytes.length!==16||bytes.toString('base64url')!==part)throw Error('CRECE_CATALOG_POINTER_INVALID');
 const h=bytes.toString('hex'),id=h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
 if(!UUID.test(id))throw Error('CRECE_CATALOG_POINTER_INVALID');
 return id;
}
export function creceCatalogStartUrl(botUsername,publicationId,afterProductId=null){
 if(typeof botUsername!=='string'||!BOT.test(botUsername))throw Error('CRECE_CATALOG_BOT_INVALID');
 return 'https://t.me/'+botUsername+'?start=c1_'+encode(publicationId)+(afterProductId===null?'':'_'+encode(afterProductId));
}
function parse(raw,botUsername){
 if(typeof raw!=='string'||raw.length>120)return null;
 const match=/^\/start(?:@([A-Za-z0-9_]{5,32}))? (c1_[A-Za-z0-9_-]{22}(?:_[A-Za-z0-9_-]{22})?)$/.exec(raw);
 if(!match||match[1]&&match[1].toLowerCase()!==botUsername.toLowerCase())return null;
 const payload=match[2],publicationId=decode(payload.slice(3,25));
 return {...(payload.length===48?{afterProductId:decode(payload.slice(26))}:{}),publicationId};
}
const safe=(v,max)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').trim().slice(0,max):'';
const money=new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'});
function render(view,botUsername,publicationId){
 if(!view||view.isolatedPublished!==true||view.commercialReady!==false||view.availabilityConfirmed!==false||view.currency!=='MXN'||typeof view.name!=='string'||!Array.isArray(view.products)||view.products.length>10)throw Error('CRECE_CATALOG_INVALID');
 const name=safe(view.name,100),description=safe(view.description,350);
 const lines=[name,description,'Catálogo de prueba · precios informativos.'];
 for(const p of view.products){
  if(!p||typeof p.name!=='string'||!Array.isArray(p.variants)||p.variants.length<1||p.variants.length>20||p.variantsTruncated!==false||p.variants.some(v=>typeof v?.priceMinor!=='string'||!/^\d{1,12}$/.test(v.priceMinor)))throw Error('CRECE_CATALOG_INVALID');
  const prices=p.variants.map(v=>Number(v.priceMinor));
  const min=money.format(Math.min(...prices)/100),max=money.format(Math.max(...prices)/100);
  lines.push('• '+safe(p.name,100)+' — '+(min===max?min:'Desde '+min+' hasta '+max)+(p.variants.length>1?' ('+p.variants.length+' opciones)':''));
 }
 lines.push('Para consultar opciones y hacer un pedido de prueba, entra a Food y busca este restaurante. Este catálogo no reserva stock ni confirma pagos.');
 const next=view.nextCursor;
 return {text:lines.filter(Boolean).join('\n'),...(next===null?{}:{reply_markup:{inline_keyboard:[[{text:'Siguiente página',url:creceCatalogStartUrl(botUsername,publicationId,next)}]]}})};
}
export function createNativeCreceCatalogChat({env,registration,gate,allowed,botUsername}){
 if(!creceCatalogChatApproved(env)||!registration?.withCustomer||typeof gate?.resolvePublishedCatalog!=='function'||!(allowed instanceof Set)||!BOT.test(botUsername??''))throw Error('CRECE_CATALOG_CHAT_DISABLED');
 return Object.freeze({async handle(update){
  const m=update?.message;
  if(!m||m.contact||m.chat?.type!=='private'||m.chat.id!==m.from?.id||m.from.is_bot!==false||!allowed.has(String(m.from.id))||!creceCatalogStartIntent(m.text))return null;
  const unavailable={text:'Este catálogo de prueba no está disponible. Solicita al restaurante un enlace vigente.'};
  try{
   if(!creceCatalogChatApproved(env))return unavailable;
   const input=parse(m.text,botUsername);
   if(!input)return unavailable;
   return await registration.withCustomer(update,async sessionToken=>{
    if(!creceCatalogChatApproved(env))return unavailable;
    const result=await gate.resolvePublishedCatalog({sessionToken,...input});
    if(!creceCatalogChatApproved(env))return unavailable;
    return render(result,botUsername,input.publicationId);
   });
  }catch(e){
   if(['TELEGRAM_NATIVE_CONTACT_REQUIRED','TELEGRAM_NATIVE_ACCOUNT_REQUIRED','TELEGRAM_CURRENT_CONSENT_REQUIRED'].includes(e?.message))return {text:'Primero vincula tu cuenta de prueba de Telegram. Después vuelve a abrir el enlace del restaurante.',reply_markup:{keyboard:[[{text:'Registrar mi cuenta'}]],resize_keyboard:true,one_time_keyboard:true}};
   return unavailable;
  }
 }});
}
