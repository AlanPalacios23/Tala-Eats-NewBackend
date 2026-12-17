// Explicit, synthetic-only remote acceptance. Never read dotenv, Telegram data or DB.
// No secrets, provider payloads, responses, identifiers or error details are printed.
import {createGroqAssistant,groqEnabled} from '../src/modules/telegram/conversational.mjs';
import {nativeDiscoveryHint} from '../src/modules/telegram/native-discovery-intent.mjs';
const expected=['generic','light','hearty','breakfast','dinner','economical'];
if(process.argv.length!==3||process.argv[2]!=='I_APPROVE_SYNTHETIC_GROQ_REMOTE_PROBE'||process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||!groqEnabled(process.env)){
 console.error('P1_GROQ_REMOTE=DENIED');process.exitCode=1;
}else{
 try{
  const assistant=createGroqAssistant(process.env.TELEGRAM_GROQ_API_KEY);
  let count=0;
  for(const profile of expected){
   const hint=await nativeDiscoveryHint(assistant,profile);
   const ok=typeof hint==='string';
   if(ok)count++;
   console.log('P1_GROQ_PROFILE_'+profile.toUpperCase()+'='+(ok?'PASS':'FAIL'));
  }
  console.log('P1_GROQ_REMOTE='+ (count===expected.length?'PASS':'FAIL'));
  console.log('P1_GROQ_PROFILES='+count+'/'+expected.length);
  if(count!==expected.length)process.exitCode=1;
 }catch{console.error('P1_GROQ_REMOTE=FAIL');process.exitCode=1;}
}
