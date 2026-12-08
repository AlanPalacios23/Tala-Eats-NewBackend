/** Pilot registration interest, not a user account or commercial application.
 * No PII fields, no identity claim, no permissions or verification state mutation.
 */
import type {PoolClient} from 'pg';
import type {InboundText} from './inbox.ts';
import type {Reply} from './replies.ts';
type Role='customer'|'merchant'|'driver';
const roles:readonly Role[]=['customer','merchant','driver'];
const label:Record<Role,string>={customer:'cliente',merchant:'restaurante',driver:'repartidor'};
export function registrationIntent(m:InboundText):{role:Role,accept:boolean}|null{
 const t=m.text.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
 if(m.kind==='button'){
  for(const role of roles){if(t==='food.nav_register_'+role)return {role,accept:false};if(t==='food.reg_interest_'+role)return {role,accept:true};}
 }
 if(!m.kind){
  if(/^(?:quiero )?(?:registrarme|crear (?:mi |una )?cuenta)(?: como cliente)?$/.test(t))return {role:'customer',accept:false};
  if(/^(?:quiero )?(?:afiliar|registrar) (?:mi |un )?(?:restaurante|negocio)[.!?]*$/.test(t)||/^(?:tengo|soy dueno de) (?:un |una |mi )?(?:restaurante|negocio)[, ]+(?:y )?(?:quiero|me gustaria) (?:afiliarme|registrarme|afiliarlo|registrarlo)[.!?]*$/.test(t))return {role:'merchant',accept:false};
  if(/^(?:quiero )?(?:ser repartidor|registrarme como repartidor|trabajar como repartidor)[.!?]*$/.test(t))return {role:'driver',accept:false};
 }
 return null;
}
export async function registrationInterest(c:PoolClient,sender:string,m:InboundText):Promise<Reply|null>{
 const intent=registrationIntent(m);if(!intent)return null;
 if(!intent.accept){
  const info=intent.role==='merchant'?'Afiliación: comisión del restaurante 17%. La aprobación y alta financiera estarán sujetas a verificación.':intent.role==='driver'?'Registro: verificaremos identidad, vehículo y cuenta de cobro mediante un proceso seguro.':'Puedes explorar sin cuenta. El registro definitivo se solicitará cuando quieras comprar.';
  return {type:'buttons',body:info+' En esta prueba solo guardaremos tu interés con un identificador seudónimo temporal. No es una cuenta ni una solicitud comercial. No envíes documentos, nombre, dirección ni datos bancarios. ¿Quieres continuar con esta demostración?',buttons:[{id:'food.reg_interest_'+intent.role,title:'Continuar prueba'},{id:'food.nav_switch',title:'Volver al inicio'}]};
 }
 await c.query("INSERT INTO tala_whatsapp_v2.registration_interest(sender_hash,role,consent_version) VALUES($1,$2,'demo-interest-v1') ON CONFLICT DO NOTHING",[sender,intent.role]);
 return {type:'buttons',body:'Guardé tu interés de prueba como '+label[intent.role]+'. No se creó una cuenta ni se otorgaron permisos. El formulario definitivo y su verificación se habilitarán al certificar el registro.',buttons:[{id:'food.nav_home',title:'Continuar'},{id:'food.nav_switch',title:'Cambiar perfil'}]};
}
