import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {catalogBrowserScript} from '../src/modules/telegram/catalog-browser.mjs';

class Element {
 constructor(tag){this.tag=tag;this.children=[];this.textContent='';this.attributes={};}
 append(...children){this.children.push(...children);}
 replaceChildren(...children){this.children=children;}
 setAttribute(key,value){this.attributes[key]=value;}
 contains(node){return this===node||this.children.some(c=>c.contains(node));}
 all(){return [this,...this.children.flatMap(c=>c.all())];}
 querySelectorAll(selector){return this.all().filter(e=>e.tag===selector);}
}

test('catalog search replaces previous results and keeps zero-stock controls safe',async()=>{
 const root=new Element('root'),status=new Element('p'),calls=[],window={};
 const offer={index:1,name:'Taco de prueba',restaurant:'DEMO',branch:'Centro',label:'Tacos',priceMinor:2500,maxQuantity:10,compatible:true};
 const cart=[{name:'Taco guardado',restaurant:'DEMO',quantity:1,priceMinor:2500}];
 const response=(key,offers,message)=>({ok:true,json:async()=>({key,revision:'revision',offers,cart,message})});
 const fetch=async(_url,opts)=>{
  const payload=JSON.parse(opts.body);calls.push(payload);
  if(payload.action==='view')return response('tacos',[offer]);
  if(payload.query==='pizza')return response('cart',[],'No encontré ese platillo.');
  if(payload.query==='tacos')return response('tacos',[{...offer,maxQuantity:0}]);
  throw Error('Unexpected request');
 };
 runInNewContext(catalogBrowserScript,{window,document:{createElement:tag=>new Element(tag)},fetch,AbortController,setTimeout:()=>1,clearTimeout:()=>{},Intl});
 await window.TalaCatalog.mount({root,status,tg:{initData:'fixture'},key:'tacos',openAccount:()=>{}});
 const find=t=>root.all().find(e=>e.textContent===t);
 const search=async query=>{
  const input=root.all().find(e=>e.tag==='input');input.value=query;input.oninput();
  root.all().find(e=>e.tag==='form').onsubmit({preventDefault(){}});
  // Fetch and JSON parsing both resolve as promises; allow render to finish.
  await new Promise(resolve=>setImmediate(resolve));
 };
 assert.ok(find('DEMO · Centro · Tacos'));
 await search('pizza');
 assert.equal(find('Taco de prueba'),undefined);
 assert.ok(find('No encontré ese platillo.'));
 assert.ok(find('Busca un platillo para descubrir más opciones.'));
 assert.ok(find('1 × Taco guardado'));
 await search('tacos');
 const add=root.all().find(e=>e.className==='food-add');
 assert.equal(add.disabled,true);assert.equal(add.textContent,'Límite alcanzado');
 assert.equal(find('−').disabled,true);assert.equal(find('+').disabled,true);
 await add.onclick();
 assert.deepEqual(calls.map(x=>x.action),['view','search','search']);
 assert.equal(calls[2].key,'cart');
});


test('modifier card requests an explicit read-only quote, never adds a customized item',async()=>{
 const root=new Element('root'),status=new Element('p'),calls=[],window={};
 const offer={index:1,name:'Taco de prueba',restaurant:'DEMO',branch:'Centro',label:'Orden',priceMinor:'3500',maxQuantity:4,compatible:true,modifier:{schemaDigest:'a'.repeat(64),groups:[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'0'}]}],previewOnly:true}};
 const fetch=async(_url,opts)=>{const p=JSON.parse(opts.body);calls.push(p);return {ok:true,json:async()=>({key:'tacos',revision:'revision',offers:[offer],cart:[],...(p.action==='modifierQuote'?{modifierQuote:{index:1,quantity:1,labels:['Salsa: Verde'],itemsMinor:'3500',serviceFeeMinor:'245',totalMinor:'3745'}}:{})})}};
 runInNewContext(catalogBrowserScript,{window,document:{createElement:tag=>new Element(tag)},fetch,AbortController,setTimeout:()=>1,clearTimeout:()=>{},Intl});
 await window.TalaCatalog.mount({root,status,tg:{initData:'fixture'},key:'tacos',openAccount:()=>{}});
 const find=t=>root.all().find(e=>e.textContent===t);
 const add=find('Solo cotización de prueba');assert.equal(add.disabled,true);await add.onclick();assert.equal(calls.length,1);
 const quote=find('Cotizar personalización');await quote.onclick();assert.equal(calls.length,1);
 root.all().find(e=>e.type==='radio').checked=true;await quote.onclick();
 assert.deepEqual(calls.map(p=>p.action),['view','modifierQuote']);assert.deepEqual(calls[1].selections,[{groupId:'salsa',optionIds:['verde']}]);assert.ok(find('Cotización de prueba'));assert.ok(find('Total: $37.45'));
});


