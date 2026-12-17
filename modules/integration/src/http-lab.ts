/** M11 composition shell: read-only by default. Only the explicitly injected
 * Crece LAB transport may mount private loopback operations. Never expose
 * domain commerce routes; production requires separate security/E2E approval.
 */
import {createServer} from 'node:http';
import {checkIntegrationAdmission,type DbKey} from './admission.js';
import {IntegrationError} from './events.js';
import {adminEnabled,handleAdminView,type AdminView} from './admin-view-lab.js';
import {handleCreceLab} from './crece-http-lab.js';
import type {createCreceEnrollmentLab} from '../adapters/crece-enrollment-gateway-lab.js';

const LOOPBACK=['127.0.0.1','::1','::ffff:127.0.0.1'];
const MODULES=['orders','logistics','finance','users','notifications',
 'restaurants','locations','payments','security','analytics'] as const;
export function createIntegrationLabHttpServer(input:{
 env:Record<string,string|undefined>,dbUrls:Record<DbKey,string>,
 admin?:AdminView;
 crece?:ReturnType<typeof createCreceEnrollmentLab>
}){
 const allowed=checkIntegrationAdmission(input.env,input.dbUrls);
 if(process.env.NODE_ENV==='production')
  throw new IntegrationError('M11_COMMERCIAL_DISABLED');
 return createServer((req,res)=>{
  if(!LOOPBACK.includes(req.socket.localAddress??'')||
    !LOOPBACK.includes(req.socket.remoteAddress??'')){
   res.writeHead(403,{'Cache-Control':'no-store'});res.end();return;
  }
  const response=(code:number,body:unknown)=>{
   const bytes=Buffer.from(JSON.stringify(body));
   res.writeHead(code,{'Content-Type':'application/json; charset=utf-8',
    'Content-Length':String(bytes.length),'Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
   res.end(bytes);
  };
  if(req.method==='GET'&&req.url==='/v1/integration/health'){
   response(200,{module:'M11',runtime:'isolated-lab',
    tenSourcesAssembled:true,commercialReady:false,
    tenRealPortsConnected:false,stagingSingleProcessReady:false});return;
  }
  if(req.method==='GET'&&req.url==='/v1/integration/modules'){
   response(200,{...allowed,
    modules:MODULES.map((name,i)=>({id:'M'+(i+1),name,
     sourceCopied:true,productionIntegrated:false}))});return;
  }
  if(input.admin&&adminEnabled(input.env)&&adminEnabled(process.env)&&req.url?.startsWith('/admin-lab/')){
   const crece=input.crece&&input.env.TALA_CRECE_ADMIN_APPROVAL==='I_APPROVE_ISOLATED_CRECE_ADMIN_ONLY'&&input.env.TALA_ADMIN_M4_APPROVAL==='I_APPROVE_M4_PRIVILEGED_SESSION_ONLY'?input.crece:undefined;
   void handleAdminView(req,res,{...input.admin,...(crece?{crece}:{})});return;
  }
  // Explicit host injection only; default shell remains read-only.
  if(input.crece&&input.env.CORE_V2_CRECE_PRIVATE_HTTP_ENABLED==='true'&&
    req.url?.startsWith('/v1/integration/crece/')){
   void handleCreceLab(req,res,input.crece);return;
  }
  response(404,{error:'M11_ROUTE_NOT_FOUND'});
 });
}
