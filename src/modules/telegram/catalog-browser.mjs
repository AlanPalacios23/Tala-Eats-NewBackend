// Static, same-origin browser assets. No third-party photos, tracking, or client prices.
export const catalogCSS=' .catalog-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:12px 0 20px}.catalog-top p{margin:0}.catalog-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.food-card{border:1px solid #8883;background:var(--tg-theme-secondary-bg-color,#222);border-radius:18px;overflow:hidden;display:flex;flex-direction:column}.food-art{min-height:106px;background:linear-gradient(145deg,#f8dfba,#eab49a);display:grid;place-items:center;font-size:52px;color:#29211d}.food-body{padding:12px;display:flex;flex-direction:column;flex:1;gap:6px}.food-body h2{font-size:16px;line-height:1.25;margin:0}.food-meta{font-size:12px;color:var(--tg-theme-hint-color,#aaa);margin:0;line-height:1.35}.food-price{font-size:19px;font-weight:800;margin:5px 0 2px}.food-qty{display:grid;grid-template-columns:36px 1fr 36px;align-items:center;text-align:center;gap:4px;margin-top:auto}.food-qty button{padding:7px;min-height:36px;font-size:18px}.food-add,.catalog-primary{background:#d52d4a;color:#fff;border:0;font-weight:700;width:100%;min-height:44px;margin-top:6px}.food-add:disabled{opacity:.5}.catalog-cart{margin-top:22px;padding:16px;border-radius:18px;background:var(--tg-theme-secondary-bg-color,#222);border:1px solid #8883}.catalog-cart h2{margin:0 0 12px;font-size:20px}.catalog-cart-line{display:flex;align-items:center;justify-content:space-between;gap:8px;border-bottom:1px solid #8883;padding:10px 0}.catalog-cart-line p{margin:0}.catalog-cart-line button{padding:7px 10px;font-size:12px}.catalog-notice{font-size:14px;line-height:1.4;margin:12px 0}.catalog-cart .muted{margin:8px 0}@media(max-width:330px){.catalog-grid{grid-template-columns:1fr}} .catalog-top{margin:8px 0 16px}.catalog-top strong{font-size:20px;letter-spacing:-.5px}.food-card{border-radius:20px;box-shadow:0 3px 12px #00000008}.food-body h2{font-weight:750}.food-price{font-variant-numeric:tabular-nums}.food-art{aspect-ratio:4/3;min-height:0;font-size:50px}.food-qty{grid-template-columns:44px 1fr 44px}.food-qty button{min-height:44px}.food-add,.catalog-primary{min-height:48px;border-radius:14px}.catalog-tools{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}.catalog-tools button{font-size:13px;min-height:44px;border-radius:24px;padding:8px 14px}.catalog-tools button[aria-pressed=true]{background:#d52d4a;color:#fff;border-color:transparent}.catalog-notice{background:var(--tg-theme-secondary-bg-color,#222);border-radius:14px;padding:12px 14px}.catalog-sticky{position:sticky;bottom:8px;z-index:5;margin:16px 0 0;padding:12px;border-radius:18px;background:var(--tg-theme-bg-color,#121212);box-shadow:0 -3px 20px #0002;border:1px solid #8884}.catalog-sticky button{width:100%;display:flex;align-items:center;justify-content:space-between;padding:14px;background:#d52d4a;color:#fff;border:0;border-radius:14px;min-height:52px;font-weight:700}.catalog-cart-line{flex-wrap:wrap}.cart-qty{display:flex;align-items:center;gap:8px}.cart-qty button{min-width:44px;min-height:44px}.catalog-totals{display:grid;gap:10px;padding:12px 0;font-size:14px}.catalog-total-row{display:flex;justify-content:space-between;gap:10px}.catalog-grand{border-top:1px solid #8884;padding-top:12px;font-size:20px;font-weight:800}.catalog-empty{padding:18px;text-align:center;color:var(--tg-theme-hint-color,#aaa)}.catalog-grid[aria-busy=true]{opacity:.7}.catalog-notice:empty{display:none}button:disabled{cursor:default}.catalog-search{display:flex;gap:8px;margin:12px 0 20px}.catalog-search input{min-width:0;flex:1;border:1px solid #8885;border-radius:14px;padding:12px;font:inherit;color:inherit;background:var(--tg-theme-secondary-bg-color,#222);min-height:48px}.catalog-search button{min-height:48px;background:#d52d4a;color:white;border:0;font-weight:700}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}';

