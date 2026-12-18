// Bounded conversational intents; no model-generated IDs, prices or payment authority.
export const normalizeCustomerText=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().replace(/^[¿¡]+|[?!.]+$/g,'').trim().replace(/^(?:bien|ok(?:ay)?|vale|perfecto|va|claro|si)[, ]+(?=(?:quiero|me gustaria|dame|ponme|agrega|crea|revis|ver|confirm|pagar|registr))/,'').replace(/\s+por favor$/,'').trim();
export const accountIntent=t=>/^(?:(?:ver|consultar|abrir|acceder a) (?:mi |la )?(?:cuenta|perfil)|mi (?:cuenta|perfil)|(?:quiero |me gustaria )?(?:crear|abrir|registrar) (?:(?:una|mi|la) )?cuenta(?: (?:demo|de prueba|de cliente))?|(?:quiero |me gustaria )?registrarme|(?:quiero |me gustaria )?(?:darme de alta|hacerme una cuenta))$/.test(t);
const numbers={un:1,una:1,uno:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
const ord={primero:1,primera:1,segundo:2,segunda:2,tercero:3,tercera:3,cuarto:4,cuarta:4,quinto:5,quinta:5,sexto:6,sexta:6,septimo:7,septima:7,octavo:8,octava:8};
export function foodOrderIntent(raw){
 const t=normalizeCustomerText(raw);
 // No negative requests, questions, multi-item changes or unsupported customizations.
 if(/\b(?:no|sin|con|pero|y|o|domicilio|direccion|alergia|cancelar|cancela|quita|paga|pagar|confirma|confirmar)\b/.test(t))return null;
 const m=t.match(/^(?:quiero|me gustaria|quisiera|me das|me puedes dar|dame|ponme|agrega(?:me)?|me llevo|elijo) (.+)$/);
 if(!m)return null;
 let rest=m[1],qty=1;
 const n=rest.match(/^(un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|\d{1,3})\s+(.+)$/);
 if(n){qty=numbers[n[1]]??Number(n[1]);rest=n[2];}
 rest=rest.replace(/^(?:orden(?:es)?|porciones?|unidades?|piezas?)\s+de\s+/,'').trim();
 // Explicit numbered references only; a bare number is never a product ID.
 const numbered=rest.match(/^(?:(.*?)\s+(?:de (?:la|el)|del)\s+|(?:(?:de )?(?:la|el) |del )|(?:opcion|numero) )([1-8])$/);
 if(numbered)return {kind:'option',qty,index:Number(numbered[2]),food:numbered[1]||null};
 if(n)rest=rest.replace(/^de\s+/,'');
 const option=rest.match(/^(?:(.*?)\s+(?:de (?:la|el)|del)\s+)?(?:(?:la|el)\s+)?(?:(primero|primera|segundo|segunda|tercero|tercera|cuarto|cuarta|quinto|quinta|sexto|sexta|septimo|septima|octavo|octava)(?:\s+opcion)?|(?:opcion|numero)\s+([1-8]))$/);
 if(option)return {kind:'option',qty,index:ord[option[2]]??Number(option[3]),food:option[1]||null};
 // Require an explicit quantity or explicit add/select verb. Plain "quiero tacos" stays discovery.
 if(!n&&!/^(?:agrega(?:me)?|ponme|dame|me das|me puedes dar|me llevo|elijo) /.test(t))return null;
 if(!/^[a-z ]{2,65}$/.test(rest)||!/\b(?:tacos?|pastor|asada|birria|hamburguesas?|quesadillas?|tortas?|pizza|pozole|burritos?|pollo|ensaladas?|enchiladas?|tamales?|sushi)\b/.test(rest))return null;
 return {kind:'named',qty,food:rest};
}
export function normalizeFood(s){return normalizeCustomerText(s).replace(/\btacos?\s+(?:de|al)\s+pastor\b/g,'tacos al pastor').replace(/\btaco\b/g,'tacos').replace(/\b(hamburguesas|quesadillas|tortas|burritos|ensaladas|enchiladas|tamales)\b/g,x=>x.slice(0,-1)).replace(/\s+/g,' ');}
