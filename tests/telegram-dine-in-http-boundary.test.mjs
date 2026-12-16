import test from 'node:test';import assert from 'node:assert/strict';
import {classifyDineInPublicRoute as route,validDineInPorts,nativeDeliveryMaintenanceRequested,nativeDeliveryRecoveryRequested} from '../modules/integration/adapters/dine-in-http-boundary.mjs';
test('public listener admits only exact TEST webhook and static return routes',()=>{
 assert.equal(route('POST','/stripe/test/mesa'),'webhook');assert.equal(route('GET','/checkout/resultado?session_id=cs_test_fixture123'),'result');assert.equal(route('GET','/checkout/cancelado'),'cancelled');
 for(const target of ['/mesa/personal','/mesa/personal.js','/%6desa/personal','//mesa/personal','/checkout/../mesa/personal','/stripe/test/mesa?x=1','/checkout/resultado?session_id=cs_live_example','/checkout/resultado?session_id=cs_test_fixture123&next=/mesa/personal','http://127.0.0.1/mesa/personal'])for(const method of ['GET','POST','OPTIONS','HEAD'])assert.equal(route(method,target),null);
 assert.equal(route('GET','/stripe/test/mesa'),null);assert.equal(route('POST','/checkout/resultado'),null);
});
test('staff and public listeners cannot share port or collide with protected PG or Mini App ports',()=>{
 assert.equal(validDineInPorts(18289,18290,18288),true);for(const ports of [[18289,18289,18288],[18289,18288,18288],[15445,18290,18288],[18289,15465,18288],[18289,NaN,18288]])assert.equal(validDineInPorts(...ports),false);
});

test('native delivery maintenance is opt-in, isolated, requires settlement and every compensation approval',()=>{
 assert.equal(nativeDeliveryMaintenanceRequested({},false),false);
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY',TALA_FOOD_DELIVERY_LOCAL_MAINTENANCE_APPROVAL:'I_APPROVE_ISOLATED_FOOD_DELIVERY_LOCAL_MAINTENANCE_ONLY',TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_NONISSUANCE_ONLY',TALA_HOSTED_NATIVE_DELIVERY_PREORDER_EXPIRY_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_PREORDER_EXPIRY_ONLY',TALA_DISTANCE_TARIFF_APPROVAL:'I_APPROVE_SYNTHETIC_DISTANCE_TARIFF_ONLY'};
 assert.equal(nativeDeliveryMaintenanceRequested(env,true),true);
 assert.throws(()=>nativeDeliveryMaintenanceRequested(env,false),/MAINTENANCE_DISABLED/);
 for(const key of Object.keys(env)){
  const bad={...env,[key]:'invalid'};
  assert.throws(()=>nativeDeliveryMaintenanceRequested(bad,true),/MAINTENANCE_DISABLED/);
  if(key!=='TALA_FOOD_DELIVERY_LOCAL_MAINTENANCE_APPROVAL'){delete bad[key];assert.throws(()=>nativeDeliveryMaintenanceRequested(bad,true),/MAINTENANCE_DISABLED/);}
 }
 assert.equal(route('POST','/delivery/maintenance'),null);
});

test('native delivery recovery cannot start without terminal, inbox and local maintenance approvals',()=>{
 const env={NODE_ENV:'test',CORE_V2_INTEGRATION_RUNTIME:'isolated-lab',CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED:'false',CORE_V2_INTEGRATION_LIVE_PAYMENTS_ENABLED:'false',CORE_V2_INTEGRATION_PAYOUTS_ENABLED:'false',TALA_WORKER_LOOP_APPROVAL:'I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY',TALA_FOOD_DELIVERY_LOCAL_MAINTENANCE_APPROVAL:'I_APPROVE_ISOLATED_FOOD_DELIVERY_LOCAL_MAINTENANCE_ONLY',TALA_HOSTED_NATIVE_DELIVERY_NONISSUANCE_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_NONISSUANCE_ONLY',TALA_HOSTED_NATIVE_DELIVERY_PREORDER_EXPIRY_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_PREORDER_EXPIRY_ONLY',TALA_DISTANCE_TARIFF_APPROVAL:'I_APPROVE_SYNTHETIC_DISTANCE_TARIFF_ONLY',TALA_HOSTED_NATIVE_DELIVERY_RECOVERY_WORKER_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_RECOVERY_ONLY',TALA_HOSTED_NATIVE_DELIVERY_DURABLE_INBOX_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_DURABLE_INBOX_ONLY',TALA_HOSTED_NATIVE_DELIVERY_TERMINAL_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_TERMINAL_ONLY',TALA_HOSTED_NATIVE_DELIVERY_RESERVATION_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_RESERVATION_ONLY',TALA_HOSTED_NATIVE_DELIVERY_PLAN_APPROVAL:'I_APPROVE_ISOLATED_NATIVE_DELIVERY_PLAN_ONLY',TALA_HOSTED_RECONCILIATION_APPROVAL:'I_APPROVE_SIGNED_HOSTED_TEST_RECONCILIATION_ONLY',TALA_DINE_IN_DURABLE_INBOX_APPROVAL:'I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY'};
 assert.equal(nativeDeliveryRecoveryRequested({},false),false);
 assert.equal(nativeDeliveryRecoveryRequested(env,true),true);
 assert.throws(()=>nativeDeliveryRecoveryRequested(env,false),/RECOVERY_DISABLED/);
 for(const key of Object.keys(env))assert.throws(()=>nativeDeliveryRecoveryRequested({...env,[key]:'invalid'},true),/DISABLED/);
});

test('RC1 public table boundary rejects alternate encodings, methods and unsafe return identifiers',()=>{
 const targets=['/mesa/personal','/mesa/personal?role=admin','/mesa/personal/','/mesa/%70ersonal','/mesa%2fpersonal','/mesa%252fpersonal','/mesa/personal%00','/checkout/resultado?session_id=cs_test_fixture123&session_id=cs_test_fixture456','/checkout/resultado?session_id=cs_test_fixture123%26next%3D%2Fmesa','/checkout/resultado?session_id=cs_live_fixture123','/checkout/resultado?session_id=cs_test_short','/checkout/cancelado?next=/mesa/personal','/stripe/test/mesa/','/stripe/test/mesa?ignored=1','/stripe/test/%6desa','/stripe/test/mesa#fragment','/stripe/test/mesa%00','/admin-lab/','/telegram/api/operator','/checkout/resultado?session_id=cs_test_'+('x'.repeat(257))];
 for(const target of targets)for(const method of ['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])assert.equal(route(method,target),null,method+' '+target);
 for(const method of ['PUT','PATCH','DELETE','HEAD','OPTIONS'])for(const target of ['/stripe/test/mesa','/checkout/resultado','/checkout/cancelado'])assert.equal(route(method,target),null);
 assert.equal(route('POST','/stripe/test/mesa'),'webhook');assert.equal(route('GET','/checkout/resultado?session_id=cs_test_fixture123'),'result');
});
