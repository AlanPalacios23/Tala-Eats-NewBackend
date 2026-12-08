/** Read-only compound turns. Both clauses must resolve independently; no partial mutation or inferred authorization. */
import type {InboundText} from './inbox.ts';
import type {Reply} from './replies.ts';
import {foodCommand} from './food-catalog.ts';
import {naturalReadMessage} from './intelligence.ts';
import {serviceTopic,serviceReply,type ServiceTopic} from './service-guidance.ts';
import type {BotSpace} from './bot-navigation.ts';
type Read={kind:'read',message:InboundText};
type Policy={kind:'policy',topic:ServiceTopic};
export type CompoundPart=Read|Policy;
const publicPolicies=new Set<ServiceTopic>(['merchant_fee','merchant_setup','driver_setup','driver_earnings','customer_fee','payment_methods']);
export function compoundTurn(m:InboundText,space:BotSpace|null,prior:string):CompoundPart[]|null{
 if(m.kind||m.text.length>300||/[\u0000-\u001f\u007f]/.test(m.text))return null;
 const clauses=m.text.trim().split(/\s+(?:y también|y tambien|y además|y ademas|y dime|y explícame|y explicame|y)\s+|[?;]\s+(?=[¿\p{L}])/iu).map(x=>x.trim().replace(/^[¿¡]/,'').replace(/[?!.]+$/,''));
 if(clauses.length!==2||clauses.some(x=>x.length<3))return null;
 const parts:CompoundPart[]=[];
 for(const text of clauses){
  const piece={...m,text};
  const topic=serviceTopic(piece,space);
  if(topic){if(!publicPolicies.has(topic))return null;parts.push({kind:'policy',topic});continue;}
  if(space==='merchant'||space==='driver')return null;
  const effective=foodCommand(piece,prior)?piece:naturalReadMessage(piece);
  const cmd=effective?foodCommand(effective,prior):null;
  if(!effective||!cmd||!['cart','discover','search','preferred_search'].includes(cmd.kind))return null;
  parts.push({kind:'read',message:effective});
 }
 // Two catalogue reads could overwrite the active choices. Keep one read and one policy,
 // or two distinct public policy answers. All other combinations use normal routing.
 if(parts.filter(x=>x.kind==='read').length>1)return null;
 if(parts.every(x=>x.kind==='policy')&&parts[0]!.kind==='policy'&&parts[1]!.kind==='policy'&&parts[0]!.topic===parts[1]!.topic)return null;
 return parts;
}
export function joinCompoundReplies(parts:readonly Reply[]):Reply|null{
 if(parts.length!==2||parts.some(x=>x.type!=='text'&&x.type!=='buttons'))return null;
 const body=parts.map(x=>x.body).join('\n\n');
 if(body.length>4096)return null;
 const buttons=parts.flatMap(x=>x.type==='buttons'?[...x.buttons]:[]);
 const unique=buttons.filter((b,i)=>buttons.findIndex(x=>x.id===b.id)===i).slice(0,3);
 return unique.length&&body.length<=1024?{type:'buttons',body,buttons:unique}:{type:'text',body};
}
export function policyPart(p:Policy){return serviceReply(p.topic);}
