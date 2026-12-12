// Chat personalization: bounded explicit selections using the existing M6 preview.
import {normalizeCustomerText} from './customer-intents.mjs';
import {cleanCatalogChoices,cleanCustomBasket,cleanOffer} from './catalog-cart.mjs';
const money=v=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(v)/100);
export async function chatCustomSelection(raw,s,port){
 if(s.role!=='customer'||s.journey||!port?.modifierPreview)return null;
 const t=normalizeCustomerText(raw),basket=cleanCustomBasket(s.catalogCustomBasket??[])??[];
 if(basket.length&&/^(?:carrito|mi carrito|ver carrito|ver mi carrito|cuanto llevo|catalog:cart)$/.test(t))return {text:'Tu selección personalizada · '+basket[0].storeName+'\n'+basket.map((l,i)=>(i+1)+'. '+l.quantity+' × '+l.name+' · '+l.labels.join(' · ')).join('\n')+'\nEl importe completo se verifica antes de confirmar. Puedes decir «quitar selección 1» o «revisar pedido».'};
 const remove=/^quitar seleccion ([1-8])$/.exec(t);
 if(remove){if(!basket[Number(remove[1])-1])return {text:'No encontré esa selección.'};basket.splice(Number(remove[1])-1,1);if(basket.length)s.catalogCustomBasket=basket;else delete s.catalogCustomBasket;delete s.catalogReview;return {text:'Listo, quité esa selección. No se realizó ningún cargo.'};}
 const view=/^(?:personalizar|ver opciones de) (?:la )?(?:opcion )?([1-8])$/.exec(t);
 const save=/^(?:guardar|personalizar) (?:la )?(?:opcion )?([1-8]) (?:cantidad )?([1-9]|10) con (.{1,200})$/.exec(t);
 if(!view&&!save)return null;
 const c=cleanCatalogChoices(s.catalogChoices),o=c?.offers[Number((view||save)[1])-1];
 if(!o||c.expires<=Date.now())return {text:'Esa opción ya no está vigente. Busca el platillo otra vez.'};
 try{
  const ref={storeId:o.storeId,branchId:o.branchId,variantId:o.variantId},fresh=cleanOffer(await port.read(ref));
  if(!fresh||JSON.stringify(fresh)!==JSON.stringify(o))return {text:'El platillo cambió. Actualiza la búsqueda antes de personalizarlo.'};
  const m=await port.modifierPreview.describe(ref);
  if(m.previewOnly!==true||m.version!==o.version||m.baseUnitMinor!==o.priceMinor||!Array.isArray(m.groups)||!(/^[a-f0-9]{64}$/.test(m.schemaDigest)))throw Error('invalid schema');
  if(!m.groups.length)return {text:'Este platillo no tiene opciones de personalización registradas. Puedes agregarlo normalmente.'};
  if(view)return {text:o.name+' · '+money(o.priceMinor)+' por unidad\n'+m.groups.map(g=>g.title+' ('+g.min+'–'+g.max+'): '+g.options.map(x=>x.title+(x.extraMinor==='0'?'':' +'+money(x.extraMinor))).join(', ')).join('\n')+'\nPara guardar, dime «guardar opción '+view[1]+' cantidad 2 con [opciones separadas por coma]». Solo usaré opciones del restaurante.'};
  if(s.catalogCart?.length)return {text:'Tu carrito normal sigue guardado. La selección personalizada no se mezcla con él.'};
  if(basket.some(l=>l.storeId!==o.storeId||l.branchId!==o.branchId))return {text:'Tu selección pertenece a otro restaurante. No la cambiaré sin tu autorización.'};
  const quantity=Number(save[2]);if(o.tracked&&o.stock<quantity)return {text:'No hay suficientes unidades disponibles.'};
  const labels=save[3].split(',').map(x=>x.trim()),selections=[];
  for(const label of labels){const matches=m.groups.flatMap(g=>g.options.filter(x=>normalizeCustomerText(x.title)===label).map(x=>({g,x})));if(matches.length!==1)return {text:'No pude identificar una opción de forma inequívoca. Consulta las opciones del platillo; tu selección sigue igual.'};const {g,x}=matches[0];let group=selections.find(v=>v.groupId===g.id);if(!group){group={groupId:g.id,optionIds:[]};selections.push(group);}if(group.optionIds.includes(x.id))return {text:'Elegiste una opción repetida. Revisa las opciones.'};group.optionIds.push(x.id);}
  if(m.groups.some(g=>{const n=selections.find(x=>x.groupId===g.id)?.optionIds.length??0;return n<g.min||n>g.max;}))return {text:'Falta elegir una opción obligatoria o hay demasiadas opciones en un grupo. No guardé cambios.'};
  const preliminary=cleanCustomBasket([{...o,quantity,schemaDigest:m.schemaDigest,selections,labels:[]}]);if(!preliminary)throw Error('invalid selection');
  const l=preliminary[0],q=await port.modifierPreview.preview({ref,expectedVersion:o.version,expectedBaseUnitMinor:o.priceMinor,schemaDigest:l.schemaDigest,quantity,selections:l.selections});
  if(q.previewOnly!==true||q.cartChanged!==false||q.commercialReady!==false||q.stockReserved!==false||q.paymentConfirmed!==false||q.schemaDigest!==l.schemaDigest||q.quantity!==quantity)throw Error('invalid quote');
  const next=cleanCustomBasket([...basket.filter(x=>x.variantId!==o.variantId),{...l,labels:q.labels}]);if(!next)throw Error('invalid basket');
  s.catalogCustomBasket=next;delete s.catalogReview;
  return {text:'Guardé '+quantity+' × '+o.name+' · '+q.labels.join(' · ')+'.\nCotización de este platillo para recoger: '+money(q.illustrativeTotalMinor)+'. El total de la selección se revisa antes de confirmar. ¿Agregamos algo más o revisamos el pedido?',reply_markup:{inline_keyboard:[[{text:'Ver carrito',callback_data:'catalog:cart'},{text:'Revisar pedido',callback_data:'catalog:review'}]]}};
 }catch{return {text:'No pude verificar la personalización. Tu selección sigue intacta. Vuelve a consultar las opciones.'};}
}