// The function is serialized as a static script; it runs only in the Telegram WebView.
function catalogClient(){
 const el=(tag,cls,value)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(value!==undefined)x.textContent=value;return x};
 const money=v=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(v)/100);
 const art=name=>/taco|birria/i.test(name)?'🌮':/hamburg/i.test(name)?'🍔':/pizza/i.test(name)?'🍕':/ensalada/i.test(name)?'🥗':/burrito/i.test(name)?'🌯':/pollo/i.test(name)?'🍗':/pozole/i.test(name)?'🍲':/torta/i.test(name)?'🥪':'🍽️';
 const messages={CATALOG_EXPIRED:'Este catálogo caducó. Regresa al chat y vuelve a buscar.',CART_CHANGED:'Tu carrito cambió. Actualiza para ver la selección actual.',ROLE_REQUIRED:'Selecciona primero el perfil cliente en el chat.',AUTH_EXPIRED:'Vuelve a abrir el catálogo desde Telegram.',ORIGIN_DENIED:'No se pudo verificar el origen de esta pantalla.',CONFIRMED_REVIEW_REQUIRED:'Revisa de nuevo el carrito antes de confirmar.',INVALID_REQUEST:'No se pudo validar esa selección.'};
 window.TalaCatalog={async mount({root,status,tg,key,quantity=1,openAccount,browseRestaurants=false}){
  let data=null,busy=false,alive=true,notice='',quantities=new Map(),sort='recommended',onlyCompatible=false,query='',needsSync=false,category='',restaurant=null;
  root.replaceChildren();
  const message=el('p','catalog-notice','Buscando opciones disponibles…');message.setAttribute('role','status');message.setAttribute('aria-live','polite');
  const screen=el('div');root.append(message,screen);
  const setNotice=t=>{notice=t;message.textContent=t};
  const request=async(action,extra={},recovering=false)=>{
   if(busy||!alive||!root.contains(screen)||(needsSync&&action!=='view'))return;
   busy=true;screen.setAttribute('aria-busy','true');for(const b of [...screen.querySelectorAll('button'),...screen.querySelectorAll('input')])b.disabled=true;
   const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
   let refresh=false;
   try{
    const response=await fetch('/telegram/api/catalog',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:controller.signal,body:JSON.stringify({initData:tg.initData,action,key,...extra})});
    const result=await response.json();if(!root.contains(screen))return;
    if(!response.ok){
     if(response.status===401||['AUTH_EXPIRED','ROLE_REQUIRED'].includes(result.error)){alive=false;screen.replaceChildren();setNotice(messages[result.error]||messages.AUTH_EXPIRED);const close=el('button','catalog-primary','Volver al chat');close.onclick=()=>tg.close();screen.append(close);return;}
     if(result.error==='CATALOG_EXPIRED'){key='cart';data=null;needsSync=true;refresh=!recovering;setNotice('La búsqueda anterior caducó. Tu carrito sigue guardado.');return;}
     if(result.error==='CART_CHANGED'){needsSync=true;refresh=!recovering;setNotice(messages.CART_CHANGED);return;}
     throw Error(messages[result.error]||'No se pudo actualizar. Intenta de nuevo.');
    }
    if(!root.contains(screen))return;
    if(result.expired){screen.replaceChildren();setNotice(messages.CATALOG_EXPIRED);alive=false;return;}
    const changed=Boolean(data&&data.revision!==result.revision);if(result.key!==key||action==='search'||action==='menu'||action==='directory'){key=result.key;quantities.clear();onlyCompatible=false;quantity=1;category='';}if(action==='menu')restaurant=result.restaurant??null;else if(action==='search'||action==='directory'||result.key==='cart')restaurant=null;data=result;needsSync=false;setNotice(recovering?'Carrito actualizado. Revisa tu selección antes de continuar.':result.message||'Elige lo que más se te antoje.');if(action==='add'&&changed){try{tg.HapticFeedback?.selectionChanged?.()}catch{}}
   }catch(e){if(!root.contains(screen))return;needsSync=true;refresh=!recovering&&action!=='view';setNotice('No pudimos confirmar la actualización. Recupera tu carrito antes de continuar.');}
   finally{clearTimeout(timeout);busy=false;screen.setAttribute('aria-busy','false');if(alive&&root.contains(screen)){if(refresh)await request('view',{},true);else render();}}
  };
  function render(){
   screen.replaceChildren();
   if(!data||needsSync){const retry=el('button','catalog-primary','Actualizar catálogo');retry.onclick=()=>request('view');screen.append(retry);return}
   if(data.directoryEnabled){const nav=el('div','catalog-tools');const browse=el('button','','Ver restaurantes');browse.onclick=()=>request('directory',{revision:data.revision});nav.append(browse);if(Array.isArray(data.restaurants)||restaurant){const back=el('button','','Buscar platillos');back.onclick=()=>{restaurant=null;return request('view')};nav.append(back)}screen.append(nav)}
   if(Array.isArray(data.restaurants)){
    const list=el('section','restaurant-directory');list.append(el('h2','','Restaurantes disponibles'));for(const r of data.restaurants){const card=el('article','restaurant-card');card.append(el('h3','',r.name),el('p','food-meta',r.branch+' · '+(r.delivery?'Recogida y domicilio':'Para recoger')));const open=el('button','food-add','Ver menú');open.setAttribute('aria-label','Ver menú de '+r.name+' · '+r.branch);open.onclick=()=>request('menu',{revision:data.revision,restaurantKey:r.key});card.append(open);list.append(card)}if(!data.restaurants.length)list.append(el('p','catalog-empty','No hay restaurantes disponibles por ahora.'));screen.append(list);const cartButton=el('button','catalog-primary','Volver a mi carrito');cartButton.onclick=()=>{key='cart';restaurant=null;return request('view')};screen.append(cartButton);return;
   }
   if(restaurant){const header=el('section','restaurant-card');header.append(el('h2','',restaurant.name),el('p','food-meta',restaurant.branch+' · Menú disponible para recoger'));screen.append(header)}
   const search=el('form','catalog-search'),field=el('input');search.setAttribute('role','search');field.type='search';field.maxLength=64;field.placeholder='Buscar tacos, hamburguesas…';field.value=query;field.setAttribute('aria-label','Buscar comida');field.oninput=()=>query=field.value;const searchButton=el('button','','Buscar');searchButton.type='submit';search.onsubmit=e=>{e.preventDefault();if(query.trim().length>=2)request('search',{query:query.trim(),revision:data.revision})};search.append(field,searchButton);screen.append(search);
   if(!data.offers.length&&data.key==='cart'){
    const quick=el('div','catalog-tools');quick.setAttribute('aria-label','Buscar por antojo');
    for(const name of ['Tacos','Hamburguesas','Pizza','Quesadillas','Sushi','Pollo']){
     const chip=el('button','',name);chip.onclick=()=>{query=name;return request('search',{query:name.toLowerCase(),revision:data.revision})};quick.append(chip);
    }
    screen.append(el('p','food-meta','¿Qué se te antoja hoy?'),quick);
   }
   const top=el('div','catalog-top');top.append(el('strong','',data.key==='cart'?'Explora el menú':data.offers.length+(data.offers.length===1?' opción':' opciones')),el('span','food-meta','Para recoger · MXN'));screen.append(top);
   const tools=el('div','catalog-tools');tools.setAttribute('aria-label','Ordenar y filtrar productos');
   const filter=(label,active,fn)=>{const b=el('button','',label);b.setAttribute('aria-pressed',String(active));b.onclick=()=>{fn();render()};tools.append(b)};
   filter('Coincidencias',sort==='recommended',()=>sort='recommended');filter('Menor precio',sort==='price',()=>sort='price');
   if(data.cart.length)filter('Mi restaurante',onlyCompatible,()=>onlyCompatible=!onlyCompatible);
   if(data.offers.length)screen.append(tools);
   const categories=[...new Set(data.offers.map(o=>o.category).filter(x=>typeof x==='string'&&x.length>0&&x.length<=60))];if(category&&!categories.includes(category))category='';if(categories.length>1){const list=el('div','catalog-tools');list.setAttribute('role','group');list.setAttribute('aria-label','Categorías de resultados');for(const name of ['',...categories]){const chip=el('button','',name||'Todas las categorías');chip.setAttribute('aria-pressed',String(category===name));chip.onclick=()=>{if(!busy){category=name;render()}};list.append(chip)}screen.append(list)}
   const grid=el('div','catalog-grid');
   const visible=data.offers.filter(o=>(!category||o.category===category)&&(!onlyCompatible||!data.cart.length||o.compatible));if(visible.length===1)grid.className='catalog-grid catalog-single';if(sort==='price')visible.sort((a,b)=>Number(a.priceMinor)-Number(b.priceMinor)||a.index-b.index);
   if(!visible.length)grid.append(el('p','catalog-empty',data.key==='cart'?'Busca un platillo para descubrir más opciones.':'No hay opciones con estos filtros. Prueba otra categoría o desactiva el filtro de restaurante.'));
   for(const o of visible){
    const card=el('article','food-card'),picture=el('div','food-art',art(o.name));picture.setAttribute('aria-label','Ilustración de '+o.name+'; fotografía no disponible');
    const photo=typeof o.photo==='string'&&o.photo.length<=175000&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(o.photo);const caption=el('p','food-meta','Opción '+o.index+(photo?'':' · Foto no disponible'));
    if(photo){const image=el('img','food-photo');image.alt='Fotografía de '+o.name;image.loading='lazy';image.decoding='async';image.onerror=()=>{picture.replaceChildren();picture.textContent=art(o.name);picture.setAttribute('aria-label','Ilustración de '+o.name+'; fotografía no disponible');caption.textContent='Opción '+o.index+' · Foto no disponible'};picture.textContent='';picture.setAttribute('aria-label','Fotografía de '+o.name);picture.append(image);image.src=o.photo;}
    const body=el('div','food-body');body.append(caption,el('h2','',o.name),el('p','food-meta',[o.restaurant,o.branch,o.label].filter(Boolean).join(' · ')),el('p','food-price',money(o.priceMinor)));if(o.category)body.append(el('p','food-meta',o.category));if(o.description){const detail=el('details','food-description');detail.append(el('summary','','Descripción'),el('p','food-meta',o.description));body.append(detail)}
    const max=Math.max(0,Math.min(10,o.maxQuantity)),start=max===0?0:Math.max(1,Math.min(max,quantities.get(o.index)??quantity));
    let qty=start;
    const control=el('div','food-qty'),minus=el('button','','−'),count=el('strong','',String(qty)),plus=el('button','','+');
    const add=el('button','food-add',o.compatible?'Agregar · '+money(Number(o.priceMinor)*qty):'Otro restaurante');
    const sync=()=>{count.textContent=String(qty);quantities.set(o.index,qty);minus.disabled=qty<=1||!o.compatible;plus.disabled=qty>=max||!o.compatible;add.disabled=!o.compatible||max<1;add.textContent=!o.compatible?'Otro restaurante':max<1?'Límite alcanzado':'Agregar · '+money(Number(o.priceMinor)*qty)};
    minus.setAttribute('aria-label','Reducir cantidad de '+o.name);plus.setAttribute('aria-label','Aumentar cantidad de '+o.name);add.setAttribute('aria-label','Agregar '+o.name+' de '+o.restaurant);minus.onclick=()=>{if(busy||max===0)return;qty=Math.max(1,qty-1);sync()};plus.onclick=()=>{if(busy||max===0)return;qty=Math.min(max,qty+1);sync()};
    add.onclick=()=>{if(o.compatible&&qty>0&&qty<=max)return request('add',{index:o.index,quantity:qty,revision:data.revision})};control.append(minus,count,plus);body.append(control,add);card.append(picture,body);grid.append(card);sync();
   }
   screen.append(grid);
   const cart=el('section','catalog-cart');cart.id='visual-cart';cart.append(el('h2','','Mi carrito'));
   if(!data.cart.length)cart.append(el('p','muted','Todavía no has agregado productos.'));
   else{
    let subtotal=0;
    data.cart.forEach((l,i)=>{subtotal+=Number(l.priceMinor)*l.quantity;const row=el('div','catalog-cart-line'),details=el('div');details.append(el('p','',l.quantity+' × '+l.name),el('p','food-meta',money(Number(l.priceMinor)*l.quantity)));const control=el('div','cart-qty'),minus=el('button','','−'),plus=el('button','','+');minus.setAttribute('aria-label','Reducir '+l.name);plus.setAttribute('aria-label','Aumentar '+l.name);minus.onclick=()=>l.quantity===1?request('remove',{index:i+1,revision:data.revision}):request('adjust',{index:i+1,quantity:l.quantity-1,revision:data.revision});plus.disabled=l.quantity>=10;plus.onclick=()=>request('adjust',{index:i+1,quantity:l.quantity+1,revision:data.revision});control.append(minus,el('strong','',String(l.quantity)),plus);row.append(details,control);cart.append(row)});
    const totals=el('div','catalog-totals');const line=(label,value,cls='')=>{const row=el('div','catalog-total-row '+cls);row.append(el('span','',label),el('strong','',money(value)));totals.append(row)};if(data.summary){line('Productos',data.summary.itemsMinor);line('Servicio',data.summary.serviceFeeMinor);line(data.summary.verified?'Total verificado':'Total estimado',data.summary.totalMinor,'catalog-grand');}else line('Productos',subtotal);cart.append(totals);cart.append(el('p','food-meta','Para recoger en '+data.cart[0].restaurant+'. Sin envío.'));
    if(data.review){const b=el('button','catalog-primary',data.review.status==='confirmed'?'Continuar al pago de prueba':'Confirmar pedido');b.onclick=()=>data.review.status==='confirmed'?openAccount():request('confirm',{reviewId:data.review.id,revision:data.revision});cart.append(b)}
    else{const b=el('button','catalog-primary','Revisar pedido');b.onclick=()=>request('review',{revision:data.revision});cart.append(b)}
   }
   const refresh=el('button','','Actualizar');refresh.onclick=()=>request('view');cart.append(refresh);screen.append(cart);if(data.cart.length){const bar=el('div','catalog-sticky'),b=el('button');b.append(el('span','','Ver carrito · '+data.cart.reduce((n,l)=>n+l.quantity,0)),el('span','',money(data.summary?.totalMinor??data.cart.reduce((n,l)=>n+Number(l.priceMinor)*l.quantity,0))));b.onclick=()=>cart.scrollIntoView({behavior:'auto',block:'start'});bar.append(b);screen.append(bar);}
  }
  status.textContent='Catálogo privado · Sin cargos reales';
  await request('view');
  if(browseRestaurants&&data?.directoryEnabled&&alive)await request('directory',{revision:data.revision});
 }};
}
export const catalogBrowserScript='('+catalogClient.toString()+')();';
