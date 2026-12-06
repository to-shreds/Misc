export const FREE_RELAY = 'https://stremio-web-ai.vercel.app/api/openrouter';

export async function freeRequest(env,fetcher,body,timeout,{retryDirectAuth=false}={}){
  const relay=env.ROUTING_FREE_TOKEN,signal=AbortSignal.timeout(timeout);
  if(relay){
    const response=await fetcher(FREE_RELAY,{method:'POST',redirect:'error',signal,
      headers:{Authorization:'Bearer '+relay,'Content-Type':'application/json'},
      body:JSON.stringify({messages:body.messages,maxTokens:body.max_tokens,temperature:body.temperature,childSafe:body.provider?.zdr===true})});
    // Only credential rejection, never refusal or provider rate limits; at most one other zero-price request.
    if(!retryDirectAuth||response.status!==401||!env.OPENROUTER_API_KEY)return response;
    await response.body?.cancel();
  }
  return fetcher('https://openrouter.ai/api/v1/chat/completions',{method:'POST',redirect:'error',signal,
    headers:{Authorization:'Bearer '+env.OPENROUTER_API_KEY,'Content-Type':'application/json'},body:JSON.stringify(body)});
}

// Public Arcade contains only consented game setup instructions, bounded game
// title catalogs, and synthetic game pack requests. The relay's childSafe
// option also requires ZDR, for which no free text generator was available.
// Use the server's own free key, deny training-data collection, and enforce
// zero-price routing. This does not promise zero retention.
export async function arcadeFreeRequest(env,fetcher,body,timeout){
  if(typeof env.OPENROUTER_API_KEY!=='string'||!env.OPENROUTER_API_KEY.trim())throw Error('provider_authentication');
  return fetcher('https://openrouter.ai/api/v1/chat/completions',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
    headers:{Authorization:'Bearer '+env.OPENROUTER_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({model:'openrouter/free',messages:body.messages,max_tokens:body.max_tokens,temperature:body.temperature,
      ...(body.compactPack?{reasoning:{effort:'low',exclude:true},response_format:{type:'json_object'}}:{}),
      provider:{allow_fallbacks:true,data_collection:'deny',max_price:{prompt:0,completion:0}}})
  });
}
