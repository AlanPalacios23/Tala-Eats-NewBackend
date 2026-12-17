// P2.2: explicit opt-in gastronomic category, no inferred or sensitive preferences.
import {personalizedTasteIntent} from './native-personalized-recommendations.mjs';
import {normalizeCustomerText} from './customer-intents.mjs';
import {nativeDiscoveryQuery} from './native-discovery-intent.mjs';
export const NATIVE_TASTE_TTL=7*24*60*60*1000;
export function cleanNativeTastePreference(value,now=Date.now()){
 if(!value||typeof value!=='object'||Array.isArray(value)||!Number.isSafeInteger(value.expires)||value.expires<=now||value.expires>now+NATIVE_TASTE_TTL)return null;
 const query=nativeDiscoveryQuery(value.query);
 return query&&query===value.query?{query,expires:value.expires}:null;
}
export function nativeTasteIntent(raw){
 if(typeof raw!=='string'||raw.length>180||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const personalized=personalizedTasteIntent(raw);if(personalized)return personalized;
 const t=normalizeCustomerText(raw);
 const save=t.match(/^(?:recuerda que me gusta(?:n)?|guarda como mi comida favorita|guarda mi preferencia por) (?:los |las |el |la )?(.+)$/);
 if(save){const query=nativeDiscoveryQuery(save[1]);return query?{kind:'save',query}:null;}
 if(/^(?:mis gustos guardados|ver mis preferencias guardadas|que comida recuerdas de mi)$/.test(t))return {kind:'view'};
 if(/^(?:olvida mis preferencias|borra mis gustos guardados|olvida mi comida favorita|borra mis preferencias guardadas)$/.test(t))return {kind:'forget'};
 if(/^(?:recomiendame segun mis gustos|busca segun mis preferencias|muestrame mi comida favorita)$/.test(t))return {kind:'search'};
 return null;
}
// Pure plan: caller applies only after native identity/visit checks.
export function nativeTastePlan(intent,prior,now=Date.now()){
 const current=cleanNativeTastePreference(prior,now);
 if(intent.kind==='save')return {update:{query:intent.query,expires:now+NATIVE_TASTE_TTL},reply:{text:'Guardé tu preferencia por '+intent.query+' durante siete días en este piloto. Puedes decir «Mis gustos guardados», «Recomiéndame según mis gustos» o «Borra mis gustos guardados». No agregué nada al carrito.'}};
 if(intent.kind==='view')return {reply:{text:current?'Tu preferencia guardada es '+current.query+'. Puedes cambiarla o borrarla cuando quieras.':'No tienes una preferencia gastronómica guardada.'}};
 if(intent.kind==='forget')return {update:null,reply:{text:'Borré tu preferencia gastronómica guardada y el contexto de búsqueda de este servicio. Tu carrito y pedidos no cambiaron.'}};
 if(intent.kind==='search')return current?{query:current.query}:{reply:{text:'Todavía no tienes una preferencia guardada. Si quieres, dime «Recuerda que me gustan los tacos» o busca cualquier platillo.'}};
 return null;
}
