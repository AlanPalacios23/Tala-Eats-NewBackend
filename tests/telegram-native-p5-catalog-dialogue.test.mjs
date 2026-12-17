import test from 'node:test';
import assert from 'node:assert/strict';
import {foodDiscoveryMessage,tableDiscoveryMessage,nativePickupGuidance} from '../src/modules/telegram/native-catalog-dialogue.mjs';
import {nativeFoodDiscoveryReply} from '../src/modules/telegram/native-food-discovery.mjs';
const offer={storeId:'00000000-0000-4000-8000-000000000001',branchId:'00000000-0000-4000-8000-000000000002',variantId:'00000000-0000-4000-8000-000000000003',name:'Tacos',label:'Orden',storeName:'Restaurante LAB',branchName:'Centro',priceMinor:'10000',version:1,tracked:true,stock:10};
test('P5.2 real native discovery uses one selection instruction and preserves exact budget and delivery boundaries',async()=>{
 const basket={catalogCart:[]};
 const port={search:async()=>[offer],read:async()=>offer,present:async()=>({description:'Ficha LAB'})};
 const r=await nativeFoodDiscoveryReply('Ando con antojo de tacos para dos personas con 300 pesos',basket,port,'delivery');
 assert.equal(r.menuCards.length,1);assert.match(r.text,/Encontré una opción vigente/);
 assert.match(r.text,/Presupuesto: \$300\.00 MXN/);assert.match(r.text,/2 unidad\(es\), con servicio/);
 assert.match(r.text,/ni envío o propina/);assert.match(r.text,/total a domicilio se verifica al cotizar/);
 assert.equal(r.text.match(/No agregué productos/g).length,1);assert.equal(r.text.match(/Dime «agrega/g).length,1);
 assert.deepEqual(basket.catalogCart,[]);
});
test('P5.2 presentation failure is not transformed into successful discovery',async()=>{
 const basket={catalogCart:[]},p={search:async()=>[offer],read:async()=>({...offer,version:2}),present:async()=>({description:'Ficha LAB'})};
 const r=await nativeFoodDiscoveryReply('Ando con antojo de tacos para dos personas con 300 pesos',basket,p,'pickup');
 assert.match(r.text,/No pude verificar las opciones vigentes/);assert.doesNotMatch(r.text,/Encontré|Dime «agrega/);
 assert.equal(basket.catalogChoices,undefined);assert.deepEqual(basket.catalogCart,[]);
});
test('P5.2 text fallback retains prices and explicit instructions; table pagination and estimates stay visible',()=>{
 const original={text:'1. Tacos · $100.00 MXN por unidad'},intent={quantity:2,budgetMinor:30000,p3Economic:true};
 const text=foodDiscoveryMessage(original,original,intent,'pickup');
 assert.match(text,/\$100\.00 MXN por unidad/);assert.match(text,/no es una búsqueda de todo el mercado/);
 assert.match(text,/Presupuesto: \$300\.00/);assert.match(text,/No agregué productos/);
 const table=tableDiscoveryMessage({count:2,quantity:3,budgetMinor:40000,hasNext:true,canSelect:true});
 assert.match(table,/una unidad por comensal/);assert.match(table,/Presupuesto: \$400\.00/);assert.match(table,/más opciones/);
 assert.match(table,/No se agregó nada al carrito/);
 assert.doesNotMatch(tableDiscoveryMessage({count:0,quantity:1,budgetMinor:null,hasNext:false,canSelect:false}),/Elige un producto/);
});
test('P5.2 removes only duplicated visual guidance; nonvisual receipt and confirmation guidance stay intact',()=>{
 const text='Dime «agrega 2 opción 1». No agregué productos.';
 assert.equal(nativePickupGuidance({menuCards:[{}]},text),text);
 const review='Cotización M6/M1 conciliada',next='\nPuedes decir «sí, confirmo»';
 assert.equal(nativePickupGuidance({text:review},review,next),review+next+'\n\nPuedes elegir por número, pedir una cantidad o escribir «Mi carrito». No hay reserva ni pago.');
});