test('opt-in custom checkout visibly reviews, confirms, and simulates without sending client prices',async()=>{
 const root=new Element('root'),status=new Element('p'),calls=[],window={};
 const offer={index:1,name:'Taco especial',restaurant:'DEMO',branch:'Centro',label:'Orden',priceMinor:'3500',maxQuantity:4,compatible:true,modifier:{schemaDigest:'a'.repeat(64),groups:[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'especial',title:'Especial',extraMinor:'500'}]}],previewOnly:true}};
 const review={fingerprint:'b'.repeat(64),signature:'c'.repeat(64),expires:Date.now()+300000},evidenceId='11111111-1111-4111-8111-111111111111',orderId='22222222-2222-4222-8222-222222222222';
 const fetch=async(_url,opts)=>{const p=JSON.parse(opts.body);calls.push(p);const base={key:'tacos',revision:'revision',offers:[offer],cart:[],customCheckoutEnabled:true};return {ok:true,json:async()=>({...base,...(p.action==='customQuote'?{customQuote:{review,lines:[{name:'Taco especial',quantity:1,labels:['Salsa: Especial']}],itemsMinor:'4000',serviceFeeMinor:'280',discountMinor:'400',totalMinor:'3880'}}:p.action==='customConfirm'?{customConfirmation:{evidenceId,totalMinor:'3880'}}:p.action==='customSimulate'?{customReceipt:{orderId,totalMinor:'3880'}}:{})})}};
 runInNewContext(catalogBrowserScript,{window,document:{createElement:tag=>new Element(tag)},fetch,AbortController,setTimeout:()=>1,clearTimeout:()=>{},Intl});
 await window.TalaCatalog.mount({root,status,tg:{initData:'fixture'},key:'tacos',openAccount:()=>{}});
 const find=t=>root.all().find(e=>e.textContent===t);
 root.all().find(e=>e.type==='radio').checked=true;root.all().find(e=>e.placeholder==='Cupón (opcional)').value='LAB10';
 await find('Revisar pedido personalizado').onclick();assert.ok(find('Total: $38.80'));assert.ok(find('Descuento: −$4.00'));
 await find('Confirmar pedido personalizado').onclick();assert.ok(find('Confirmación guardada'));
 await find('Simular pago').onclick();assert.ok(find('Pedido de prueba recibido'));assert.ok(find('Referencia: '+orderId));
 assert.deepEqual(calls.map(p=>p.action),['view','customQuote','customConfirm','customSimulate']);assert.equal(calls[1].couponCode,'LAB10');assert.equal(calls[3].evidenceId,evidenceId);assert.deepEqual(calls[3].review,review);assert.ok(calls.every(p=>!('totalMinor' in p)&&!('priceMinor' in p)));
});


test('multi-product visual selection sends a single canonical review without prices',async()=>{
 const root=new Element('root'),status=new Element('p'),calls=[],window={};
 const group={id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'0'}]};
 const offers=[{index:1,name:'Taco especial',restaurant:'DEMO',branch:'Centro',label:'Orden',priceMinor:'3500',maxQuantity:4,compatible:true,modifier:{schemaDigest:'a'.repeat(64),groups:[group],previewOnly:true}},{index:2,name:'Agua fresca',restaurant:'DEMO',branch:'Centro',label:'Vaso',priceMinor:'1500',maxQuantity:4,compatible:true,plainSchemaDigest:'b'.repeat(64)}];
 const review={fingerprint:'c'.repeat(64),signature:'d'.repeat(64),expires:Date.now()+300000},saved=[];
 const fetch=async(_url,opts)=>{const p=JSON.parse(opts.body);calls.push(p);if(p.action==='customStage')saved.push({index:saved.length+1,name:offers[p.index-1].name,quantity:p.quantity,labels:p.index===1?['Salsa: Verde']:[]});return {ok:true,json:async()=>({key:'tacos',revision:'revision',offers,cart:[],customBasket:saved.slice(),customCheckoutEnabled:true,...(p.action==='customQuote'?{customQuote:{review,lines:[{name:'Taco especial',quantity:1,labels:['Salsa: Verde']},{name:'Agua fresca',quantity:1,labels:[]}],itemsMinor:'5000',serviceFeeMinor:'350',discountMinor:'0',totalMinor:'5350'}}:{})})}};
 runInNewContext(catalogBrowserScript,{window,document:{createElement:tag=>new Element(tag)},fetch,AbortController,setTimeout:()=>1,clearTimeout:()=>{},Intl});
 await window.TalaCatalog.mount({root,status,tg:{initData:'fixture'},key:'tacos',openAccount:()=>{}});
 root.all().find(e=>e.type==='radio').checked=true;
 await root.all().filter(e=>e.textContent==='Guardar en selección')[0].onclick();
 await root.all().filter(e=>e.textContent==='Guardar en selección')[1].onclick();
 const find=t=>root.all().find(e=>e.textContent===t);
 assert.ok(find('Mi selección personalizada'));assert.ok(find('1 × Taco especial'));assert.ok(find('1 × Agua fresca'));
 await find('Revisar selección completa').onclick();
 assert.deepEqual(calls.map(p=>p.action),['view','customStage','customStage','customQuote']);assert.deepEqual(calls[1].selections,[{groupId:'salsa',optionIds:['verde']}]);assert.deepEqual(calls[2].selections,[]);assert.equal(calls[3].basket,true);assert.equal('lines' in calls[3],false);assert.ok(find('Total: $53.50'));
});

