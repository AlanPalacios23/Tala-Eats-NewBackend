/** Natural conversational recovery; no remembered raw text or account authorization. */
import type {SemanticEvent} from './semantic-memory.ts';
import type {BotSpace} from './bot-navigation.ts';
export function recoveryReply(space:BotSpace|null,recent:readonly SemanticEvent[],hasCart:boolean):string{
 const repeated=recent.slice(-3).filter(x=>x==='clarification'||x==='other').length>=2;
 if(space==='merchant')return repeated?'Creo que no te entendí bien. ¿Tu duda es sobre afiliar tu negocio, la comisión o cómo recibir pedidos?':'Cuéntame qué necesitas de tu restaurante. Puedo orientarte sobre afiliación y comisiones.';
 if(space==='driver')return repeated?'Perdón por la confusión. ¿Quieres saber cómo registrarte, cuánto podrías ganar o cómo serán las entregas?':'¿En qué te ayudo con el reparto? Podemos revisar el registro o cómo funcionarán las entregas.';
 if(hasCart)return repeated?'Perdón, no estoy captando lo que necesitas. Tu carrito sigue guardado mientras esté activo. ¿Quieres revisarlo o buscar otro platillo?':'No entendí del todo. Podemos seguir con tu carrito o buscar algo diferente. ¿Qué prefieres?';
 if(recent.includes('discovery'))return repeated?'Creo que me expliqué mal. Dime qué platillo te interesa o cuánto quieres gastar. No necesitas escribir comandos.':'¿Te refieres a las opciones que vimos? Dime cuál te interesa o qué otro platillo buscas.';
 return repeated?'Perdón por la confusión. Dime con tus palabras qué quieres hacer: pedir comida, conocer la afiliación o repartir.':'Cuéntame un poco más. ¿Buscas comida o tienes alguna duda de TALA EATS?';
}
