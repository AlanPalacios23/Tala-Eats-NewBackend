/** Awaited, nonoverlapping host scheduler. The process owner supplies
 * approved tick callbacks and an AbortSignal; no PM2 process is started here.
 */
import {setTimeout as sleep} from 'node:timers/promises';
export async function runLabTickLoop(options:{intervalMs:number;signal:AbortSignal;tick:()=>Promise<unknown>;onFailure?:()=>void}){
 if(process.env.NODE_ENV!=='test'||process.env.CORE_V2_INTEGRATION_RUNTIME!=='isolated-lab'||process.env.CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED!=='false'||process.env.TALA_WORKER_LOOP_APPROVAL!=='I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY')throw Error('M11_WORKER_LOOP_DISABLED');
 if(!Number.isSafeInteger(options.intervalMs)||options.intervalMs<5000||options.intervalMs>300000||!(options.signal instanceof AbortSignal)||typeof options.tick!=='function')throw Error('M11_WORKER_LOOP_CONFIG_INVALID');
 let ticks=0,failures=0;
 while(!options.signal.aborted){
  try{await options.tick();ticks++;}catch{failures++;try{options.onFailure?.();}catch{/* no private error or stack in log */}}
  if(options.signal.aborted)break;
  try{await sleep(options.intervalMs,undefined,{signal:options.signal});}catch(e){if(!options.signal.aborted)throw e;}
 }
 return {ticks,failures,stopped:true as const};
}