test('sponsored directory clearly labels advertising separately from organic restaurants',async()=>{
 const root=new Element('root'),status=new Element('p'),calls=[],window={};
 const sponsor={key:'a'.repeat(24),name:'Patrocinado DEMO',branch:'Centro',pickup:true,delivery:false},organic={key:'b'.repeat(24),name:'Orgánico DEMO',branch:'Centro',pickup:true,delivery:false};
 const fetch=async(_url,opts)=>{const p=JSON.parse(opts.body);calls.push(p);return {ok:true,json:async()=>({key:'cart',revision:'revision',offers:[],cart:[],directoryEnabled:true,...(p.action==='directory'?{restaurants:[organic],sponsored:[sponsor]}:{})})}};
 runInNewContext(catalogBrowserScript,{window,document:{createElement:tag=>new Element(tag)},fetch,AbortController,setTimeout:()=>1,clearTimeout:()=>{},Intl});
 await window.TalaCatalog.mount({root,status,tg:{initData:'fixture'},key:'cart',openAccount:()=>{}});
 const find=t=>root.all().find(e=>e.textContent===t);
 await find('Ver restaurantes').onclick();
 assert.ok(find('Restaurantes patrocinados'));assert.ok(find('Publicidad · Selección de prueba'));assert.ok(find('Patrocinado · Centro'));assert.ok(find('Restaurantes disponibles'));assert.ok(find('Orgánico DEMO'));
 const open=root.all().find(e=>e.attributes['aria-label']==='Ver menú patrocinado de Patrocinado DEMO');await open.onclick();assert.equal(calls.at(-1).restaurantKey,sponsor.key);
});


test('custom payment interruption or stale revision blocks further purchase in the current view and opens own order history',async()=>{
 for(const failure of ['network','CART_CHANGED','OPERATION_FAILED','RECOVERY_REQUIRED']){
  const root=new Element('root'),status=new Element('p'),calls=[],window={};let opened=0;
  const offer={index:1,name:'Taco especial',restaurant:'DEMO',branch:'Centro',label:'Orden',priceMinor:'3500',maxQuantity:4,compatible:true,modifier:{schemaDigest:'a'.repeat(64),groups:[{id:'salsa',title:'Salsa',min:1,max:1,options:[{id:'verde',title:'Verde',extraMinor:'0'}]}],previewOnly:true}};
  const review={fingerprint:'b'.repeat(64),signature:'c'.repeat(64),expires:Date.now()+300000},evidenceId='11111111-1111-4111-8111-111111111111';
  const fetch=async(_url,opts)=>{
   const p=JSON.parse(opts.body);calls.push(p);
   if(p.action==='customSimulate'){
    if(failure==='network')throw Error('connection lost after request');
    return {ok:false,status:409,json:async()=>({error:failure})};
   }
   const base={key:'tacos',revision:'revision',offers:[offer],cart:[],customCheckoutEnabled:true};
   return {ok:true,json:async()=>({...base,...(p.action==='customQuote'?{customQuote:{review,lines:[],itemsMinor:'3500',serviceFeeMinor:'245',discountMinor:'0',totalMinor:'3745'}}:p.action==='customConfirm'?{customConfirmation:{evidenceId,totalMinor:'3745'}}:{})})};
  };
  runInNewContext(catalogBrowserScript,{window,document:{createElement:tag=>new Element(tag)},fetch,AbortController,setTimeout:()=>1,clearTimeout:()=>{},Intl});
  await window.TalaCatalog.mount({root,status,tg:{initData:'fixture',close(){}},key:'tacos',openAccount:()=>{opened++}});
  const find=t=>root.all().find(e=>e.textContent===t);
  root.all().find(e=>e.type==='radio').checked=true;
  await find('Revisar pedido personalizado').onclick();
  await find('Confirmar pedido personalizado').onclick();
  const simulate=find('Simular pago').onclick;
  await simulate();assert.ok(find('Verifica tu pedido'));assert.equal(find('Simular pago'),undefined);
  await simulate();assert.equal(calls.filter(p=>p.action==='customSimulate').length,1);
  assert.deepEqual(calls.map(p=>p.action),['view','customQuote','customConfirm','customSimulate']);
  await find('Consultar mis pedidos').onclick();assert.equal(opened,1);
 }
});


