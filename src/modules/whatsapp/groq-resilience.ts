/** Process-local provider circuit breaker. No cache of user messages or credentials. */
export function resilientGroqFetch(fetcher:typeof fetch=fetch,clock=Date.now,cooldownMs=30000):typeof fetch{
 let failures=0,until=0;
 return async(input,init)=>{
  if(clock()<until)throw Error('GROQ_COOLDOWN');
  try{
   const response=await fetcher(input,init);
   if(response.status===429||response.status>=500){
    failures++;
    if(response.status===429||failures>=2)until=clock()+cooldownMs;
   }else if(response.ok){failures=0;until=0;}
   return response;
  }catch(e){if(++failures>=2)until=clock()+cooldownMs;throw e;}
 };
}
