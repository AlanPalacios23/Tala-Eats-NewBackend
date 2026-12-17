// P5.4: advisory transport only; never delay or retry the business operation.
export async function withNativeTyping(chatId,send,work,{schedule=setTimeout,cancel=clearTimeout,delayMs=350,intervalMs=4000,maxPulses=4,maxMs=18000}={}){
 if(!Number.isSafeInteger(chatId)||chatId<1||typeof send!=='function')return work();
 const controller=new AbortController();
 let stopped=false,next=null,deadline=null,count=0;
 const stop=()=>{
  if(stopped)return;
  stopped=true;
  if(next!==null)cancel(next);
  if(deadline!==null)cancel(deadline);
  controller.abort();
 };
 const later=(fn,ms)=>{const t=schedule(fn,ms);t?.unref?.();return t;};
 const pulse=async()=>{
  next=null;
  if(stopped||count>=maxPulses)return;
  count++;
  try{await send({chat_id:chatId,action:'typing'},controller.signal);}
  catch{stop();return;} // including rate limits; never retry a failed advisory request
  if(!stopped&&count<maxPulses)next=later(pulse,intervalMs);
 };
 try{
  next=later(pulse,delayMs);
  deadline=later(stop,maxMs);
  return await work();
 }finally{stop();}
}
