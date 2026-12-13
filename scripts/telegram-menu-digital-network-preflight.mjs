/** Private TEST operational network probe. No payments, credentials or mutations.
 * A POST with no Stripe signature is rejected before reading the body.
 * Run only against an explicitly reviewed TEST origin, after private startup.
 */
import {validDineInPorts} from '../modules/integration/adapters/dine-in-http-boundary.mjs';
import {inspectMenuDigitalConfig} from './telegram-menu-digital-config.mjs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
const denied=()=>{throw Error('MENU_DIGITAL_NETWORK_PREFLIGHT_DENIED');};
export async function probeMenuDigitalNetwork(env,fetcher=fetch){
 if(!inspectMenuDigitalConfig(env).ready)denied();
 const origin=new URL(env.TELEGRAM_CHECKOUT_RETURN_ORIGIN);
 const stripePort=Number(env.TALA_DINE_IN_STRIPE_TEST_PORT),staffPort=Number(env.TALA_DINE_IN_STAFF_PORT);
 if(!validDineInPorts(stripePort,staffPort,Number(env.TELEGRAM_MINIAPP_PORT)))denied();
 const stripe='http://127.0.0.1:'+stripePort,staff='http://127.0.0.1:'+staffPort;
 const probes=[];
 const add=(name,base,path,method,expected,marker)=>probes.push({name,url:base+path,method,expected,marker});
 for(const [label,base] of [['local-stripe',stripe],['public-test',origin.origin]]){
  add(label+'-return',base,'/checkout/resultado','GET',[200],'El estado aparecerá en Telegram después de verificar el pago.');
  add(label+'-cancel',base,'/checkout/cancelado','GET',[200],'Saliste de Stripe.');
  add(label+'-unsigned-webhook',base,'/stripe/test/mesa','POST',[400]);
  for(const path of ['/mesa/personal','/mesa/personal.js','/%6desa/personal','/mesa/personal?probe=1']){
   add(label+'-staff-denied-'+path,base,path,'GET',label==='public-test'?[401,403,404]:[404]);
  }
 }
 add('local-staff-panel',staff,'/mesa/personal','GET',[200],'Cocina y mesas');
 add('local-staff-script',staff,'/mesa/personal.js','GET',[200]);
 add('staff-receiver-denied',staff,'/stripe/test/mesa','POST',[404]);
 const checks=[];
 for(const p of probes){
  let status=null,ok=false;
  try{
   const response=await fetcher(p.url,{method:p.method,redirect:'manual',signal:AbortSignal.timeout(8000),headers:{'Cache-Control':'no-cache'},...(p.method==='POST'?{body:'',headers:{'Content-Type':'application/json','Cache-Control':'no-cache'}}:{})});
   status=response.status;ok=p.expected.includes(status);
   if(p.marker&&ok){
    const reader=response.body?.getReader();let count=0,text='';
    if(!reader)ok=false;
    else{const decoder=new TextDecoder();try{for(;;){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>32768){ok=false;break;}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();ok=ok&&text.includes(p.marker);}finally{await reader.cancel().catch(()=>{});}}
   }else await response.body?.cancel().catch(()=>{});
  }catch{ok=false;}
  checks.push({name:p.name,status,pass:ok});
 }
 return {status:checks.every(c=>c.pass)?'NETWORK_PROBE_PASS':'NETWORK_PROBE_BLOCKED',commercialReady:false,signedStripeTestVerified:false,staffAuthorizationVerified:false,checks};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==3||process.argv[2]!=='I_APPROVE_PRIVATE_TEST_NETWORK_PROBE_ONLY'||!process.getuid?.())denied();
  const result=await probeMenuDigitalNetwork(process.env);
  console.log(JSON.stringify(result,null,2));if(result.status!=='NETWORK_PROBE_PASS')process.exitCode=1;
 }catch{console.error('MENU_DIGITAL_NETWORK_PREFLIGHT_DENIED');process.exitCode=1;}
}
