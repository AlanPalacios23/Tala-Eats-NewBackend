// Static, same-origin browser assets. No third-party photos, tracking, or client prices.
export const catalogCSS=' .catalog-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:12px 0 20px}.catalog-top p{margin:0}.catalog-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.food-card{border:1px solid #8883;background:var(--tg-theme-secondary-bg-color,#222);border-radius:18px;overflow:hidden;display:flex;flex-direction:column}.food-art{min-height:106px;background:linear-gradient(145deg,#f8dfba,#eab49a);display:grid;place-items:center;font-size:52px;color:#29211d}.food-body{padding:12px;display:flex;flex-direction:column;flex:1;gap:6px}.food-body h2{font-size:16px;line-height:1.25;margin:0}.food-meta{font-size:12px;color:var(--tg-theme-hint-color,#aaa);margin:0;line-height:1.35}.food-price{font-size:19px;font-weight:800;margin:5px 0 2px}.food-qty{display:grid;grid-template-columns:36px 1fr 36px;align-items:center;text-align:center;gap:4px;margin-top:auto}.food-qty button{padding:7px;min-height:36px;font-size:18px}.food-add,.catalog-primary{background:#d52d4a;color:#fff;border:0;font-weight:700;width:100%;min-height:44px;margin-top:6px}.food-add:disabled{opacity:.5}.catalog-cart{margin-top:22px;padding:16px;border-radius:18px;background:var(--tg-theme-secondary-bg-color,#222);border:1px solid #8883}.catalog-cart h2{margin:0 0 12px;font-size:20px}.catalog-cart-line{display:flex;align-items:center;justify-content:space-between;gap:8px;border-bottom:1px solid #8883;padding:10px 0}.catalog-cart-line p{margin:0}.catalog-cart-line button{padding:7px 10px;font-size:12px}.catalog-notice{font-size:14px;line-height:1.4;margin:12px 0}.catalog-cart .muted{margin:8px 0}@media(max-width:330px){.catalog-grid{grid-template-columns:1fr}}';

