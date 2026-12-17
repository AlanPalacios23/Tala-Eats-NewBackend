// P1: bounded Spanish discovery grammar. Not an order, payment or identity intent.
import {normalizeCustomerText} from './customer-intents.mjs';
const aliases={taco:'tacos',tacos:'tacos','tacos al pastor':'tacos al pastor','tacos de asada':'tacos de asada','tacos de birria':'tacos de birria',hamburguesa:'hamburguesa',hamburguesas:'hamburguesa',hamburgesa:'hamburguesa',hamburgesas:'hamburguesa',pizza:'pizza',pizzas:'pizza',quesadilla:'quesadilla',quesadillas:'quesadilla',torta:'torta',tortas:'torta',pozole:'pozole',pollo:'pollo',burrito:'burrito',burritos:'burrito',ensalada:'ensalada',ensaladas:'ensalada',enchiladas:'enchiladas',tamales:'tamales',sushi:'sushi',birria:'birria',bebidas:'bebidas',postres:'postres',entradas:'entradas'};
const food=Object.keys(aliases).sort((a,b)=>b.length-a.length).join('|');
const counts={un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
const count='un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|[1-9][0-9]{0,2}';
const prefix='(?:ando con antojo de|traigo antojo de|traigo ganas de|se me antoja(?:n)?|se nos antoja(?:n)?|que me recomiendas de|que hay de|me gustaria comer)';
const article='(?:unos? |unas? |los |las )?';
const phrase=new RegExp('^'+prefix+' '+article+'('+food+')(?: para ('+count+') (?:personas|comensales))?(?: (?:con|tengo|tenemos|hasta|presupuesto de) \\$?([1-9][0-9]{0,3})(?: pesos| mxn)?)?$');
const alternative=new RegExp('^'+prefix+' '+article+'('+food+') (?:o|y) '+article+'('+food+')$');
const constraint=new RegExp('^'+prefix+' '+article+'('+food+') (?:sin|con extra) (?:cebolla|cilantro|queso|chile|salsa|mayonesa|jitomate)$');
const safeHints=new Set(Object.values(aliases));
export function nativeDiscoveryIntent(raw){
 if(typeof raw!=='string'||raw.length>180||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const t=normalizeCustomerText(raw).replace(/^(?:hola|buenas)[, ]+/,'');
 if(/^(?:ando con hambre|traigo hambre|no se que se me antoja|que me recomiendas de comer|se me antoja algo rico)$/.test(t))return {query:'',quantity:1,budgetMinor:null,assist:true,p1:true};
 const a=t.match(alternative);
 if(a)return {clarify:'¿Prefieres que busque '+aliases[a[1]]+' o '+aliases[a[2]]+' primero? No agregué nada.'};
 if(constraint.test(t))return {clarify:'Puedo buscar ese platillo y revisar las personalizaciones disponibles. Primero dime qué platillo buscas; no daré por confirmado ningún cambio de ingredientes.'};
 const m=t.match(phrase);if(!m)return null;
 const quantity=m[2]?(counts[m[2]]??Number(m[2])):1;
 if(quantity>200)return {clarify:'¿Para cuántas personas buscas? Puedo consultar hasta 200 comensales en mesa.'};
 return {query:aliases[m[1]],quantity,budgetMinor:m[3]?Number(m[3])*100:null,p1:true};
}
// A fixed synthetic prompt only. Provider has no raw user text, IDs, cart or price.
export async function nativeDiscoveryHint(assistant){
 if(typeof assistant!=='function')return null;
 try{
  const v=await assistant('Recomiendame algo de comer',{role:'customer'},{catalogConnected:true});
  return v&&Object.keys(v).length===2&&v.intent==='search'&&safeHints.has(v.query)?v.query:null;
 }catch{return null;}
}
