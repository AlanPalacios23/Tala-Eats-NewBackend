// Channel presentation only; M6 remains the authority for search/availability.
import {rememberSearchPreference} from './recommendations.mjs';
import {naturalFoodIntent} from '../whatsapp/intelligence.ts';
import {rememberCatalogOffers,catalogChoiceKey} from './catalog-cart.mjs';
import {serviceTopic} from '../whatsapp/service-guidance.ts';
const clean=s=>typeof s==='string'?s.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,80):'';
const money=minor=>{const n=BigInt(minor);return '$'+(n/100n)+'.'+String(n%100n).padStart(2,'0');};
export async function catalogReply(raw,session,port){
 if(!port||session.journey||['merchant','driver'].includes(session.role)||typeof raw!=='string'||raw.length>240)return null;
 if(serviceTopic({text:raw,providerId:'',sender:'',timestamp:''},session.role??null))return null;
 const t=raw.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
 if(/\b(?:no quiero|ya no|cambia|agrega|quita|confirm|pagar|compra|cancel|tarjeta|domicilio|direccion|alergia)\b/.test(t))return null;
 const discover=/^(?:restaurantes|menu|catalogo|ver restaurantes|que hay de comer|que tienen)[?!. ]*$/.test(t);
 const explicit=t.match(/^(?:busca|buscar|muestrame|ver)\s+([\p{L}\p{N} ,'-]{2,80})$/u)?.[1];
 const intent=discover?{kind:'discover'}:explicit?{kind:'search',query:explicit}:naturalFoodIntent(raw);
 if(!intent||!['discover','search'].includes(intent.kind))return null;
 try{
  if(intent.kind==='discover'){
   delete session.catalogChoices;
   const rows=await port.discover();
   if(!Array.isArray(rows))throw Error('INVALID_CATALOG');
   const lines=rows.slice(0,8).map(x=>[clean(x.name),clean(x.branchName)].filter(Boolean).join(' · ')).filter(Boolean);
   return {text:lines.length?'Restaurantes del catálogo de prueba de Tala:\n'+lines.join('\n')+'\n¿Qué se te antoja?':'Por ahora no hay restaurantes disponibles para recoger en el catálogo de prueba.'};
  }
  if(!/^[\p{L}\p{N} ,'-]{2,80}$/u.test(intent.query))return null;
  delete session.catalogChoices;
  rememberSearchPreference(session,intent.query);
  const rows=await port.search(intent.query);
  if(!Array.isArray(rows))throw Error('INVALID_CATALOG');
  const offers=rememberCatalogOffers(session,rows);
  const lines=offers.map((x,i)=>(i+1)+'. '+x.name+' · '+money(x.priceMinor)+' MXN · '+x.storeName+' ('+x.label+')');
  return {text:lines.length?'Encontré estas opciones en el catálogo de prueba:\n'+lines.join('\n')+'\nPrecios sujetos a revalidación. ¿Cuál prefieres? Puedes decir «quiero dos del primero». Aún no se crea ningún pedido.':'No encontré ese platillo en el catálogo de prueba. ¿Se te antoja otra cosa?',...(offers.length?{reply_markup:{inline_keyboard:offers.map((o,i)=>[{text:'Agregar '+(i+1)+' · '+o.name.slice(0,28)+' · '+money(o.priceMinor),callback_data:'catalog:pick:'+(i+1)+':'+catalogChoiceKey(session.catalogChoices)}])}}:{})};
 }catch{return {text:'El catálogo de prueba no está disponible en este momento. No puedo confirmar precios ni disponibilidad; podemos intentarlo después.'};}
}
