/** Bounded semantic memory. Never expose database references, phone, notes or identity to the model. */
import {validEvents,type SemanticEvent} from './semantic-memory.ts';
export type ModelContext={topic:'home'|'catalog',space:'customer'|'merchant'|'driver'|null,choices:readonly string[],cart:readonly {name:string,quantity:number}[],recent?:readonly SemanticEvent[]};
const safeName=(s:unknown):s is string=>typeof s==='string'&&s.length<=70&&/^[\p{L}\p{M}][\p{L}\p{M} '-]* DEMO$/u.test(s);
export function modelContext(topic:unknown,space:unknown,draft:unknown,recent?:unknown):ModelContext{
 const d=draft&&typeof draft==='object'?draft as Record<string,unknown>:{};
 const choices=d.choices_active===true&&Array.isArray(d.choices)?d.choices.slice(0,4).map(x=>x?.name):[];
 // Preserve ordinal positions: if any name is not from a synthetic fixture, withhold the entire list.
 const cart=d.cart_active===true&&Array.isArray(d.lines)?d.lines.slice(0,8).map(x=>({name:x?.name,quantity:x?.quantity})):[];
 return {topic:topic==='catalog'?'catalog':'home',space:space==='customer'||space==='merchant'||space==='driver'?space:null,choices:choices.every(safeName)?choices:[],cart:cart.every(x=>safeName(x.name)&&Number.isInteger(x.quantity)&&x.quantity>=1&&x.quantity<=10)?cart:[],...(recent===undefined?{}:{recent:validEvents(recent)})};
}
export const socialReplies={
 thanks:'¡Con gusto! ¿Te ayudo con algo más?',
 clarify_food:'¿Qué se te antoja? Dime un platillo y buscamos opciones.',
 clarify_choice:'¿Cuál de las opciones prefieres? Así puedo ayudarte a armar tu carrito.',
 clarify_role:'¿Quieres pedir comida, afiliar tu negocio o trabajar como repartidor?',
 goodbye:'¡Hasta pronto! Aquí estaré cuando se te antoje algo.'
} as const;
export type SocialKind=keyof typeof socialReplies;
export type ModelSuggestion={kind:'command',command:string}|{kind:'social',style:SocialKind};
export function validateContextSuggestion(raw:unknown,context:ModelContext):ModelSuggestion|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const v=raw as Record<string,unknown>,keys=Object.keys(v).sort().join(',');
 if(v.kind==='proposal'&&keys==='index,kind,quantity'&&context.space==='customer'&&Number.isInteger(v.index)&&Number.isInteger(v.quantity)){
  const i=Number(v.index),q=Number(v.quantity);
  if(i<1||i>context.choices.length||i>4||q<1||q>10)return null;
  return {kind:'command',command:'quiero '+q+' del '+['primero','segundo','tercero','cuarto'][i-1]};
 }
 if(v.kind==='social'&&keys==='kind,style'&&typeof v.style==='string'&&Object.hasOwn(socialReplies,v.style))return {kind:'social',style:v.style as SocialKind};
 return null;
}