test('UX03 sponsored tiles are two-column cards with no repeated menu buttons and only six placements',async()=>{
 const root=new Element('root'),status=new Element('p'),calls=[],window={};
 const sponsored=Array.from({length:8},(_,i)=>({key:String(i+1).repeat(24),name:'Restaurante '+(i+1),branch:'Centro',pickup:true,delivery:false,...(i===0?{photo:'data:image/png;base64,iVBORw0KGgo=',photoLabel:'Tacos'}:{})}));
 const fetch=async(_url,opts)=>{const p=JSON.parse(opts.body);calls.push(p);return {ok:true,json:async()=>({key:'cart',revision:'revision',offers:[],cart:[],directoryEnabled:true,...(p.action==='directory'?{restaurants:[],sponsored}:{})})}};
 runInNewContext(catalogBrowserScript,{window,document:{createElement:tag=>new Element(tag)},fetch,AbortController,setTimeout:()=>1,clearTimeout:()=>{},Intl});
 await window.TalaCatalog.mount({root,status,tg:{initData:'fixture'},key:'cart',openAccount:()=>{}});
 await root.all().find(e=>e.textContent==='Ver restaurantes').onclick();
 const grid=root.all().find(e=>e.className==='sponsor-grid');assert.ok(grid);assert.equal(grid.children.length,6);
 assert.ok(grid.children.every(e=>e.tag==='button'&&e.className==='restaurant-tile'&&!e.children.some(c=>c.tag==='button')));
 assert.ok(grid.all().some(e=>e.tag==='img'&&e.alt==='Fotografía de Tacos'));
 assert.ok(grid.all().some(e=>e.textContent==='Foto no disponible'));
 await grid.children[0].onclick();assert.equal(calls.at(-1).restaurantKey,sponsored[0].key);
});


test('UX04 product image opens details without adding, closing keeps explicit purchase controls hidden',async()=>{
 const root=new Element('root'),status=new Element('p'),calls=[],window={};
 const offer={index:1,name:'Tacos al pastor',restaurant:'Restaurante',branch:'Centro',label:'Orden',priceMinor:'6500',maxQuantity:4,compatible:true,description:'Descripción verificada',photo:'data:image/png;base64,iVBORw0KGgo='};
 const fetch=async(_url,opts)=>{const p=JSON.parse(opts.body);calls.push(p);return {ok:true,json:async()=>({key:'tacos',revision:'revision',offers:[offer],cart:p.action==='add'?[{name:offer.name,restaurant:offer.restaurant,quantity:p.quantity,priceMinor:offer.priceMinor}]:[]})}};
 runInNewContext(catalogBrowserScript,{window,document:{createElement:tag=>new Element(tag)},fetch,AbortController,setTimeout:()=>1,clearTimeout:()=>{},Intl});
 await window.TalaCatalog.mount({root,status,tg:{initData:'fixture'},key:'tacos',openAccount:()=>{}});
 const tile=root.all().find(e=>e.className==='food-photo-trigger'),panel=root.all().find(e=>e.className==='food-detail-panel');
 assert.equal(panel.hidden,true);assert.equal(tile.attributes['aria-expanded'],'false');
 assert.ok(tile.all().some(e=>e.tag==='img'));
 await tile.onclick();assert.equal(panel.hidden,false);assert.equal(tile.attributes['aria-expanded'],'true');assert.equal(calls.length,1);
 await tile.onclick();assert.equal(panel.hidden,true);assert.equal(calls.length,1);
 await tile.onclick();
 await panel.all().find(e=>e.className==='food-add').onclick();
 assert.deepEqual(calls.map(x=>x.action),['view','add']);assert.equal(calls[1].quantity,1);assert.equal(calls[1].revision,'revision');assert.equal('priceMinor' in calls[1],false);
});
