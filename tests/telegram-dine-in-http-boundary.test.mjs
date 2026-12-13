import test from 'node:test';import assert from 'node:assert/strict';
import {classifyDineInPublicRoute as route,validDineInPorts} from '../modules/integration/adapters/dine-in-http-boundary.mjs';
test('public listener admits only exact TEST webhook and static return routes',()=>{
 assert.equal(route('POST','/stripe/test/mesa'),'webhook');assert.equal(route('GET','/checkout/resultado?session_id=cs_test_fixture123'),'result');assert.equal(route('GET','/checkout/cancelado'),'cancelled');
 for(const target of ['/mesa/personal','/mesa/personal.js','/%6desa/personal','//mesa/personal','/checkout/../mesa/personal','/stripe/test/mesa?x=1','/checkout/resultado?session_id=cs_live_example','/checkout/resultado?session_id=cs_test_fixture123&next=/mesa/personal','http://127.0.0.1/mesa/personal'])for(const method of ['GET','POST','OPTIONS','HEAD'])assert.equal(route(method,target),null);
 assert.equal(route('GET','/stripe/test/mesa'),null);assert.equal(route('POST','/checkout/resultado'),null);
});
test('staff and public listeners cannot share port or collide with protected PG or Mini App ports',()=>{
 assert.equal(validDineInPorts(18289,18290,18288),true);for(const ports of [[18289,18289,18288],[18289,18288,18288],[15445,18290,18288],[18289,15465,18288],[18289,NaN,18288]])assert.equal(validDineInPorts(...ports),false);
});
