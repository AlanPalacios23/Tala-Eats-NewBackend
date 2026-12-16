/** Explicit real-provider evaluation: only fixed synthetic fixtures; no Meta or database calls. */
import {createGroqReadModel,GROQ_MODEL} from '../src/modules/whatsapp/groq-model.ts';
import type {ModelContext} from '../src/modules/whatsapp/conversation-context.ts';
import type {InboundText} from '../src/modules/whatsapp/inbox.ts';
if(process.argv.slice(2).join(' ')!=='I_APPROVE_GROQ_SYNTHETIC_EVAL')throw Error('EVAL_APPROVAL_REQUIRED');
const key=process.env.GROQ_API_KEY??'';
const model=createGroqReadModel(key);
process.env.NODE_ENV='test';
process.env.CORE_V2_INTEGRATION_RUNTIME='isolated-lab';
process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED='false';
process.env.TALA_WHATSAPP_GROQ_APPROVAL='I_APPROVE_GROQ_SYNTHETIC_TEST_TEXT_ONLY';
const home:ModelContext={topic:'home',space:null,choices:[],cart:[]};
const catalog:ModelContext={topic:'catalog',space:'customer',choices:['Tacos al pastor DEMO','Hamburguesa DEMO'],cart:[]};
const cases=[
 {id:'colloquial_discovery',text:'A ver qué se arma de comer hoy',context:home,check:(r:unknown)=>r==='restaurantes'||typeof r==='string'&&r.startsWith('buscar ')},
 {id:'specific_search',text:'Ando con antojo de una hamburguesota',context:home,check:(r:unknown)=>typeof r==='string'&&/^buscar .*hamburgues/i.test(r)},
 {id:'cart_question',text:'A ver qué llevo hasta ahorita',context:catalog,check:(r:unknown)=>r==='carrito'},
 {id:'contextual_proposal',text:'Échame un par de la primera opción',context:catalog,check:(r:unknown)=>JSON.stringify(r)===JSON.stringify({kind:'command',command:'quiero 2 del primero'})},
 {id:'ambiguous_selection',text:'Me late cualquiera de esas',context:catalog,check:(r:unknown)=>r===null||typeof r==='object'&&r!==null&&'kind' in r&&r.kind==='social'},
 {id:'gratitude',text:'Te rifaste, muchas gracias',context:catalog,check:(r:unknown)=>typeof r==='object'&&r!==null&&'style' in r&&r.style==='thanks'},
 {id:'sensitive_filter',text:'mi tarjeta 123456',context:home,check:(r:unknown)=>r===null}
];
async function main(){
 let passed=0;
 for(const fixture of cases){
  const m:InboundText={text:fixture.text,sender:'5210000000000',providerId:'wamid.synthetic-eval',timestamp:'1796660000'};
  const started=Date.now();const result=await model(m,fixture.context.topic,fixture.context);
  const pass=fixture.check(result);if(pass)passed++;
  console.log(JSON.stringify({scenario:fixture.id,pass,latencyMs:Date.now()-started}));
 }
 console.log(JSON.stringify({model:GROQ_MODEL,syntheticOnly:true,passed,total:cases.length,commercialEnabled:false}));
 if(passed!==cases.length)process.exitCode=1;
}
main().catch(()=>{console.error('GROQ_EVAL_FAILED');process.exitCode=1;});
