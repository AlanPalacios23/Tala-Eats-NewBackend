// P4.3: shared bounded presentation. Product metadata is not an instruction or checkout proof.
const truncate=(s,n)=>{let t=s.slice(0,n);if(/[\uD800-\uDBFF]$/.test(t))t=t.slice(0,-1);return t;};
export const cardField=(v,n=80)=>typeof v==='string'?truncate(v.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim(),n):'';
export const cardMoney=n=>'$'+BigInt(n)/100n+'.'+String(BigInt(n)%100n).padStart(2,'0');
export function decodeCatalogPhoto(v){
 if(typeof v!=='string'||v.length>175000)return null;
 const m=v.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/);
 if(!m)return null;
 const bytes=Buffer.from(m[2],'base64');
 if(bytes.length<12||bytes.length>128*1024||bytes.toString('base64')!==m[2])return null;
 const valid=m[1]==='png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217;
 return valid?{bytes,mime:'image/'+m[1],filename:'producto.'+(m[1]==='png'?'png':'jpg')}:null;
}
export function safeCatalogCaption(v){
 if(typeof v!=='string')return '';
 return truncate(v.replace(/\r\n?/g,'\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').trim(),1000);
}
export function productCard({offer,details,index,quantity=1,tableTotal=null,showTableTotal=false,includeStore=true}){
 const title=index+'. '+cardField(offer.name)+' — '+cardField(offer.label);
 const price=cardMoney(offer.priceMinor)+' MXN por unidad';
 const subtotal=quantity>1&&includeStore?quantity+' unidades: '+cardMoney(BigInt(offer.priceMinor)*BigInt(quantity))+' MXN (productos)':null;
 const estimate=showTableTotal&&tableTotal!==null?'Estimado '+quantity+' unidad(es), servicio incluido: '+cardMoney(tableTotal)+' MXN':null;
 return {caption:safeCatalogCaption([title,price,includeStore?cardField(offer.storeName)+' · '+cardField(offer.branchName):null,cardField(details?.category,60),cardField(details?.description,240),subtotal,estimate].filter(Boolean).join('\n')),photo:decodeCatalogPhoto(details?.photo)?details.photo:null};
}
