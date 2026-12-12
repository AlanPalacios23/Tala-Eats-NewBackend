// Read/navigation only; never fabricates order state, support tickets or merchant authority.
import {normalizeCustomerText} from './customer-intents.mjs';
import {miniAppButton} from './miniapp-auth.mjs';
export function chatServiceReply(raw,s,{mini,demoPurchaseEnabled=false,operatorAvailable=false}={}){
 if(s.journey||typeof raw!=='string')return null;
 const t=normalizeCustomerText(raw);
 const open=(role,label,text)=>{const m=miniAppButton(mini,role);return m?{text,reply_markup:{inline_keyboard:[[{text:label,web_app:m.inline_keyboard[0][0].web_app}]]}}:{text:text+' El acceso seguro no está conectado ahora.'};};
 if(s.role==='customer'&&demoPurchaseEnabled){
  if(/^(?:mis pedidos|ver mis pedidos|historial de pedidos|donde esta mi pedido|como va mi pedido|seguimiento de mi pedido|estado de mi pedido|ya esta listo mi pedido)$/.test(t))return open('customer','Ver seguimiento','Consulta el estado actualizado de tu pedido y, cuando corresponda, el PIN de entrega o recogida. No puedo confirmar un estado sin consultarlo.');
  if(/^(?:tengo un problema con mi pedido|mi pedido no llego|mi pedido llego incompleto|mi pedido llego mal|quiero un reembolso|quiero cancelar mi pedido|ayuda con mi pedido)$/.test(t))return open('customer','Consultar pedido','Lamento que tengas un problema con tu pedido. Identifica el pedido en tu historial para revisar su estado y referencia. No he abierto un ticket, cancelado ni emitido un reembolso. El soporte operativo todavía requiere atención autorizada.');
 }
 if(s.role==='merchant'&&/^(?:mis pedidos|pedidos pendientes|ver pedidos|tengo pedidos|aceptar pedido|preparar pedido|pedido listo|mi restaurante|mi catalogo|gestionar catalogo|gestionar fotografias|mis ventas|mi saldo|mis ganancias)$/.test(t)){
  if(!operatorAvailable)return {text:'Tu perfil de navegación es restaurante, pero no tengo acceso operativo verificado. No he consultado ni modificado pedidos.'};
  return open('merchant','Abrir mi restaurante','Consulta tus pedidos, preparación, fotografías del catálogo o saldo desde tu espacio seguro. Las operaciones se validan con tu cuenta autorizada; no se cambia ningún pedido solo por escribir aquí.');
 }
 if(s.role==='driver'&&/^(?:mis entregas|ver mis entregas|consultar mis entregas|tengo entregas|que entregas tengo|mi disponibilidad|ver disponibilidad|mi actividad|mis ganancias|consultar saldo|mi saldo|ver ofertas|buscar ofertas)$/.test(t)){
  if(!operatorAvailable)return {text:'El espacio de repartidor no está conectado a una cuenta operativa autorizada. No puedo consultar tus entregas.'};
  return open('driver','Mi actividad de reparto','Consulta tu disponibilidad, entregas asignadas y saldo de prueba en tu espacio seguro. Solo se muestran los datos autorizados por el backend.');
 }
 return null;
}
