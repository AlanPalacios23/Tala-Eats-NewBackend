/** Semantic event memory, not a transcript. No raw user text, identifiers or model-generated values. */
import type {PoolClient} from 'pg';
const events=['greeting','discovery','selection','cart','customization','preference','support','registration','clarification','navigation','other'] as const;
export type SemanticEvent=typeof events[number];
export function validEvents(input:unknown):SemanticEvent[]{
 if(!Array.isArray(input))return [];
 return input.filter((x):x is SemanticEvent=>typeof x==='string'&&(events as readonly string[]).includes(x)).slice(-8);
}
export function eventFor(command:string|undefined,proposal:boolean,registration:boolean,guidance:boolean,hasNav:boolean,social:boolean):SemanticEvent{
 if(guidance)return 'support';
 if(registration)return 'registration';
 if(proposal||command==='batch_propose'||command==='batch_accept'||command==='add')return 'selection';
 if(command==='search'||command==='preferred_search'||command==='discover'||command==='native_catalog')return 'discovery';
 if(command==='guest_tastes')return 'preference';
 if(command==='customize'||command==='options'||command==='kitchen_preference'||command==='note')return 'customization';
 if(command&&['cart','review','confirm','quantity','remove','clear'].includes(command))return 'cart';
 if(social)return 'clarification';
 if(hasNav)return 'navigation';
 return 'other';
}
export async function readSemanticMemory(c:PoolClient,sender:string){
 const r=await c.query<{events:unknown}>('SELECT events FROM tala_whatsapp_v2.semantic_memory WHERE sender_hash=$1 AND expires_at>clock_timestamp()',[sender]);
 return validEvents(r.rows[0]?.events);
}
export async function recordSemanticEvent(c:PoolClient,sender:string,event:SemanticEvent){
 const next=[...await readSemanticMemory(c,sender),event].slice(-8);
 await c.query("INSERT INTO tala_whatsapp_v2.semantic_memory(sender_hash,events,expires_at) VALUES($1,$2::jsonb,clock_timestamp()+interval '30 minutes') ON CONFLICT(sender_hash) DO UPDATE SET events=excluded.events,expires_at=excluded.expires_at",[sender,JSON.stringify(next)]);
}
