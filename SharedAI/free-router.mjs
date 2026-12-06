export const FREE_RELAY = 'https://stremio-web-ai.vercel.app/api/openrouter';

export async function freeRequest(env,fetcher,body,timeout,{retryDirectAuth=false}={}){
  const relay=env.ROUTING_FREE_TOKEN,signal=AbortSignal.timeout(timeout);
  if(relay){
    const response=await fetcher(FREE_RELAY,{method:'POST',redirect:'error',signal,
      headers:{Authorization:'Bearer '+relay,'Content-Type':'application/json'},
      body:JSON.stringify({messages:body.messages,maxTokens:body.max_tokens,temperature:body.temperature,childSafe:body.provider?.zdr===true,...(typeof body.model==='string'&&body.model.endsWith(':free')?{model:body.model}:{})})});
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
export const ARCADE_FREE_MODEL='baidu/ernie-5.5-flash-preview:free';

export async function arcadeFreeRequest(env,fetcher,body,timeout,{primaryTimeout=12000,managedModel='auto'}={}){
  if(typeof env.OPENROUTER_API_KEY!=='string'||!env.OPENROUTER_API_KEY.trim())throw Error('provider_authentication');
  const deadline=AbortSignal.timeout(timeout);
  const request=(model,signal)=>fetcher('https://openrouter.ai/api/v1/chat/completions',{
    method:'POST',redirect:'error',signal,
    headers:{Authorization:'Bearer '+env.OPENROUTER_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({model,messages:body.messages,max_tokens:body.max_tokens,temperature:body.temperature,
      ...(body.compactPack?{reasoning:{effort:'low',exclude:true},response_format:{type:'json_object'}}:{}),
      provider:{allow_fallbacks:true,data_collection:'deny',max_price:{prompt:0,completion:0}}})
  });
  // The general free router intermittently selected stalled providers.
  // Prefer the free text model that passed real structured-output latency
  // checks. Keep one free-router fallback inside the same request deadline.
  const pinned=typeof managedModel==='string'&&/^[a-zA-Z0-9_.:/-]{1,160}$/.test(managedModel)&&managedModel.endsWith(':free');
  if(pinned)return request(managedModel,deadline);
  let first;
  try{first=await request(ARCADE_FREE_MODEL,AbortSignal.any([deadline,AbortSignal.timeout(Math.min(timeout,primaryTimeout))]));}
  catch(error){if(deadline.aborted||!['TimeoutError','AbortError'].includes(error.name))throw error;return request('openrouter/free',deadline);}
  if(![404,429,500,502,503,504].includes(first.status)||deadline.aborted)return first;
  // Never bypass a moderation refusal or a nonzero-price guard.
  const error=await first.clone().json().catch(()=>null);
  if(/content_filter|content_policy|refusal|moderation|safety/i.test(String(error?.error?.code??''))||error?.choices?.[0]?.message?.refusal||error?.choices?.[0]?.finish_reason==='content_filter'||error?.error?.code==='nonzero_free_cost'||Number(error?.usage?.cost)>0)return first;
  await first.body?.cancel();
  return request('openrouter/free',deadline);
}