// The function is serialized as a static script; it runs only in the Telegram WebView.
function catalogClient(){
 const el=(tag,cls,value)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(value!==undefined)x.textContent=value;return x};
 const money=v=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(v)/100);
 const art=name=>/taco|birria/i.test(name)?'🌮':/hamburg/i.test(name)?'🍔':/pizza/i.test(name)?'🍕':/ensalada/i.test(name)?'🥗':/burrito/i.test(name)?'🌯':/pollo/i.test(name)?'🍗':/pozole/i.test(name)?'🍲':/torta/i.test(name)?'🥪':'🍽️';
 const messages={CATALOG_EXPIRED:'Este catálogo caducó. Regresa al chat y vuelve a buscar.',CART_CHANGED:'Tu carrito cambió. Actualiza para ver la selección actual.',ROLE_REQUIRED:'Selecciona primero el perfil cliente en el chat.',AUTH_EXPIRED:'Vuelve a abrir el catálogo desde Telegram.',ORIGIN_DENIED:'No se pudo verificar el origen de esta pantalla.',CONFIRMED_REVIEW_REQUIRED:'Revisa de nuevo el carrito antes de confirmar.',INVALID_REQUEST:'No se pudo validar esa selección.'};
 window.TalaCatalog={async mount({root,status,tg,key,quantity=1,openAccount}){
  let data=null,busy=false,alive=true,notice='',quantities=new Map();
  root.replaceChildren();
  const message=el('p','catalog-notice','Cargando opciones…');
  const screen=el('div');root.append(message,screen);
  const setNotice=t=>{notice=t;message.textContent=t};
  const request=async(action,extra={})=>{
   if(busy||!alive||!root.contains(screen))return;
   busy=true;for(const b of screen.querySelectorAll('button'))b.disabled=true;
   try{
    const response=await fetch('/telegram/api/catalog',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({initData:tg.initData,action,key,...extra})});
    const result=await response.json();if(!response.ok)throw Error(messages[result.error]||'No se pudo actualizar. Intenta de nuevo.');
    if(!root.contains(screen))return;
    if(result.expired){screen.replaceChildren();setNotice(messages.CATALOG_EXPIRED);alive=false;return;}
    data=result;setNotice(result.message||'Elige lo que más se te antoje.');
   }catch(e){setNotice(e.message||'No pudimos cargar el catálogo.');}
   finally{busy=false;if(alive&&root.contains(screen))render();}
  };
  function render(){
   screen.replaceChildren();
   if(!data){const retry=el('button','catalog-primary','Actualizar catálogo');retry.onclick=()=>request('view');screen.append(retry);return}
   const top=el('div','catalog-top');top.append(el('strong','',data.offers.length+' opciones'),el('span','food-meta','Para recoger · MXN'));screen.append(top);
   const grid=el('div','catalog-grid');
   for(const o of data.offers){
    const card=el('article','food-card'),picture=el('div','food-art',art(o.name));picture.setAttribute('aria-label','Ilustración de '+o.name);
    const body=el('div','food-body');body.append(el('p','food-meta','Opción '+o.index),el('h2','',o.name),el('p','food-meta',o.restaurant+' · '+o.label),el('p','food-price',money(o.priceMinor)));
    const max=Math.min(10,o.maxQuantity),start=Math.max(1,Math.min(max,quantities.get(o.index)??quantity));
    let qty=start;
    const control=el('div','food-qty'),minus=el('button','','−'),count=el('strong','',String(qty)),plus=el('button','','+');
    const add=el('button','food-add',o.compatible?'Agregar · '+money(Number(o.priceMinor)*qty):'Otro restaurante');
    const sync=()=>{count.textContent=String(qty);quantities.set(o.index,qty);minus.disabled=qty<=1||!o.compatible;plus.disabled=qty>=max||!o.compatible;add.disabled=!o.compatible||max<1;add.textContent=o.compatible?'Agregar · '+money(Number(o.priceMinor)*qty):'Otro restaurante'};
    minus.setAttribute('aria-label','Reducir cantidad');plus.setAttribute('aria-label','Aumentar cantidad');minus.onclick=()=>{qty=Math.max(1,qty-1);sync()};plus.onclick=()=>{qty=Math.min(max,qty+1);sync()};
    add.onclick=()=>request('add',{index:o.index,quantity:qty,revision:data.revision});control.append(minus,count,plus);body.append(control,add);card.append(picture,body);grid.append(card);sync();
   }
   screen.append(grid);
   const cart=el('section','catalog-cart');cart.append(el('h2','','Mi carrito'));
   if(!data.cart.length)cart.append(el('p','muted','Todavía no has agregado productos.'));
   else{
    let subtotal=0;
    data.cart.forEach((l,i)=>{subtotal+=Number(l.priceMinor)*l.quantity;const row=el('div','catalog-cart-line'),details=el('div');details.append(el('p','',l.quantity+' × '+l.name),el('p','food-meta',money(Number(l.priceMinor)*l.quantity)));const remove=el('button','','Quitar');remove.onclick=()=>request('remove',{index:i+1,revision:data.revision});row.append(details,remove);cart.append(row)});
    cart.append(el('p','food-meta','Productos: '+money(subtotal)+' · El servicio se calcula al revisar.'));
    if(data.review){cart.append(el('strong','', 'Total: '+money(data.review.totalMinor)));const b=el('button','catalog-primary',data.review.status==='confirmed'?'Continuar al pago de prueba':'Confirmar pedido');b.onclick=()=>data.review.status==='confirmed'?openAccount():request('confirm',{reviewId:data.review.id,revision:data.revision});cart.append(b)}
    else{const b=el('button','catalog-primary','Revisar pedido');b.onclick=()=>request('review',{revision:data.revision});cart.append(b)}
   }
   const refresh=el('button','','Actualizar');refresh.onclick=()=>request('view');cart.append(refresh);screen.append(cart);
  }
  status.textContent='Catálogo privado · Sin cargos reales';
  await request('view');
 }};
}
export const catalogBrowserScript='('+catalogClient.toString()+')();';
