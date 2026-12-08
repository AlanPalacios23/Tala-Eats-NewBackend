/** Real Mexican number, private synthetic-data pilot. Distinct from test-number approval. */
import {readSmokeConfig} from './whatsapp-real-smoke.mjs';
import {createOfficialReader,inspectOfficial} from './whatsapp-official-preflight.mjs';
import {lstatSync,writeFileSync,linkSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
export const OFFICIAL_APPROVAL='I_APPROVE_OFFICIAL_NUMBER_PRIVATE_PILOT_NO_COMMERCE';
export const TEST_APPROVAL='I_APPROVE_TEST_NUMBER_ONLY_NO_COMMERCE';
const id=/^[0-9]{8,20}$/;
const mx=/^52[0-9]{10}$/;
const canonical=s=>String(s??'').replace(/^521(?=[0-9]{10}$)/,'52');
export function readPilotConfig(env=process.env){
 if(env.TALA_WHATSAPP_SMOKE_APPROVAL!==OFFICIAL_APPROVAL)return {...readSmokeConfig(env),mode:'test-number'};
 const cfg=readSmokeConfig({...env,TALA_WHATSAPP_SMOKE_APPROVAL:TEST_APPROVAL});
 if(!mx.test(env.META_TEST_DISPLAY_PHONE??'')||!id.test(env.TALA_OFFICIAL_TEST_PHONE_ID??'')||!id.test(env.TALA_OFFICIAL_TEST_WABA_ID??'')||!id.test(env.TALA_META_APP_ID??'')||cfg.phoneNumberId===env.TALA_OFFICIAL_TEST_PHONE_ID||cfg.wabaId===env.TALA_OFFICIAL_TEST_WABA_ID||canonical(cfg.tester)===env.META_TEST_DISPLAY_PHONE)throw Error('OFFICIAL_PILOT_TARGET_DENIED');
 return Object.freeze({...cfg,mode:'official-private-pilot'});
}
export async function verifyOfficialPilot(cfg,env=process.env,fetcher=fetch){
 if(cfg.mode!=='official-private-pilot')throw Error('OFFICIAL_PILOT_MODE_DENIED');
 const report=await inspectOfficial({read:createOfficialReader({version:cfg.graphVersion,token:cfg.token,fetcher}),wabaId:cfg.wabaId,appId:env.TALA_META_APP_ID,expectedPhone:env.META_TEST_DISPLAY_PHONE,testPhoneId:env.TALA_OFFICIAL_TEST_PHONE_ID});
 if(!report.ready||report.target?.phoneId!==cfg.phoneNumberId||report.target?.wabaId!==cfg.wabaId)throw Error('OFFICIAL_PILOT_NOT_VERIFIED_OR_SUBSCRIBED');
 return true;
}
async function configure(){
 const e=process.env;
 if(process.argv[2]!=='configure'||!process.stdin.isTTY)throw Error('OFFICIAL_PRIVATE_TERMINAL_REQUIRED');
 const display=e.TALA_OFFICIAL_DISPLAY_PHONE;
 if(!mx.test(display??'')||canonical(e.META_TEST_RECIPIENT)===display)throw Error('OFFICIAL_PILOT_TARGET_DENIED');
 // Only the existing authorized app, with the current system user's permissions.
 const report=await inspectOfficial({read:createOfficialReader({version:e.META_GRAPH_VERSION,token:e.META_ACCESS_TOKEN}),businessId:'141648365687966',wabaId:e.TALA_OFFICIAL_WABA_ID||undefined,appId:'1908222887127158',expectedPhone:display,testPhoneId:e.META_PHONE_NUMBER_ID});
 if(!report.ready){console.log('OFFICIAL_READY=FALSE');console.log('OFFICIAL_REASON='+(report.reason??'VERIFICATION_OR_SUBSCRIPTION_PENDING'));if(report.target){console.log('OFFICIAL_WABA_ID='+report.target.wabaId);console.log('OFFICIAL_PHONE_NUMBER_ID='+report.target.phoneId);}process.exitCode=2;return;}
 const dir=join(homedir(),'.config','tala-whatsapp-smoke'),st=lstatSync(dir);
 if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==process.getuid()||(st.mode&0o777)!==0o700)throw Error('OFFICIAL_PRIVATE_DIRECTORY_REQUIRED');
 const target=join(dir,'official.env');
 const values={META_WABA_ID:report.target.wabaId,META_PHONE_NUMBER_ID:report.target.phoneId,META_GRAPH_VERSION:e.META_GRAPH_VERSION,META_TEST_DISPLAY_PHONE:display,META_TEST_RECIPIENT:e.META_TEST_RECIPIENT,META_ACCESS_TOKEN:e.META_ACCESS_TOKEN,META_APP_SECRET:e.META_APP_SECRET,META_VERIFY_TOKEN:e.META_VERIFY_TOKEN,TALA_OFFICIAL_TEST_PHONE_ID:e.META_PHONE_NUMBER_ID,TALA_OFFICIAL_TEST_WABA_ID:e.META_WABA_ID,TALA_META_APP_ID:'1908222887127158'};
 readPilotConfig({...values,TALA_WHATSAPP_SMOKE_APPROVAL:OFFICIAL_APPROVAL,TALA_WHATSAPP_SMOKE_UNTIL:new Date(Date.now()+4*3600000).toISOString()});
 if(e.GROQ_API_KEY&&/^gsk_[A-Za-z0-9_-]{16,200}$/.test(e.GROQ_API_KEY))values.GROQ_API_KEY=e.GROQ_API_KEY;
 if(e.TALA_WHATSAPP_GROQ_APPROVAL==='I_APPROVE_GROQ_SYNTHETIC_TEST_TEXT_ONLY')values.TALA_WHATSAPP_GROQ_APPROVAL=e.TALA_WHATSAPP_GROQ_APPROVAL;
 if(!Object.values(values).every(v=>typeof v==='string'&&/^[A-Za-z0-9_.-]+$/.test(v)))throw Error('OFFICIAL_CONFIG_VALUE_DENIED');
 const temp=join(dir,'.official.'+randomBytes(12).toString('hex'));
 try{writeFileSync(temp,Object.entries(values).map(([k,v])=>k+'='+v).join('\n')+'\n',{flag:'wx',mode:0o600});linkSync(temp,target);}finally{try{unlinkSync(temp);}catch{}}
 console.log('OFFICIAL_PRIVATE_CONFIG=READY');console.log('OFFICIAL_GROQ_CONFIGURED='+Boolean(values.GROQ_API_KEY&&values.TALA_WHATSAPP_GROQ_APPROVAL));console.log('OFFICIAL_COMMERCE=DISABLED');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)configure().catch(e=>{console.error(/^OFFICIAL_[A-Z0-9_]+$/.test(e.message)?e.message:'OFFICIAL_CONFIGURE_FAILED');process.exitCode=1;});
