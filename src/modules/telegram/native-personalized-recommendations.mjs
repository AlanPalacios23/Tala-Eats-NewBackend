// P3.4: explicit personalized request with scoped constraints; never infer sensitive tastes.
import {normalizeCustomerText} from './customer-intents.mjs';
import {nativeDiscoveryQuery} from './native-discovery-intent.mjs';
import {cleanNativeDiscoveryContext} from './native-discovery-context.mjs';
const counts={un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
const pattern=/^(?:recomiendame segun mis gustos|busca segun mis preferencias|muestrame mi comida favorita)(?: pero (?:busca|prefiero|quiero ver) (.+?))?(?: para (un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|[1-9][0-9]{0,2}) (?:personas|comensales))?(?: (?:con|hasta) \$?([1-9][0-9]{0,3})(?: pesos| mxn)?| con (ese|el mismo) presupuesto)?$/;
export function personalizedTasteIntent(raw){
 if(typeof raw!=='string'||raw.length>180||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const m=normalizeCustomerText(raw).match(pattern);
 if(!m||!m.slice(1).some(Boolean))return null;
 const query=m[1]?nativeDiscoveryQuery(m[1]):null;if(m[1]&&!query)return null;
 return {kind:'search',...(query?{query}:{}),...(m[2]?{quantity:counts[m[2]]??Number(m[2])}:{}),...(m[3]?{budgetMinor:Number(m[3])*100}:{}),...(m[4]?{reuseBudget:true}:{})};
}
export function personalizedTasteSearch(intent,plan,context,scope,enabled=true,now=Date.now()){
 const prior=enabled?cleanNativeDiscoveryContext(context,scope,now):null;
 // Explicit new food takes precedence. A saved preference never overrides it.
 const query=nativeDiscoveryQuery(intent.query??plan.query);
 if(!query)return plan.reply?plan:{reply:{text:'Dime qué platillo quieres consultar.'}};
 if(intent.reuseBudget&&prior?.budgetMinor==null)return {reply:{text:'No tengo un presupuesto vigente en este servicio. Dime cuánto quieres gastar y para cuántas personas.'}};
 const quantity=intent.quantity??(intent.reuseBudget?prior?.quantity:1)??1;
 const budgetMinor=intent.budgetMinor??(intent.reuseBudget?prior.budgetMinor:null);
 const max=scope==='pickup'||scope==='delivery'?10:200;
 if(quantity<1||quantity>max)return {reply:{text:'Para este servicio puedo consultar hasta '+max+' unidades. ¿Qué cantidad quieres revisar?'}};
 if(budgetMinor!==null&&(!Number.isSafeInteger(budgetMinor)||budgetMinor<100||budgetMinor>999900||budgetMinor%100!==0))return {reply:{text:'Dime un presupuesto en pesos enteros entre $1 y $9,999 para esta búsqueda.'}};
 // Compose only allowlisted category and integer constraints. No model or raw user text.
 return {raw:'ando con antojo de '+query+' para '+quantity+' personas'+(budgetMinor!==null?' con '+budgetMinor/100+' pesos':''),query,prefix:intent.query?'Tomé en cuenta tu solicitud actual de '+query+':':'Según tu preferencia guardada por '+query+':'};
}
