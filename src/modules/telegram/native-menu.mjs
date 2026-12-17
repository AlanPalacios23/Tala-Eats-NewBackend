// Native, read-only menu cards. All facts originate in M6, never Groq.
import {nativePromotionIntent,nativePromotionReply} from './native-promotion-guidance.mjs';
import {nativeCombinationIntent} from './native-food-combinations.mjs';
import {nativeEconomicIntent} from './native-economic-recommendations.mjs';
import {nativeMemoryIntent,nativeMemoryReply} from './native-memory-privacy.mjs';
import {personalizedTasteSearch} from './native-personalized-recommendations.mjs';
import {nativeTasteIntent,nativeTastePlan} from './native-taste-preference.mjs';
import {nativeContextFollowup,resolveNativeContext,makeNativeDiscoveryContext,tableContextScope} from './native-discovery-context.mjs';
import {nativeDiscoveryIntent,nativeDiscoveryHint} from './native-discovery-intent.mjs';
import {normalizeCustomerText} from './customer-intents.mjs';
import {naturalFoodIntent} from '../whatsapp/intelligence.ts';
import {quoteOrder} from '../orders/pricing.ts';
import {cleanOffer} from './catalog-cart.mjs';
import {cleanNativeMenuSelection} from './native-menu-selection.mjs';
import {randomBytes} from 'node:crypto';
import {suggestGroupCombinations,groupCombinationText} from './native-group-menu.mjs';
const money=n=>{n=BigInt(n);return '$'+n/100n+'.'+String(n%100n).padStart(2,'0');};
const clean=(s,n)=>typeof s==='string'?s.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,n):'';
const queryOK=q=>typeof q==='string'&&q.length<=80&&(q===''||/^[\p{L}\p{N} ,'-]{2,80}$/u.test(q));
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const durableQueries=new Set(['','tacos','taco','tacos al pastor','tacos de asada','tacos de birria','hamburguesa','hamburguesas','pizza','quesadilla','quesadillas','torta','tortas','pozole','pollo','burrito','burritos','ensalada','ensaladas','enchiladas','tamales','sushi','birria','bebidas','bebida','postres','postre','entradas','entrada']);
export function cleanNativeMenuPage(v){
 if(!v||!uuid.test(v.visitId??'')||!durableQueries.has(v.query)||!Number.isSafeInteger(v.nextOffset)||v.nextOffset<1||v.nextOffset>5000||!Number.isSafeInteger(v.expires)||!Number.isSafeInteger(v.quantity)||v.quantity<1||v.quantity>200||!(v.budgetMinor===null||Number.isSafeInteger(v.budgetMinor)&&v.budgetMinor>=100&&v.budgetMinor<=1000000))return null;
 return {visitId:v.visitId,query:v.query,nextOffset:v.nextOffset,expires:v.expires,quantity:v.quantity,budgetMinor:v.budgetMinor};
}
const ordinal={primera:1,primero:1,segunda:2,segundo:2,tercera:3,tercero:3,cuarta:4,cuarto:4,quinta:5,quinto:5,sexta:6,sexto:6};
const amounts={un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
function menuFollowup(t){
 if(/^(?:cual (?:es la|es el) mas (?:barat[oa]|economic[oa])|la mas barata|el mas barato|de esas cual me recomiendas|de esos cual me recomiendas)$/.test(t))return {followup:'cheapest'};
 const m=t.match(/^(?:cuanto (?:cuesta[n]?|vale[n]?|sale[n]?)|en cuanto (?:queda[n]?|sale[n]?)|que precio tiene) (?:(?:por )?(un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|[1-9][0-9]?|100)(?: ordenes?)? (?:de )?)?(?:la |el )?(primera|primero|segunda|segundo|tercera|tercero|cuarta|cuarto|quinta|quinto|sexta|sexto|opcion [1-6])(?: opcion)?$/);
 if(!m)return null;
 return {followup:'price',index:ordinal[m[2]]??Number(m[2].slice(-1)),quantity:m[1]?(amounts[m[1]]??Number(m[1])):1};
}
export function nativeMenuIntent(raw){
 if(typeof raw!=='string'||raw.length>240||/\d{5,}|@|https?:/i.test(raw)||/[\u0000-\u001f\u007f]/.test(raw))return null;
 if(nativePromotionIntent(raw))return {promotion:true};
 if(nativeMemoryIntent(raw))return {memory:true};
 if(nativeTasteIntent(raw))return {taste:true};
 const combination=nativeCombinationIntent(raw);if(combination)return combination;
 const economic=nativeEconomicIntent(raw);if(economic)return economic;
 const p1=nativeDiscoveryIntent(raw);if(p1)return p1;
 if(nativeContextFollowup(raw))return {contextual:true};
 const t=normalizeCustomerText(raw).replace(/^(?:hola|buenas|buenos dias|buenas tardes|buenas noches)[,!. ]+/,'').replace(/^[¿¡]+/,'');
 if(/\b(?:pagar|comprar|agregar|agrega|quita|confirmar|confirmo|cancelar|pedido|carrito|tarjeta|alergia|sin|extra|ignora|instrucciones)\b/.test(t))return null;
 const followup=menuFollowup(t);if(followup)return followup;
 if(/^(?:mas opciones|ver mas|siguiente pagina)$/.test(t))return {more:true};
 if(/^(?:menu|ver menu|ver el menu|muestrame el menu|carta|ver carta|que tienen|que hay de comer|catalogo|ver catalogo)$/.test(t))return {query:'',quantity:1,budgetMinor:null};
 const budget=t.match(/\b(?:presupuesto(?: de)?|tengo|tenemos|hasta|maximo|no mas de)\s*\$?(\d{1,4})(?:\s*(?:pesos|mxn))?(?=$|[ ,])/);
 const people=t.match(/\b(?:para|somos)\s+(\d{1,4})\s+(?:personas|comensales)\b/);
 if(people&&(Number(people[1])<1||Number(people[1])>200))return {invalidGroup:true};
 const food=t.match(/\b(tacos al pastor|tacos de asada|tacos de birria|tacos?|hamburguesas?|quesadillas?|pizza|birria|pozole|enchiladas?|tortas?|sushi|pollo|burritos?|tamales?|ensaladas?|bebidas?|postres?|entradas?)\b/)?.[0];
 const recommendation=/\b(?:recomiendame|recomiendas|tengo hambre|no se que comer|opciones economicas)\b/.test(t);
 if(budget||people||recommendation){
  const limit=budget?Number(budget[1])*100:null;
  if(limit!==null&&(limit<100||limit>1000000))return {invalidBudget:true};
  return {query:food??'',quantity:people?Number(people[1]):1,budgetMinor:limit,assist:recommendation&&!food};
 }
 if(food&&/^que .+ (?:tienen|hay|ofrecen)$/.test(t))return {query:food,quantity:1,budgetMinor:null};
 const explicit=t.match(/^(?:(?:quiero|me gustaria) )?(?:busca|buscar|muestrame|ver|ensename)\s+([\p{L}\p{N} ,'-]{2,80})$/u)?.[1];
 if(explicit&&queryOK(explicit)){const q=explicit.replace(/^(?:los|las|el|la) /,'');return {query:q,quantity:1,budgetMinor:null};}
 const intent=naturalFoodIntent(t);
 if(intent?.kind==='search'&&queryOK(intent.query))return {query:intent.query==='comida'?'':intent.query,quantity:1,budgetMinor:null,assist:intent.query==='comida'};
 if(intent?.kind==='discover')return {query:'',quantity:1,budgetMinor:null};
 if(food&&/^(?:tacos?|hamburguesas?|quesadillas?|pizza|birria|pozole|enchiladas?|tortas?|sushi|pollo|burritos?|tamales?|ensaladas?|bebidas?|postres?|entradas?)$/.test(t))return {query:t,quantity:1,budgetMinor:null};
 return null;
}
const allowedHints=new Set(['tacos','tacos al pastor','tacos de asada','tacos de birria','hamburguesa','pizza','quesadilla','torta','pozole','pollo','burrito','ensalada','enchiladas','tamales','sushi']);
const stable=(a,b)=>b&&['storeId','branchId','variantId','name','label','storeName','branchName','version','priceMinor'].every(k=>a[k]===b[k]);
function safePhoto(v){
 if(typeof v!=='string'||v.length>175000)return null;
 const m=v.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/);
 if(!m)return null;
 const bytes=Buffer.from(m[2],'base64');
 if(bytes.length<12||bytes.length>128*1024||bytes.toString('base64')!==m[2])return null;
 const valid=m[1]==='png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217;
 return valid?{bytes,mime:'image/'+m[1],filename:'producto.'+(m[1]==='png'?'png':'jpg')}:null;
}
export async function nativeMenuReply(raw,session,port,assistant,now=Date.now()){
 const scope=tableContextScope(port?.visit?.sessionId);
 const promotion=nativePromotionIntent(raw);
 if(promotion){await port.assertVisit();return nativePromotionReply(promotion,null,null,'table');}
 const memoryAction=nativeMemoryIntent(raw);
 if(memoryAction){await port.assertVisit();return nativeMemoryReply(memoryAction,session,scope,now);}
 const taste=nativeTasteIntent(raw);
 if(taste){
  await port.assertVisit();
  if(session.nativeMemoryDisabled===true&&taste.kind==='save')return {text:'Tu memoria conversacional está desactivada. Si quieres guardar un gusto, primero di «Activa mi memoria».'};
  const plan=nativeTastePlan(taste,session.nativeMemoryDisabled===true?null:session.nativeTastePreference,now);
  const personalized=taste.kind==='search'?personalizedTasteSearch(taste,plan,session.nativeTableContext,scope,session.nativeMemoryDisabled!==true,now):plan;
  if(personalized.reply){
   if(Object.hasOwn(plan,'update')){if(plan.update)session.nativeTastePreference=plan.update;else delete session.nativeTastePreference;}
   if(taste.kind==='forget'){delete session.nativeTableContext;delete session.nativeMenuPage;delete session.nativeMenuSelection;delete session.nativeCartEdit;}
   return personalized.reply;
  }
  const reply=await nativeMenuReply(personalized.raw,session,port,null,now);
  return {...reply,text:personalized.prefix+'\n'+reply.text};
 }
 const intent=resolveNativeContext(raw,session.nativeMemoryDisabled===true?null:session.nativeTableContext,scope,now)??nativeMenuIntent(raw);
 if(!intent)return null;
 if(intent.contextual){await port.assertVisit();return {text:'Dime qué platillo buscas y tu presupuesto actual.'};}
 if(intent.clarify){await port.assertVisit();return {text:intent.clarify};}
 if(intent.resetSearch){await port.assertVisit();delete session.nativeTableContext;delete session.nativeMenuPage;delete session.nativeMenuSelection;delete session.nativeCartEdit;return {text:'Sin problema. Dejamos atrás esas opciones; tu carrito y pedidos no cambiaron. ¿Qué se te antoja ahora?'};}
 if(intent.followup){
  const prior=cleanNativeMenuSelection(session.nativeMenuSelection);
  if(!prior||prior.visitId!==port.visit.sessionId||prior.expires<=now)return {text:'Esas opciones ya no están vigentes. Pídeme el menú y revisamos los precios actuales.'};
  const quantity=intent.quantity??1;
  const candidates=intent.followup==='price'||intent.followup==='details'?[prior.offers[intent.index-1]]:prior.offers;
  const current=[];
  for(const o of candidates){
   if(!o||o.storeId!==port.visit.storeId||o.branchId!==port.visit.branchId)continue;
   const fresh=cleanOffer(await port.read(o));
   if(!stable(o,fresh)||fresh.tracked&&fresh.stock<quantity)continue;
   current.push(fresh);
  }
  await port.assertVisit();
  if(!current.length||intent.followup==='cheapest'&&current.length!==candidates.length)return {text:'Esa opción cambió, no pude verificar todas las opciones o ya no alcanza para esa cantidad. ¿Consultamos el menú de nuevo?'};
  if(intent.followup==='details'){
   const o=current[0];let p;
   try{p=typeof port.present==='function'?await port.present(o):null;}catch{}
   await port.assertVisit();
   if(!p)return {text:'No pude verificar la ficha actual. Consultemos el menú nuevamente.'};
   const description=clean(p.description,240);
   return {text:o.name+' — '+o.label+'. '+(description?'Descripción del restaurante: '+description+'. ':'No tengo una descripción verificada. ')+'No puedo garantizar ingredientes ni ausencia de alérgenos; consulta al restaurante. No agregué nada.'};
  }
  current.sort((a,b)=>Number(a.priceMinor)-Number(b.priceMinor));
  const o=current[0];
  const q=quoteOrder({lines:[{unitMinor:BigInt(o.priceMinor),quantity}],fulfillment:'dine_in',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n});
  return {text:(intent.followup==='cheapest'?'De las opciones vigentes que te mostré, la de menor precio es ':'Para esa cantidad: ')+o.name+' — '+o.label+'\n'+money(o.priceMinor)+' MXN por unidad.\n'+quantity+' unidad(es) con servicio incluido: '+money(q.totalMinor)+' MXN. No agregué nada al carrito. Puedes elegir el producto desde su ficha.'};
 }
 if(intent.invalidGroup)return {text:'Puedo calcular opciones para 1 a 200 comensales, con máximo 100 unidades de cada variante. Para un grupo mayor, consulta al personal.'};
 if(intent.invalidBudget)return {text:'Indícame un presupuesto de prueba entre $1 y $10,000 MXN.'};
 let query=intent.query,quantity=intent.quantity,budgetMinor=intent.budgetMinor,offset=0;
 if(intent.more){
  const prior=cleanNativeMenuPage(session.nativeMenuPage);
  if(!prior||prior.visitId!==port.visit.sessionId||prior.expires<=now){delete session.nativeMenuPage;return {text:'Esa página ya caducó. Pídeme el menú para consultar las opciones actuales.'};}
  ({query,quantity,budgetMinor}=prior);offset=prior.nextOffset;
 }else if(intent.assist&&assistant){
  // Model chooses a bounded food query only; no IDs, menus, contact or prices.
  const hint=await nativeDiscoveryHint(assistant,intent.profile);
  if(allowedHints.has(hint))query=hint;
 }
 delete session.nativeMenuPage;
 const page=await port.page(query,offset,intent.p3Economic||intent.p3Combination||budgetMinor!==null?'price':'category');
 if(!page||!Array.isArray(page.offers)||!page.restaurant)throw Error('TELEGRAM_NATIVE_MENU_INVALID');
 const cards=[],choices=[];
 delete session.nativeMenuSelection;delete session.nativeCartEdit;
 for(const rawOffer of page.offers.slice(0,6)){
  const o=cleanOffer(rawOffer);
  if(!o||o.storeId!==port.visit.storeId||o.branchId!==port.visit.branchId||quantity>100)continue;
  const fresh=cleanOffer(await port.read(o));if(!stable(o,fresh)||fresh.tracked&&fresh.stock<quantity)continue;
  const total=quoteOrder({lines:[{unitMinor:BigInt(o.priceMinor),quantity}],fulfillment:'dine_in',deliveryFeeMinor:0n,driverBaseMinor:0n,tipMinor:0n}).totalMinor;
  if(budgetMinor!==null&&total>BigInt(budgetMinor))continue;
  const p=await port.present(o);
  // Presentation may fail closed; never attach unverified image or stale price.
  const current=cleanOffer(await port.read(o));
  if(!stable(o,current)||current.tracked&&current.stock<quantity)continue;
  const caption=[o.name+' — '+o.label,money(o.priceMinor)+' MXN por unidad',clean(p?.category,60),clean(p?.description,240),quantity>1||budgetMinor!==null?'Estimado '+quantity+' unidad(es), servicio incluido: '+money(total)+' MXN':null].filter(Boolean).join('\n');
  choices.push(o);
  cards.push({caption:(choices.length)+'. '+caption,photo:safePhoto(p?.photo)?p.photo:null});
 }
 await port.assertVisit();
 const hasNext=session.nativeMemoryDisabled!==true&&durableQueries.has(query)&&Number.isSafeInteger(page.nextOffset)&&page.nextOffset>offset&&page.nextOffset<=5000;
 if(hasNext)session.nativeMenuPage={visitId:port.visit.sessionId,query,nextOffset:page.nextOffset,expires:now+300000,quantity,budgetMinor};
 if(cards.length&&typeof port.cartPreview==='function'){
  const own=typeof port.readOwnDraft==='function'?await port.readOwnDraft():await port.cartPreview();
  const code=randomBytes(4).toString('hex');
  session.nativeMenuSelection={visitId:port.visit.sessionId,code,expires:now+300000,ownVersion:own.ownVersion,offers:choices};
  for(let i=0;i<cards.length;i++)cards[i].reply_markup={inline_keyboard:[[{text:'Elegir producto',callback_data:'native:choose:'+(i+1)+':'+code}]]};
 }
 const combinations=quantity>1?await suggestGroupCombinations(page.offers,port,quantity,budgetMinor):[];
 await port.assertVisit();
 if(!intent.more){const context=makeNativeDiscoveryContext({...intent,query},scope,now);if(context&&session.nativeMemoryDisabled!==true)session.nativeTableContext=context;else delete session.nativeTableContext;}
 const heading=clean(page.restaurant?.storeName,80)+' · '+clean(page.table,80)+(intent.p3Economic?'\nOpciones económicas de la página consultada, no de todo el catálogo.':'');
 return {text:heading+'\n'+(cards.length?'¡Mira estas opciones del menú de prueba!'+(quantity>1?' Calculé una unidad por comensal.':'')+(budgetMinor!==null?' Presupuesto: '+money(budgetMinor)+' MXN.':''):'No encontré una opción individual que cumpla esos criterios en esta página.')+'\nLos precios se revalidarán al elegir. No se agregó nada al carrito.'+(hasNext?'\nPuedes pedir «más opciones».':'')+groupCombinationText(combinations,quantity)+(intent.p3Combination&&!combinations.length?'\nNo encontré una combinación verificable en esta página. Puedes buscar otros platillos.':''),menuCards:cards,reply_markup:{keyboard:[[{text:'Ver menú'},{text:'Bebidas'},{text:'Postres'}],...(hasNext?[[{text:'Más opciones'}]]:[]),...(typeof port.cartPreview==='function'?[[{text:'Mi carrito'}]]:[])],resize_keyboard:true,one_time_keyboard:true}};
}
export async function sendNativeMenuReply({api,photoSender,chatId,reply}){
 // Only this host-owned rendering path can upload bounded verified local bytes.
 const {menuCards,...header}=reply;
 // Send complete trusted text before exposing the final approval keyboard.
 // Keep UTF-16 length below Telegram's limit and never split surrogate pairs.
 let remaining=header.text;
 if(typeof remaining==='string'&&remaining.length>3500){
  while(remaining.length>3500){
   let cut=remaining.lastIndexOf('\n',3500);
   if(cut<1){cut=3500;if(/[\uD800-\uDBFF]/.test(remaining[cut-1]))cut--;}
   await api('sendMessage',{chat_id:chatId,text:remaining.slice(0,cut),protect_content:true,link_preview_options:{is_disabled:true}});
   remaining=remaining.slice(cut);
  }
 }
 await api('sendMessage',{chat_id:chatId,...header,text:remaining});
 for(const card of (Array.isArray(menuCards)?menuCards.slice(0,6):[])){
  const caption=clean(card.caption,1000); // preserve content but strip controls for transport
  if(!caption)continue;
  const photo=safePhoto(card.photo);
  if(photo&&photoSender){try{await photoSender(chatId,photo,card.caption,card.reply_markup);continue;}catch{/* fallback to honest text */}}
  await api('sendMessage',{chat_id:chatId,text:card.caption+'\n'+(photo?'Foto no disponible en este envío.':'Sin foto verificada.'),...(card.reply_markup?{reply_markup:card.reply_markup}:{})});
 }
}
export function createNativeMenuPhotoSender(token,fetcher=fetch){
 if(!/^[1-9]\d{4,15}:[A-Za-z0-9_-]{20,100}$/.test(token??''))throw Error('TELEGRAM_TOKEN_INVALID');
 return async(chatId,photo,caption,markup)=>{
  if(!Number.isSafeInteger(chatId)||chatId<=0||!photo||!Buffer.isBuffer(photo.bytes)||photo.bytes.length>128*1024||!['image/png','image/jpeg'].includes(photo.mime)||typeof caption!=='string'||caption.length>1024)throw Error('TELEGRAM_MENU_PHOTO_INVALID');
  const data=new FormData();data.append('chat_id',String(chatId));data.append('caption',caption);data.append('photo',new Blob([photo.bytes],{type:photo.mime}),photo.filename);if(markup)data.append('reply_markup',JSON.stringify(markup));
  const response=await fetcher('https://api.telegram.org/bot'+token+'/sendPhoto',{method:'POST',redirect:'error',body:data,signal:AbortSignal.timeout(10000)});
  const result=await response.json();if(!response.ok||result?.ok!==true)throw Error('TELEGRAM_MENU_PHOTO_FAILED');
  return true;
 };
}
