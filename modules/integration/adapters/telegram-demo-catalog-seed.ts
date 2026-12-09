import {randomUUID,randomBytes} from 'node:crypto';
import pg from 'pg';
import {hashPassword} from '../../../src/modules/orders/lab-auth.ts';
import {createStore,createBranch,setBranchHours,changeStoreStatus} from '../../restaurants/src/stores.js';
import {createProduct,createVariant} from '../../restaurants/src/catalog.js';
import {enableBranchInventory,adjustBranchStock} from '../../restaurants/src/branch-stock.js';
import {linkM6VariantToM1Catalog,previewLinkedM6M1Pickup,type CatalogLabConfig} from './catalog-checkout-lab.js';

const menu=[
 ['Tacos al pastor','Tacos de asada','Tacos de birria','Quesadilla','Torta ahogada','Burrito de pollo','Hamburguesa','Pizza individual','Pozole rojo','Ensalada de pollo'],
 ['Tacos','Tortas','Burritos','Quesadillas','Hamburguesas','Pizza','Pozole','Birria','Pollo','Ensaladas']
] as const;
export async function seedTelegramDemoCatalog(env:NodeJS.ProcessEnv){
 if(env.NODE_ENV!=='test'||env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||env.TALA_TELEGRAM_SEED_APPROVAL!=='I_APPROVE_DISPOSABLE_TELEGRAM_CATALOG_SEED')throw Error('TELEGRAM_SEED_DISABLED');
 const pools:pg.Pool[]=[];
 async function pool(raw:string|undefined,name:string){
  const u=new URL(raw??'');if(u.protocol!=='postgresql:'||u.hostname!=='127.0.0.1'||!u.port||u.pathname!=='/'+name||u.search||u.hash||!u.username||!u.password)throw Error('TELEGRAM_SEED_DB_INVALID');
  const p=new pg.Pool({connectionString:u.href,max:2,connectionTimeoutMillis:3000,statement_timeout:15000});pools.push(p);
  const d=(await p.query<{name:string;local:boolean}>("SELECT current_database() AS name,inet_server_addr()=inet '127.0.0.1' AS local")).rows[0];
  if(d?.name!==name||d.local!==true)throw Error('TELEGRAM_SEED_DB_INVALID');return p;
 }
 try{
  const restaurantsPool=await pool(env.TELEGRAM_CATALOG_DB_URL,'tala_restaurants_v2_test');
  const ordersPool=await pool(env.TELEGRAM_ORDERS_QUOTE_DB_URL,'tala_core_v2_test');
  const integrationPool=await pool(env.TELEGRAM_INTEGRATION_QUOTE_DB_URL,'tala_integration_v2_test');
  const usersPool=await pool(env.TELEGRAM_SEED_USERS_DB_URL,'tala_users_v2_test');
  const config:CatalogLabConfig={restaurantsPool,ordersPool,integrationPool,usersPool,usersPasswordPepper:randomBytes(32)};
  // A dedicated empty database is mandatory. Never mix seed data with existing restaurants.
  const lock=await integrationPool.connect();
  try{
   const l=await lock.query("SELECT pg_try_advisory_lock(hashtextextended('telegram-demo-catalog-seed',9201)) AS ok");
   if(l.rows[0]?.ok!==true)throw Error('TELEGRAM_SEED_BUSY');
   for(const [p,sql] of [[restaurantsPool,'SELECT 1 FROM tala_restaurants_v2.stores LIMIT 1'],[ordersPool,'SELECT 1 FROM tala_core_v2.restaurants LIMIT 1'],[integrationPool,'SELECT 1 FROM tala_integration_v2.variant_catalog_links LIMIT 1']] as const){
    if((await p.query(sql)).rowCount)throw Error('TELEGRAM_SEED_NOT_EMPTY');
   }
   const actor={actorId:randomUUID()};
   const merchant=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES('telegram-demo-merchant@example.test','Restaurante DEMO',$1,'merchant') RETURNING id",[await hashPassword(randomBytes(32).toString('base64url'))])).rows[0]!.id;
   const driver=(await ordersPool.query<{id:string}>("INSERT INTO tala_core_v2.accounts(email,display_name,password_hash,role) VALUES('telegram-demo-driver@example.test','Repartidor DEMO',$1,'driver') RETURNING id",[await hashPassword(randomBytes(32).toString('base64url'))])).rows[0]!.id;
   await ordersPool.query('INSERT INTO tala_core_v2.driver_profiles(account_id,approved) VALUES($1::uuid,true)',[driver]);
   let products=0;
   for(let i=0;i<10;i++){
    const name='Restaurante DEMO '+String(i+1).padStart(2,'0');
    const store=await createStore(restaurantsPool,actor,{operationId:randomUUID(),slug:'telegram-demo-'+String(i+1).padStart(2,'0'),name,kind:'restaurant'});
    const branch=await createBranch(restaurantsPool,actor,{storeId:store.id,operationId:randomUUID(),name:'Sucursal DEMO',address:'Domicilio ficticio '+(i+1)+', Tala',city:'tala',pickupEnabled:true,deliveryEnabled:false});
    await setBranchHours(restaurantsPool,actor,{storeId:store.id,branchId:branch.id,expectedVersion:1,days:Array.from({length:7},(_,weekday)=>({weekday,closed:false,openMinute:0,closeMinute:1440}))});
    const m1=(await ordersPool.query<{id:string}>('INSERT INTO tala_core_v2.restaurants(name,is_open) VALUES($1,true) RETURNING id',[name])).rows[0]!.id;
    await ordersPool.query('INSERT INTO tala_core_v2.restaurant_memberships(restaurant_id,member_id,is_active) VALUES($1::uuid,$2::uuid,true)',[m1,merchant]);
    const variants:{variantId:string;productId:string;priceCents:number}[]=[];
    for(let j=0;j<10;j++){
     const productName=menu[0][j]!,priceCents=4500+j*1000+i*100,stock=50;
     const product=await createProduct(restaurantsPool,actor,{storeId:store.id,operationId:randomUUID(),name:productName,category:menu[1][j]!});
     const variant=await createVariant(restaurantsPool,actor,{storeId:store.id,productId:product.id,operationId:randomUUID(),label:'Orden',weightGrams:300,priceCents,stockQuantity:0,trackStock:true});
     await enableBranchInventory(restaurantsPool,actor,{storeId:store.id,variantId:variant.id,expectedVersion:1});
     await adjustBranchStock(restaurantsPool,actor,{storeId:store.id,branchId:branch.id,variantId:variant.id,operationId:randomUUID(),delta:stock,reason:'restock'});
     const m1Product=(await ordersPool.query<{id:string}>('INSERT INTO tala_core_v2.catalog_products(restaurant_id,name,price_minor,stock,is_available) VALUES($1::uuid,$2,$3,$4,true) RETURNING id',[m1,productName+' — Orden',priceCents,stock])).rows[0]!.id;
     variants.push({variantId:variant.id,productId:m1Product,priceCents});
    }
    await changeStoreStatus(restaurantsPool,actor,{storeId:store.id,expectedVersion:1,status:'ready'});
    for(const v of variants){
     await linkM6VariantToM1Catalog(config,{authenticated:true,canLinkCatalog:true},{storeId:store.id,branchId:branch.id,variantId:v.variantId,m1RestaurantId:m1,m1ProductId:v.productId});
     const quote=await previewLinkedM6M1Pickup(config,{storeId:store.id,branchId:branch.id,lines:[{variantId:v.variantId,quantity:1,expectedVariantVersion:2}]});
     if(quote.quote.itemsMinor!==String(v.priceCents))throw Error('TELEGRAM_SEED_QUOTE_MISMATCH');
     products++;
    }
   }
   return {restaurants:10,products};
  }finally{await lock.query("SELECT pg_advisory_unlock(hashtextextended('telegram-demo-catalog-seed',9201))").catch(()=>{});lock.release();}
 }finally{await Promise.allSettled(pools.map(p=>p.end()));}
}
