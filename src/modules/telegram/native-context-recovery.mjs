// P5.3: explicit read-only recovery, scoped to the current service. No inferred action.
import {normalizeCustomerText} from './customer-intents.mjs';
import {cleanNativeDiscoveryContext} from './native-discovery-context.mjs';
export function nativeRecoveryIntent(raw){
 if(typeof raw!=='string'||raw.length>120||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const t=normalizeCustomerText(raw);
 if(/^(?:en que nos quedamos|en que me quede|que estabamos buscando|que estaba buscando|recuerdame mi busqueda|retomar mi busqueda|retomemos la busqueda)$/.test(t))return 'resume';
 if(/^(?:no entendi|no te entendi|no entiendo|me perdi|me puedes explicar|explicame de nuevo|como sigo|que hago ahora)$/.test(t))return 'clarify';
 return null;
}
const money=n=>'$'+BigInt(n)/100n+'.'+String(BigInt(n)%100n).padStart(2,'0');
export function nativeRecoveryReply(kind,context,scope,{enabled=true,deliveryAvailable=true,now=Date.now()}={}){
 if(!['resume','clarify'].includes(kind))return null;
 if(scope==='delivery'&&!deliveryAvailable)return {text:'El domicilio todavía no está habilitado en este piloto. Puedes buscar restaurantes para recoger. Tu carrito no cambió.'};
 const prior=enabled?cleanNativeDiscoveryContext(context,scope,now):null;
 const opening=kind==='clarify'?'Claro, te explico. ':'';
 if(!prior)return {text:opening+'No tengo una búsqueda vigente para este servicio. Dime qué se te antoja y, si quieres, para cuántas personas y cuánto deseas gastar. Tu carrito no cambió.'};
 const summary=(prior.query?'Estábamos buscando '+prior.query:'Estábamos buscando opciones de comida')+' para '+prior.quantity+' unidad(es)'+(prior.budgetMinor===null?'.':' con un presupuesto de '+money(prior.budgetMinor)+' MXN.');
 const next=prior.query?'Di «Vuelve a buscar» para consultar las opciones y precios actuales.':'Dime qué platillo se te antoja para continuar con esos datos.';
 return {text:opening+summary+'\n'+next+'\nTu carrito no cambió.'};
}
