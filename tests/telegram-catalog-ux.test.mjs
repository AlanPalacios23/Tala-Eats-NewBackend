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
