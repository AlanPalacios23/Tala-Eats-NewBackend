// P2.1: bounded, expiring discovery preferences. No identity, history or transaction authority.
import {normalizeCustomerText} from './customer-intents.mjs';
import {nativeDiscoveryQuery} from './native-discovery-intent.mjs';
export const NATIVE_CONTEXT_TTL=30*60*1000;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const tableContextScope=id=>uuid.test(id??'')?'table:'+id:null;
const limit=scope=>scope==='pickup'||scope==='delivery'?10:typeof scope==='string'&&scope.startsWith('table:')&&uuid.test(scope.slice(6))?200:0;
export function cleanNativeDiscoveryContext(v,scope,now=Date.now()){
 const max=limit(scope);
 if(!max||!v||typeof v!=='object'||Array.isArray(v)||v.scope!==scope||!Number.isSafeInteger(v.expires)||v.expires<=now||v.expires>now+NATIVE_CONTEXT_TTL||!Number.isSafeInteger(v.quantity)||v.quantity<1||v.quantity>max||!(v.budgetMinor===null||Number.isSafeInteger(v.budgetMinor)&&v.budgetMinor>=100&&v.budgetMinor<=1000000))return null;
 const query=v.query===''?'':nativeDiscoveryQuery(v.query);
 if(query===null||query!==v.query)return null;
 return {scope,query,quantity:v.quantity,budgetMinor:v.budgetMinor,expires:v.expires};
}
export function makeNativeDiscoveryContext(intent,scope,now=Date.now()){
 return cleanNativeDiscoveryContext({scope,query:intent.query===''?'':nativeDiscoveryQuery(intent.query),quantity:intent.quantity,budgetMinor:intent.budgetMinor,expires:now+NATIVE_CONTEXT_TTL},scope,now);
}
const counts={un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
const count='un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|[1-9][0-9]{0,2}';
const quantity=new RegExp('^(?:y para|mejor para|ahora para) ('+count+') (?:personas|comensales)$');
const normalized=raw=>typeof raw==='string'&&raw.length<=180&&!/[\u0000-\u001f\u007f]|@|https?:/i.test(raw)?normalizeCustomerText(raw):null;
// P2.3: only explicit continuation markers inherit prior discovery constraints.
const changeBoth=new RegExp('^(?:y para|mejor para|ahora para) ('+count+') (?:personas|comensales) (?:con|hasta) \\$?([1-9][0-9]{0,3})(?: pesos| mxn)?$');
const changeCategory=new RegExp('^(?:y de|y si buscamos|y si vemos|ahora busquemos|mejor busquemos) (?:unos? |unas? |los |las |el |la )?(.+?)(?: para ('+count+') (?:personas|comensales))?(?: (?:con|hasta) \\$?([1-9][0-9]{0,3})(?: pesos| mxn)?)?$');
function advancedContinuation(t){
 if(/^(?:solo para mi|mejor solo para mi|ahora solo para mi)$/.test(t))return {quantity:1};
 if(/^(?:sin limite de presupuesto|quita el filtro de presupuesto|ya no tengo limite de presupuesto)$/.test(t))return {budgetMinor:null};
 if(/^(?:vuelve a buscar|repite la busqueda|actualiza la busqueda|busca las mismas opciones)$/.test(t))return {refresh:true};
 const both=t.match(changeBoth);
 if(both)return {quantity:counts[both[1]]??Number(both[1]),budgetMinor:Number(both[2])*100};
 const cat=t.match(changeCategory);
 if(cat){
  const query=nativeDiscoveryQuery(cat[1]);
  if(!query)return null;
  return {query,...(cat[2]?{quantity:counts[cat[2]]??Number(cat[2])}:{}),...(cat[3]?{budgetMinor:Number(cat[3])*100}:{})};
 }
 return null;
}

export function nativeContextFollowup(raw){
 const t=normalized(raw);if(t===null)return null;
 if(/^(?:olvida|borra|reinicia) (?:mis preferencias|el contexto|mi contexto|las preferencias de esta busqueda)$/.test(t))return {forget:true};
 const advanced=advancedContinuation(t);if(advanced)return advanced;
 const b=t.match(/^(?:mejor con|ahora tengo|ahora tenemos|cambia el presupuesto a) \$?([1-9][0-9]{0,3})(?: pesos| mxn)?$/);
 if(b)return {budgetMinor:Number(b[1])*100};
 const q=t.match(quantity);if(q)return {quantity:counts[q[1]]??Number(q[1])};
 const m=t.match(/^con (?:ese|el mismo) presupuesto(?: (?:busca|muestrame|quiero ver) (.+))?$/);
 if(m){const query=m[1]?nativeDiscoveryQuery(m[1]):null;if(m[1]&&!query)return null;return {reuseBudget:true,...(query?{query}:{})};}
 return null;
}
export function nativeInitialFoodContextIntent(raw){
 const t=normalized(raw);if(t===null)return null;
 const b=t.match(/^(?:tengo|tenemos|traigo|traemos|mi presupuesto es de|presupuesto de) \$?([1-9][0-9]{0,3})(?: pesos| mxn)?$/);
 return b?{query:'',quantity:1,budgetMinor:Number(b[1])*100,p2:true}:null;
}
export function resolveNativeContext(raw,value,scope,now=Date.now()){
 const prior=cleanNativeDiscoveryContext(value,scope,now),follow=nativeContextFollowup(raw);
 if(follow?.forget)return {resetSearch:true,p2:true};
 if(follow){
  if(!prior)return {clarify:'Ya no tengo vigente el contexto de esa búsqueda. Dime de nuevo qué platillo buscas, para cuántas personas o tu presupuesto.'};
  if(follow.reuseBudget&&prior.budgetMinor===null)return {clarify:'Todavía no tengo un presupuesto para esa búsqueda. ¿Cuánto quieres gastar?'};
  const quantity=follow.quantity??prior.quantity;
  if(quantity>limit(scope))return {clarify:'Esa cantidad supera el límite de consulta de este servicio. ¿Qué cantidad menor quieres revisar?'};
  return {query:follow.query??prior.query,quantity,budgetMinor:Object.hasOwn(follow,'budgetMinor')?follow.budgetMinor:prior.budgetMinor,p2:true};
 }
 // A bare allowlisted food answers an unfinished explicit budget/group search only.
 const t=normalized(raw),query=nativeDiscoveryQuery(t);
 if(prior&&prior.query===''&&query)return {query,quantity:prior.quantity,budgetMinor:prior.budgetMinor,p2:true};
 return null;
}
