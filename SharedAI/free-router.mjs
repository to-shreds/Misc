export const FREE_RELAY = 'https://stremio-web-ai.vercel.app/api/openrouter';

export async function freeRequest(env,fetcher,body,timeout,{retryDirectAuth=false}={}){
  const relay=env.ROUTING_FREE_TOKEN;
  if(relay){
    const response=await fetcher(FREE_RELAY,{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
      headers:{Authorization:'Bearer '+relay,'Content-Type':'application/json'},
      body:JSON.stringify({messages:body.messages,maxTokens:body.max_tokens,temperature:body.temperature,childSafe:body.provider?.zdr===true})});
    // Only credential rejection, never refusal or provider rate limits; at most one other zero-price request.
    if(!retryDirectAuth||![401,403].includes(response.status)||!env.OPENROUTER_API_KEY)return response;
    await response.body?.cancel();
  }
  return fetcher('https://openrouter.ai/api/v1/chat/completions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
    headers:{Authorization:'Bearer '+env.OPENROUTER_API_KEY,'Content-Type':'application/json'},body:JSON.stringify(body)});
}
