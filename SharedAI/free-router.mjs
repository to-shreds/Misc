export const FREE_RELAY = 'https://stremio-web-ai.vercel.app/api/openrouter';

export function freeRequest(env,fetcher,body,timeout){
  const relay=env.ROUTING_FREE_TOKEN;
  if(relay){
    return fetcher(FREE_RELAY,{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
      headers:{Authorization:'Bearer '+relay,'Content-Type':'application/json'},
      body:JSON.stringify({messages:body.messages,maxTokens:body.max_tokens,temperature:body.temperature,childSafe:body.provider?.zdr===true})});
  }
  return fetcher('https://openrouter.ai/api/v1/chat/completions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
    headers:{Authorization:'Bearer '+env.OPENROUTER_API_KEY,'Content-Type':'application/json'},body:JSON.stringify(body)});
}
