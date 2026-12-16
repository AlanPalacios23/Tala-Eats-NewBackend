import test from 'node:test';
import assert from 'node:assert/strict';
import {createCreceLabClient} from '../src/crece-client-lab.js';
import {IntegrationError} from '../src/events.js';
test('Crece client never accepts public URLs, credentials, queries or ambiguous origins',()=>{
 for(const origin of ['https://example.com','http://localhost:1234',
  'http://127.0.0.1:1234/path','http://127.0.0.1:1234?x=1',
  'http://user:pass@127.0.0.1:1234','http://127.0.0.1',
  'http://127.0.0.1:1234@evil.example','http://127.0.0.1:1234/']){
  assert.throws(()=>createCreceLabClient(origin),
   e=>e instanceof IntegrationError&&e.code==='M11_CRECE_CLIENT_ORIGIN_INVALID');
 }
 assert.doesNotThrow(()=>createCreceLabClient('http://127.0.0.1:1234'));
});
test('Crece client denies production before any network request',async()=>{
 const original=process.env.NODE_ENV;
 try{
  process.env.NODE_ENV='production';
  const client=createCreceLabClient('http://127.0.0.1:1234');
  await assert.rejects(client.call('listMyAssistance','a'.repeat(43),{storeId:'not-used'}),
   e=>e instanceof IntegrationError&&e.code==='M11_CRECE_COMMERCIAL_DISABLED');
 }finally{
  if(original===undefined)delete process.env.NODE_ENV;
  else process.env.NODE_ENV=original;
 }
});
