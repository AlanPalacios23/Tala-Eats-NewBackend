/** Explicit opt-in, limited non-sensitive food categories, no identity or external AI transfer. */
const tastes=['tacos','hamburguesas','quesadillas','pizza','tortas','sushi','ensaladas','pozole','tamales','enchiladas'] as const;
type Taste=typeof tastes[number];
export type TasteAction={kind:'remember',taste:Taste}|{kind:'forget'|'show'|'recommend'};
export function parseTasteAction(message:string):TasteAction|null{
 const t=message.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/^[¿¡]/,'').replace(/[.!?]+$/,'').trim();
 if(/^(?:olvida mis gustos|borra mis gustos|olvida mis preferencias)$/.test(t))return {kind:'forget'};
 if(/^(?:que gustos recuerdas|cuales son mis gustos|que recuerdas de mis gustos)$/.test(t))return {kind:'show'};
 if(/^(?:recomiendame algo de mis gustos|recomiendame segun mis gustos|algo de mis gustos)$/.test(t))return {kind:'recommend'};
 const m=t.match(/^(?:recuerda que me gustan|recuerda que me gusta|guarda mi gusto por)\s+(?:los |las |el |la )?([a-z]+)$/);
 if(!m)return null;
 const taste=tastes.find(x=>x===m[1]||x===m[1]+'s');
 return taste?{kind:'remember',taste}:null;
}
export function validTastes(value:unknown):Taste[]{
 if(!Array.isArray(value))return [];
 return [...new Set(value.filter((x):x is Taste=>typeof x==='string'&&(tastes as readonly string[]).includes(x)))].slice(0,3);
}
