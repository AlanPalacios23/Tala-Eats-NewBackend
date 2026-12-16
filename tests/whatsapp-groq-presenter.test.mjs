import test from 'node:test';
import assert from 'node:assert/strict';
import {safeQuestion,personalizeSearchReply,createGroqPresenter} from '../src/modules/whatsapp/groq-presenter.ts';
const base={type:'text',body:'Encontré estas opciones del catálogo DEMO:\n1. Tacos DEMO · $65.00 MXN\n¿Cuál se te antoja? Por ejemplo: quiero dos del primero.'};
test('generated questions cannot change trusted catalogue facts, buttons or prices',()=>{
 assert.equal(safeQuestion('¿Cuál de estas opciones te gusta más?'),'¿Cuál de estas opciones te gusta más?');
 for(const q of ['Tacos gratis','¿Quieres pagar $10?','¿Cuál te gusta? ¡Paga aquí!','¿Qué tarjeta quieres?','¿Cuál cuesta menos?'])assert.equal(personalizeSearchReply(base,q),base);
 const r=personalizeSearchReply(base,'¿Cuál de estas opciones te gusta más?');
 assert.ok(r.body.startsWith('Encontré estas opciones del catálogo DEMO:\n1. Tacos DEMO · $65.00 MXN\n'));
 assert.match(r.body,/Cuál de estas opciones te gusta más/);
 const button={type:'buttons',body:'Confirma',buttons:[{id:'food.catalog',title:'Ver restaurantes'}]};
 assert.equal(personalizeSearchReply(button,'¿Cuál de estas opciones te gusta más?'),button);
});
test('provider sees no catalogue details, fails closed and is disabled without approval',async()=>{
 const keys=['NODE_ENV','CORE_V2_INTEGRATION_RUNTIME','CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED','TALA_WHATSAPP_GROQ_APPROVAL'],old=keys.map(k=>process.env[k]);
 let calls=0,question='¿Cuál de estas opciones te gusta más?';
 const present=createGroqPresenter('gsk_synthetic_key_not_real_12345',async(url,o)=>{
  calls++;assert.equal(url,'https://api.groq.com/openai/v1/chat/completions');assert.ok(!o.body.includes('$65'));assert.ok(!o.body.includes('Tacos DEMO'));assert.equal(JSON.parse(o.body).model,'openai/gpt-oss-20b');
  return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:question}}]}));
 });
 try{delete process.env.TALA_WHATSAPP_GROQ_APPROVAL;assert.equal(await present(base),base);assert.equal(calls,0);
 keys.forEach((k,i)=>process.env[k]=['test','isolated-lab','false','I_APPROVE_GROQ_SYNTHETIC_TEST_TEXT_ONLY'][i]);
 assert.notEqual(await present(base),base);question='precio inventado';assert.equal(await present(base),base);assert.equal(calls,2);
 }finally{keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];});}
});
