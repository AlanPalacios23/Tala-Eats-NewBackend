/** RC23C certification register: deliberately fail closed until a separately
 * authorized release procedure can verify signed commercial evidence.
 * A green unit/LAB CI or a URL is never a commercial certificate.
 */
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
export const REQUIRED_IDS=Object.freeze(['alta','fotos','perfil','qr','kit','destacado','redes','whatsapp','instagram','cupones','temporadas','pedidos','menu','horarios','cocina','programados','combos','sucursales','reportes','csv','wallet','comisiones','soporte','consejos','fidelidad','empresas','calidad']);
const ASSISTED=new Set(['alta','fotos','kit','destacado','redes','comisiones','soporte']);
const ADVANCED=new Set(['cupones','temporadas','programados','combos','sucursales','fidelidad','empresas','calidad']);
const fail=code=>{throw Error('CRECE_CERTIFICATION_INVALID:'+code)};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
export function validateCreceCertification(m,core){
 if(!exact(m,['schemaVersion','environment','commercialActivation','approval','benefits'])||m.schemaVersion!==1||m.environment!=='preproduction-lab'||m.commercialActivation!==false||m.approval!==null)fail('RELEASE_LOCK');
 if(core?.commercialActivation!==false||core?.releaseApproval?.approved!==false||!Array.isArray(core?.gateEvidence))fail('CORE_GATE_LOCK');
 const coreIds=core.gateEvidence.map(x=>x.id);
 if(coreIds.length!==9||new Set(coreIds).size!==9||!Array.from({length:9},(_,i)=>'G'+(i+1)).every(g=>coreIds.includes(g)))fail('CORE_GATE_IDS');
 if(!Array.isArray(m.benefits)||m.benefits.length!==27)fail('BENEFIT_COUNT');
 const pending=[];
 for(let i=0;i<27;i++){
  const b=m.benefits[i],id=REQUIRED_IDS[i];
  if(!exact(b,['number','id','name','kind','gates','acceptance','status','commercialEvidence','blocker'])||b.number!==i+1||b.id!==id)fail('BENEFIT_ID');
  const kind=ASSISTED.has(id)?'assisted':ADVANCED.has(id)?'advanced':'existing';
  if(b.kind!==kind)fail('BENEFIT_KIND');
  if(typeof b.name!=='string'||!b.name.trim()||typeof b.acceptance!=='string'||b.acceptance.trim().length<35||typeof b.blocker!=='string'||b.blocker.trim().length<15)fail('ACCEPTANCE_REQUIRED');
  if(!Array.isArray(b.gates)||new Set(b.gates).size!==b.gates.length||b.gates.some(g=>!coreIds.includes(g))||!['G1','G3','G8','G9'].every(g=>b.gates.includes(g)))fail('DEPENDENCIES');
  if(b.status!=='blocked'||!Array.isArray(b.commercialEvidence)||b.commercialEvidence.length!==0)fail('UNVERIFIED_COMMERCIAL_CLAIM');
  pending.push({number:b.number,id,kind,blocker:b.blocker,acceptance:b.acceptance,gates:b.gates});
 }
 return Object.freeze({decision:'NO_GO',commercialActivation:false,verified:0,total:27,existing:12,assisted:7,advanced:8,pending});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const load=async f=>JSON.parse(await readFile(new URL('../release/'+f,import.meta.url),'utf8'));
 const result=validateCreceCertification(await load('crece-commercial-certification.json'),await load('core-v2-rc3-gates.json'));
 console.log(JSON.stringify(result,null,2));
 // A regular CI check proves only that the lock is intact. A release request
 // must fail, not interpret a valid NO_GO register as permission to deploy.
 if(process.argv.includes('--require-commercial'))process.exitCode=1;
}
