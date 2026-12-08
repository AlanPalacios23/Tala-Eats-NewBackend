/** M15: standalone admin CLI, no PM2 service, no publication or message sending. */
import {readFileSync,writeFileSync,mkdirSync,openSync,closeSync,unlinkSync,renameSync,lstatSync,fsyncSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {homedir} from 'node:os';
import {createHash} from 'node:crypto';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../modules/whatsapp/flows');
const id=/^[0-9]{8,20}$/;
const hash=s=>createHash('sha256').update(s).digest('hex');
const fail=code=>{throw Error(code);};
export function loadManifest(){
 const manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'));
 if(manifest.channel!=='whatsapp'||manifest.publication!=='disabled'||manifest.flows.length!==21)fail('M15_MANIFEST_INVALID');
 const names=new Set();
 return manifest.flows.map(f=>{
  if(!/^tala_eats_(customer|merchant|driver)_[a-z_]+_v1$/.test(f.name)||names.has(f.name))fail('M15_MANIFEST_INVALID');names.add(f.name);
  if(f.state==='pending_backend')return f;
  if(f.state!=='draft_candidate'||!['customize-food.lab.json','review-cart.lab.json','registration-designs/customer.json','registration-designs/merchant.json','registration-designs/driver.json'].includes(f.asset))fail('M15_ASSET_INVALID');
  const json=readFileSync(join(root,f.asset),'utf8'),parsed=JSON.parse(json);
  if(parsed.version!=='7.3'||!Array.isArray(parsed.screens)||!parsed.screens.length||Buffer.byteLength(json)>100000||parsed.data_api_version!==undefined)fail('M15_ASSET_INVALID');
  return {...f,json,digest:hash(json)};
 });
}
export function createGraph({version,waba,phone,token,fetcher=fetch}){
 if(!/^v[1-9][0-9]?\.[0-9]$/.test(version)||!id.test(waba)||!id.test(phone)||typeof token!=='string'||token.length<20||/[\s\r\n]/.test(token))fail('M15_CONFIG_INVALID');
 const base='https://graph.facebook.com/'+version+'/';
 async function request(path,{method='GET',body,fields,after}={}){
  if(!/^[0-9]{8,20}(?:\/(?:flows|assets|phone_numbers|message_templates|product_catalogs|subscribed_apps))?$/.test(path))fail('M15_ENDPOINT_DENIED');
  const url=new URL(base+path);if(fields)url.searchParams.set('fields',fields);if(after)url.searchParams.set('after',after);
  url.searchParams.set('limit','100');
  let response;
  try{response=await fetcher(url,{method,headers:{Authorization:'Bearer '+token,...(typeof body==='string'?{'Content-Type':'application/json'}:{})},...(body?{body}:{}),redirect:'error',signal:AbortSignal.timeout(20000)});}
  catch{fail('M15_NETWORK_UNCERTAIN');}
  let result;try{result=await response.json();}catch{fail('M15_RESPONSE_INVALID');}
  if(!response.ok||result.error){const code=Number(result.error?.code);fail('M15_GRAPH_'+response.status+(Number.isSafeInteger(code)?'_CODE_'+code:''));}
  return result;
 }
 async function list(edge,fields){
  const rows=[],seen=new Set();let after;
  for(let i=0;i<30;i++){
   const r=await request(waba+'/'+edge,{fields,after});
   if(!Array.isArray(r.data))fail('M15_LIST_INVALID');
   for(const item of r.data){if(!id.test(item.id)||seen.has(item.id))fail('M15_LIST_INVALID');seen.add(item.id);rows.push(item);}
   if(!r.paging?.next)return rows;
   const cursor=r.paging?.cursors?.after;
   if(typeof cursor!=='string'||!cursor||cursor===after||cursor.length>4096)fail('M15_PAGING_INVALID');after=cursor;
  }
  fail('M15_PAGING_LIMIT');
 }
 return {waba,phone,version,list,
  async createFlow(flow){const r=await request(waba+'/flows',{method:'POST',body:JSON.stringify({name:flow.name,categories:[flow.category]})});if(!id.test(r.id))fail('M15_CREATE_UNCERTAIN');return r.id;},
  async upload(flowId,json){if(!id.test(flowId))fail('M15_ID_INVALID');const form=new FormData();form.set('name','flow.json');form.set('asset_type','FLOW_JSON');form.set('file',new Blob([json],{type:'application/json'}),'flow.json');const r=await request(flowId+'/assets',{method:'POST',body:form});if(r.success!==true||!Array.isArray(r.validation_errors)||r.validation_errors.length)fail('M15_ASSET_NOT_VALIDATED');},
  async inspect(flowId){return request(flowId,{fields:'id,name,status,validation_errors,json_version'});}
 };
}
export async function inventory(graph){
 const phones=await graph.list('phone_numbers','id');
 if(!phones.some(p=>p.id===graph.phone))fail('M15_PHONE_NOT_IN_WABA');
 const flows=await graph.list('flows','id,name,status,validation_errors,json_version');
 const counts={};
 for(const edge of ['message_templates','product_catalogs','subscribed_apps']){
  try{counts[edge]=(await graph.list(edge,'id')).length;}catch{counts[edge]='unverified';}
 }
 return {flows,counts};
}
export function planFlows(graph,manifest,remote,journal={}){
 const actions=manifest.map(f=>{
  if(f.state==='pending_backend')return {name:f.name,action:'pending_backend'};
  const matches=remote.filter(x=>x.name===f.name);
  const saved=journal[f.name];
  const action=matches.length>1?'blocked_duplicate':saved?'blocked_journal':matches.length?'blocked_existing':'create_draft';
  return {name:f.name,action,digest:f.digest,remote:matches.map(x=>({id:x.id,status:x.status})).sort((a,b)=>a.id.localeCompare(b.id))};
 });
 const plan={waba:graph.waba,phone:graph.phone,version:graph.version,actions};
 return {...plan,approval:hash(JSON.stringify(plan))};
}
export async function applyDrafts(graph,manifest,plan,approval,record){
 if(approval!==plan.approval||!/^[a-f0-9]{64}$/.test(approval))fail('M15_APPROVAL_REQUIRED');
 for(const item of plan.actions.filter(x=>x.action==='create_draft')){
  const flow=manifest.find(f=>f.name===item.name);
  if(!flow||flow.digest!==item.digest)fail('M15_MANIFEST_CHANGED');
  // Re-read immediately before write. No adoption or editing existing remote objects.
  if((await graph.list('flows','id,name,status')).some(x=>x.name===item.name))fail('M15_REMOTE_CHANGED');
  record(item.name,{phase:'create_uncertain',digest:flow.digest});
  const flowId=await graph.createFlow(flow);
  record(item.name,{phase:'upload_uncertain',id:flowId,digest:flow.digest});
  const initial=await graph.inspect(flowId);
  if(initial.id!==flowId||initial.name!==flow.name||initial.status!=='DRAFT')fail('M15_DRAFT_REQUIRED');
  await graph.upload(flowId,flow.json);
  const current=await graph.inspect(flowId);
  if(current.id!==flowId||current.name!==flow.name||current.status!=='DRAFT'||!Array.isArray(current.validation_errors)||current.validation_errors.length)fail('M15_DRAFT_NOT_VALIDATED');
  record(item.name,{phase:'validated_draft',id:flowId,digest:flow.digest});
 }
}
function stateStore(waba){
 const dir=join(homedir(),'.local','state','tala-meta-admin');mkdirSync(dir,{recursive:true,mode:0o700});
 const stat=lstatSync(dir);if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)!==0||stat.uid!==process.getuid())fail('M15_STATE_PERMISSIONS');
 const file=join(dir,waba+'.json'),lock=join(dir,waba+'.lock');
 const fd=openSync(lock,'wx',0o600);
 let state={};
 try{
  try{const st=lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||(st.mode&0o077)!==0||st.uid!==process.getuid())fail('M15_STATE_PERMISSIONS');state=JSON.parse(readFileSync(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  return {state,record(name,value){state[name]=value;const tmp=file+'.tmp';const out=openSync(tmp,'wx',0o600);try{writeFileSync(out,JSON.stringify(state,null,2));fsyncSync(out);}finally{closeSync(out);}renameSync(tmp,file);const d=openSync(dir,'r');try{fsyncSync(d);}finally{closeSync(d);}},close(){closeSync(fd);unlinkSync(lock);}};
 }catch(e){closeSync(fd);unlinkSync(lock);throw e;}
}
async function main(){
 const [command='local',approval,...extra]=process.argv.slice(2);
 if(extra.length||!['local','plan','apply-drafts'].includes(command)||(command!=='apply-drafts'&&approval!==undefined))fail('M15_COMMAND_INVALID');
 const manifest=loadManifest();
 if(command==='local'){console.log(JSON.stringify({channel:'whatsapp',publication:false,flows:manifest.map(({json,...f})=>f)},null,2));return;}
 const graph=createGraph({version:process.env.META_GRAPH_VERSION,waba:process.env.META_WABA_ID,phone:process.env.META_PHONE_NUMBER_ID,token:process.env.META_ACCESS_TOKEN});
 const store=stateStore(graph.waba);
 try{
  const remote=await inventory(graph),plan=planFlows(graph,manifest,remote.flows,store.state);
  if(command==='plan'){console.log(JSON.stringify({...plan,inventory:remote.counts,journal:store.state},null,2));return;}
  await applyDrafts(graph,manifest,plan,approval,store.record);
  console.log(JSON.stringify({publication:false,journal:store.state},null,2));
 }finally{store.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(/^M15_[A-Z0-9_]+$/.test(e.message)?e.message:'M15_ADMIN_FAILED');process.exitCode=1;});
