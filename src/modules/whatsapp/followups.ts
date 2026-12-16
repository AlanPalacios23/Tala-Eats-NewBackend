/** Safe local reference resolution: no external calls, prices, writes or implicit purchase. */
const normalize=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().replace(/[.!?]+$/,'').trim();
const numbers:Record<string,number>={uno:1,una:1,dos:2,tres:3,cuatro:4,cinco:5,seis:6,siete:7,ocho:8,nueve:9,diez:10};
const qty='(uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|10|[1-9])';
export type Followup={kind:'quantity',quantity:number,correction:boolean}|{kind:'choice',index:number,quantity:number|null}|{kind:'decline'};
export function interpretFollowup(message:string,names:readonly string[]):Followup|null{
 const t=normalize(message).replace(/(?:,?\s+(?:por favor|porfa|porfis|pls))$/,'').trim();
 if(/^(?:no|no gracias|mejor no|dejalo|no lo agregues|no los agregues)$/.test(t))return {kind:'decline'};
 const count=t.match(new RegExp('^(?:(mejor|perdon|corrijo)\\s+)?(?:quiero\\s+|ponme\\s+|dame\\s+)?'+qty+'(?:\\s+(?:orden(?:es)?|porciones?|unidades?))?$'));
 if(count)return {kind:'quantity',quantity:numbers[count[2]!]??Number(count[2]),correction:!!count[1]};
 const selection=t.match(/^(?:(?:mejor|quiero|prefiero|elijo|dame)\s+)?(?:la opcion |el |la |los |las |unos |unas )?(primero|primera|segundo|segunda|tercero|tercera|cuarto|cuarta)$/);
 if(selection){const index=['primero','primera','segundo','segunda','tercero','tercera','cuarto','cuarta'].indexOf(selection[1]!)>>1;return index<names.length?{kind:'choice',index,quantity:null}:null;}
 const clean=t.replace(/^(?:mejor |quiero |prefiero |elijo |dame )/,'');
 const withQty=clean.match(new RegExp('^'+qty+'\\s+(?:orden(?:es)?\\s+de\\s+)?(.+)$'));
 const product=(withQty?.[2]??clean).replace(/^(?:el|la|los|las|unos|unas)\s+/,'');
 if(product.length<3)return null;
 const hits=names.map((name,index)=>({index,name:normalize(name).replace(/\s+demo$/,'')})).filter(x=>x.name===product||x.name.startsWith(product+' '));
 if(hits.length!==1)return null;
 return {kind:'choice',index:hits[0]!.index,quantity:withQty?(numbers[withQty[1]!]??Number(withQty[1])):null};
}
