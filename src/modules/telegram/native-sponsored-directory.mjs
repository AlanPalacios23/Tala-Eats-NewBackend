// P4.1: native chat directory; approved sponsorship is presentation, never checkout authority.
import {cleanOffer} from './catalog-cart.mjs';
const text=(v,max=80)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max):'';
function clean(row){
 if(!row||typeof row.key!=='string'||!/^[a-f0-9]{24}$/.test(row.key)||row.pickup!==true||typeof row.delivery!=='boolean')return null;
 const name=text(row.name),branch=text(row.branch);
 return name&&branch?{key:row.key,name,branch,pickup:true,delivery:row.delivery}:null;
}
const unique=rows=>[...new Map(rows.map(clean).filter(Boolean).map(x=>[x.key,x])).values()];
const same=(a,b)=>b&&a.key===b.key&&a.name===b.name&&a.branch===b.branch&&a.pickup===b.pickup&&a.delivery===b.delivery;
export async function nativeSponsoredDirectoryReply(port,mode='pickup'){
 if(typeof port?.directoryPage!=='function')return null;
 try{
  const page=await port.directoryPage(0);
  if(!Array.isArray(page?.restaurants)||page.sponsored!==undefined&&!Array.isArray(page.sponsored))throw Error('DIRECTORY_INVALID');
  const eligible=r=>mode==='pickup'||r.delivery;
  const sponsored=unique((page.sponsored??[]).slice(0,10)).filter(eligible).slice(0,6);
  const previews=[];
  for(const r of sponsored){
   let photo=null,product='';
   if(typeof port.menu==='function'&&typeof port.present==='function'){
    try{
     const menu=await port.menu(r.key,0,'');
     if(same(r,clean(menu?.restaurant))&&Array.isArray(menu.offers)){
      for(const raw of menu.offers.slice(0,3)){
       const o=cleanOffer(raw);
       if(!o||o.storeName!==r.name||o.branchName!==r.branch||o.tracked&&o.stock<1)continue;
       const p=await port.present(o);
       if(typeof p?.photo==='string'&&/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(p.photo)&&p.photo.length<=175000){photo=p.photo;product=o.name+' — '+o.label;break;}
      }
     }
    }catch{}
   }
   previews.push({r,photo,product});
  }
  // Read approved placements again after the image lookup; revocations fail closed.
  const fresh=await port.directoryPage(0);
  if(!Array.isArray(fresh?.restaurants)||fresh.sponsored!==undefined&&!Array.isArray(fresh.sponsored))throw Error('DIRECTORY_INVALID');
  const current=unique((fresh.sponsored??[]).slice(0,10)).filter(eligible);
  const visible=current.slice(0,6).map(r=>previews.find(x=>same(x.r,r))).filter(Boolean);
  const menuCards=visible.map(({r,photo,product})=>({caption:'Patrocinado · '+r.name+'\n'+r.branch+'\n'+(mode==='delivery'?'Domicilio sujeto a cobertura.':'Disponible para recogida.')+(photo?'\nFoto de producto: '+product:''),photo}));
  const excluded=new Set(current.map(r=>r.key));
  const organic=unique(fresh.restaurants.slice(0,30)).filter(eligible).filter(r=>!excluded.has(r.key)).slice(0,6);
  const lines=organic.map(r=>r.name+' · '+r.branch);
  return {text:(menuCards.length?'Restaurantes patrocinados\n':'')+(lines.length?(menuCards.length?'Otros restaurantes disponibles:\n':'Restaurantes disponibles:\n')+lines.join('\n'):menuCards.length?'':'Por ahora no hay restaurantes disponibles en este directorio de prueba.')+'\nBusca el platillo que se te antoje. '+(mode==='delivery'?'La cobertura se confirma al cotizar tu domicilio.':'La disponibilidad se verifica al elegir.'),...(menuCards.length?{menuCards}: {})};
 }catch{return {text:'No pude verificar el directorio en este momento. Puedes buscar un platillo; no mostraré patrocinios sin confirmar.'};}
}
