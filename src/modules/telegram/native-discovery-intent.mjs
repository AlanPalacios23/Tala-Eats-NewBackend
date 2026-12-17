// P1: bounded Spanish discovery grammar. Not an order, payment or identity intent.
import {normalizeCustomerText} from './customer-intents.mjs';
const aliases={taco:'tacos',tacos:'tacos','tacos al pastor':'tacos al pastor','tacos de asada':'tacos de asada','tacos de birria':'tacos de birria',hamburguesa:'hamburguesa',hamburguesas:'hamburguesa',hamburgesa:'hamburguesa',hamburgesas:'hamburguesa',pizza:'pizza',pizzas:'pizza',quesadilla:'quesadilla',quesadillas:'quesadilla',torta:'torta',tortas:'torta',pozole:'pozole',pollo:'pollo',burrito:'burrito',burritos:'burrito',ensalada:'ensalada',ensaladas:'ensalada',enchiladas:'enchiladas',tamales:'tamales',sushi:'sushi',birria:'birria',bebidas:'bebidas',postres:'postres',entradas:'entradas'};
export const nativeDiscoveryQuery=v=>typeof v==='string'&&Object.hasOwn(aliases,v)?aliases[v]:null;
const food=Object.keys(aliases).sort((a,b)=>b.length-a.length).join('|');
const counts={un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
const count='un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|[1-9][0-9]{0,2}';
const prefix='(?:ando con antojo de|traigo antojo de|traigo ganas de|se me antoja(?:n)?|se nos antoja(?:n)?|que me recomiendas de|que hay de|me gustaria comer)';
const article='(?:unos? |unas? |los |las )?';
const phrase=new RegExp('^'+prefix+' '+article+'('+food+')(?: para ('+count+') (?:personas|comensales))?(?: (?:con|tengo|tenemos|hasta|presupuesto de) \\$?([1-9][0-9]{0,3})(?: pesos| mxn)?)?$');
const alternative=new RegExp('^'+prefix+' '+article+'('+food+') (?:o|y) '+article+'('+food+')$');
const constraint=new RegExp('^'+prefix+' '+article+'('+food+') (?:sin|con extra) (?:cebolla|cilantro|queso|chile|salsa|mayonesa|jitomate)$');
const safeHints=new Set(Object.values(aliases));

// P1.2: full-match clauses only. Never infer a mutation, payment or confirmation.
const ord={primera:1,primero:1,segunda:2,segundo:2,tercera:3,tercero:3,cuarta:4,cuarto:4,quinta:5,quinto:5,sexta:6,sexto:6};
const priceFollowup=new RegExp('^(?:y )?(?:en cuanto (?:me |nos )?(?:sale[n]?|queda[n]?)|cuanto (?:me |nos )?(?:sale[n]?|saldria[n]?|costaria[n]?|cuesta[n]?|vale[n]?)) (?:(?:por )?('+count+')(?: ordenes?| unidades?)? (?:de la |del |de )?)?(?:la |el )?(primera|primero|segunda|segundo|tercera|tercero|cuarta|cuarto|quinta|quinto|sexta|sexto|opcion [1-6])(?: opcion)?$');
const party='(?:somos|seremos) ('+count+')(?: personas| comensales)?';
const budget='(?:tengo|tenemos|traigo|traemos|contamos con|presupuesto de|hasta|no mas de) \\$?([1-9][0-9]{0,3})(?: pesos| mxn)?';
const want='(?:'+prefix+'|busca|muestrame|ensename|recomiendame|quiero ver) '+article+'('+food+')';
const connect='(?:,? y |, ?| )';
const partyBudgetFood=new RegExp('^'+party+connect+budget+connect+want+'$');
const budgetPartyFood=new RegExp('^'+budget+connect+party+connect+want+'$');
const partyBudget=new RegExp('^'+party+connect+budget+'(?:,? (?:que (?:me|nos) recomiendas|que podemos comer))?$');
const budgetParty=new RegExp('^'+budget+connect+party+'(?:,? (?:que (?:me|nos) recomiendas|que podemos comer))?$');
const recommendationWith=new RegExp('^(?:que (?:me|nos) recomiendas|recomiendame algo|busco algo de comer) para ('+count+') (?:personas|comensales)(?: (?:con|hasta) \\$?([1-9][0-9]{0,3})(?: pesos| mxn)?)?$');
const plainSearch=new RegExp('^(?:que tienen de|que ofrecen de|que hay de|muestrame|ensename|quiero ver|me puedes mostrar|podrias mostrarme) '+article+'('+food+')$');
function composed(query,people,pesos){
 const quantity=people?(counts[people]??Number(people)):1;
 if(quantity>200)return {clarify:'¿Para cuántas personas buscas? Puedo consultar hasta 200 comensales en mesa.'};
 return {query:query?aliases[query]:'',quantity,budgetMinor:pesos?Number(pesos)*100:null,p1:true};
}
function composedDiscovery(t){
 if(/^(?:y )?(?:cual (?:me|nos) conviene mas|cual (?:sale|queda|es) mas (?:barat[oa]|economic[oa])|cual de (?:esas|esos) es mas (?:barat[oa]|economic[oa]))$/.test(t))return {followup:'cheapest'};
 const p=t.match(priceFollowup);
 if(p){
  const quantity=p[1]?(counts[p[1]]??Number(p[1])):1;
  if(quantity>100)return {clarify:'Puedo consultar hasta 100 unidades en mesa. ¿Qué cantidad quieres revisar?'};
  return {followup:'price',index:ord[p[2]]??Number(p[2].slice(-1)),quantity};
 }
 let m=t.match(partyBudgetFood);if(m)return composed(m[3],m[1],m[2]);
 m=t.match(budgetPartyFood);if(m)return composed(m[3],m[2],m[1]);
 m=t.match(partyBudget);if(m)return composed('',m[1],m[2]);
 m=t.match(budgetParty);if(m)return composed('',m[2],m[1]);
 m=t.match(recommendationWith);if(m)return composed('',m[1],m[2]);
 m=t.match(plainSearch);if(m)return composed(m[1]);
 if(/^(?:ando buscando|se me antoja|quiero ver|recomiendame) algo (?:ligero|llenador|diferente)$/.test(t))return {query:'',quantity:1,budgetMinor:null,assist:true,p1:true,profile:t.endsWith('ligero')?'light':t.endsWith('llenador')?'hearty':'generic'};
 return null;
}

// P1.3: explicit search changes and read-only detail requests, not order cancellation.
const changeSearch=new RegExp('^(?:mejor (?:busca|muestrame|ensename|quiero ver)|cambiemos a|prefiero ver) '+article+'('+food+')$');
const details=/^(?:y )?(?:que (?:trae|incluye|contiene)|que ingredientes (?:tiene|trae)|de que es|me puedes decir que trae) (?:la |el )?(primera|primero|segunda|segundo|tercera|tercero|cuarta|cuarto|quinta|quinto|sexta|sexto|opcion [1-6])(?: opcion)?$/;
function clarificationIntent(t){
 const change=t.match(changeSearch);if(change)return {...composed(change[1]),replaceSearch:true};
 const detail=t.match(details);if(detail)return {followup:'details',index:ord[detail[1]]??Number(detail[1].slice(-1))};
 if(/^(?:mejor no|mejor otra cosa|cambie de opinion|ya no se me antoja|ya no quiero eso|olvida la busqueda)$/.test(t))return {resetSearch:true};
 if(/^(?:quiero|dame|agrega|ponme) (?:un[oa]? |dos |tres )?(?:tacos?|hamburguesas?|pizza|quesadillas?) (?:y|o) (?:un[oa]? |dos |tres )?(?:tacos?|hamburguesas?|pizza|quesadillas?)$/.test(t))return {clarify:'¿Quieres consultar las dos opciones o elegir solo una? Dime cuál buscamos primero. No agregué nada.'};
 if(/^(?:quiero|dame|se me antoja(?:n)?|me gustaria) (?:un[oa]? |dos |tres )?(?:tacos?|hamburguesas?|pizza|quesadillas?) (?:sin|con extra) (?:cebolla|cilantro|queso|chile|salsa|mayonesa|jitomate)(?: y (?:sin|con extra) (?:cebolla|cilantro|queso|chile|salsa|mayonesa|jitomate))?$/.test(t))return {clarify:'Puedo consultar el platillo y las personalizaciones del restaurante. Primero elige una ficha; los cambios de ingredientes se verifican antes de agregarlos.'};
 return null;
}

// P1.4: project only recognized meal concepts, not raw customer messages.
const mealIntent=/^(?:que (?:me|nos) recomiendas para|que (?:hay|tienen) para|que podemos|busco algo para|quiero algo para|se me antoja algo para) (desayunar|comer|cenar)(?: para (un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|[1-9][0-9]{0,2}) (?:personas|comensales))?(?: (?:con|hasta) \$?([1-9][0-9]{0,3})(?: pesos| mxn)?)?$/;
function semanticDiscovery(t){
 const m=t.match(mealIntent);
 if(m){
  const base=composed('',m[2],m[3]);
  return base.clarify?base:{...base,assist:true,profile:m[1]==='desayunar'?'breakfast':m[1]==='cenar'?'dinner':'generic'};
 }
 if(/^(?:tengo (?:mucha )?hambre(?:,? que me recomiendas)?|no se que comer|que me recomiendas|recomiendame algo(?: de comer)?)$/.test(t))return {query:'',quantity:1,budgetMinor:null,assist:true,p1:true};
 if(/^(?:se me antoja|ando buscando|quiero ver|recomiendame) algo (?:dulce|para el postre)$/.test(t))return composed('postres');
 if(/^(?:tengo sed|que tienen para tomar|que hay para beber|algo para tomar)$/.test(t))return composed('bebidas');
 if(/^(?:ando buscando|quiero ver|se me antoja|recomiendame) algo (?:economico|barato|que no este tan caro)$/.test(t))return {query:'',quantity:1,budgetMinor:null,assist:true,p1:true,profile:'economical'};
 return null;
}

export function nativeDiscoveryIntent(raw){
 if(typeof raw!=='string'||raw.length>180||/[\u0000-\u001f\u007f]|@|https?:/i.test(raw))return null;
 const t=normalizeCustomerText(raw).replace(/^(?:hola|buenas)[, ]+/,'');
 const clarification=clarificationIntent(t);if(clarification)return clarification;
 const composite=composedDiscovery(t);if(composite)return composite;
 const projected=semanticDiscovery(t);if(projected)return projected;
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
export async function nativeDiscoveryHint(assistant,profile='generic'){
 if(typeof assistant!=='function')return null;
 try{
  const synthetic={generic:'Recomiendame algo de comer',light:'Recomiendame una opcion de comida ligera',hearty:'Recomiendame una opcion de comida abundante',breakfast:'Recomiendame una categoria de comida para desayunar',dinner:'Recomiendame una categoria de comida para cenar',economical:'Recomiendame una categoria de comida economica sin afirmar precios'};
  const v=await assistant(Object.hasOwn(synthetic,profile)?synthetic[profile]:synthetic.generic,{role:'customer'},{catalogConnected:true});
  return v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===2&&Object.hasOwn(v,'intent')&&Object.hasOwn(v,'query')&&v.intent==='search'&&safeHints.has(v.query)?v.query:null;
 }catch{return null;}
}
