import { arcadeFreeRequest, ARCADE_FREE_MODEL } from './free-router.mjs';

const CREDIT_MODEL='gpt-4.1-mini';
const CREDIT_URL='https://api.1min.ai/openai/v1/chat/completions';
const terminal=new Set(['refused','nonzero_free_cost']);
const errorReasons=new Set(['refused','nonzero_free_cost','provider_authentication','rate_limited','provider_unavailable','invalid_output','credits_exhausted']);
const friendly='Could not finish that request. Try again or use the regular game controls.';
const available=key=>typeof key==='string'&&!!key.trim();
const parse=raw=>{
 if(typeof raw!=='string'||raw.length>30000)throw Error('invalid_output');
 try{return JSON.parse(raw.trim().replace(/^~~~(?:json)?\s*|^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*(?:~~~|\x60\x60\x60)$/,''));}catch{throw Error('invalid_output')}
};
const reasonFor=e=>errorReasons.has(e?.message)?e.message:['AbortError','TimeoutError'].includes(e?.name)?'provider_timeout':'invalid_or_unavailable';
function usageOf(u){return u&&typeof u==='object'?Object.fromEntries(['prompt_tokens','completion_tokens','total_tokens'].map(k=>[k,Number.isFinite(u[k])?u[k]:null])):null;}
async function decode(response,free,validate,requestedModel=CREDIT_MODEL){
 let json;try{json=await response.json()}catch{throw Error('invalid_output')}
 const choice=json?.choices?.[0],code=String(json?.error?.code??'');
 if(choice?.message?.refusal||choice?.finish_reason==='content_filter'||/content_filter|content_policy|refusal|moderation|safety/i.test(code))throw Error('refused');
 if(free&&(Number(json?.usage?.cost)>0||code==='nonzero_free_cost'))throw Error('nonzero_free_cost');
 if(!response.ok||json?.error)throw Error(response.status===401||response.status===403?'provider_authentication':response.status===402?'credits_exhausted':response.status===429?'rate_limited':'provider_unavailable');
 const result=validate(parse(choice?.message?.content));
 if(!result)throw Error('invalid_output');
 return {result,model:typeof json.model==='string'?json.model.slice(0,100):requestedModel,usage:usageOf(json.usage)};
}

// Version 2 clients explicitly consent to both providers. All others retain
// the old free-only contract. The public API never selects OpenAI directly.
// V3 clients explicitly approve all three providers. The trusted router
// rechecks the policy and reserves the appropriate quota before each attempt.
// Direct OpenAI uses the router's monthly budget reservation and paid quota.
async function runOrderedArcade({env,fetcher,rpc,messages,maxTokens,temperature,compactPack,freeTimeout,validate}){
 if(!available(env.ROUTING_SERVICE_TOKEN))return {status:503,data:{error:'AI is temporarily unavailable. Regular games still work.'}};
 let policy;
 try{policy=await rpc('policy',{},6500);if(!Array.isArray(policy.order)||!Number.isSafeInteger(policy.revision)||policy.order.some(p=>!['openrouter','1min','openai'].includes(p))||new Set(policy.order).size!==policy.order.length)throw Error('invalid_policy');}
 catch{return {status:503,data:{error:'AI is temporarily unavailable. Regular games still work.'}}}
 if(!policy.order.length)return {status:503,data:{error:'AI is temporarily unavailable. Regular games still work.'}};
 const attempts=[];
 const report=async()=>{if(attempts.length)try{await rpc('report',{attempts},1800)}catch{}};
 let reason='provider_unavailable',limited=false;
 for(const provider of policy.order){
  let model=provider==='openrouter'?ARCADE_FREE_MODEL:provider==='1min'?CREDIT_MODEL:policy.model;
  try{
   let result;
   if(provider==='openai'){
    const direct=await rpc('openai',{routingVersion:3,revision:policy.revision,input:{messages,maxTokens,effort:'low',format:{type:'json_object'}}},27000);
    model=direct.model??model;
    if(direct.truncated)throw Error('invalid_output');
    const value=validate(parse(direct.text));if(!value)throw Error('invalid_output');
    result={result:value,model,usage:usageOf(direct.usage)};
   }else{
    if(!available(env[provider==='openrouter'?'OPENROUTER_API_KEY':'ONEMIN_API_KEY']))throw Error('provider_authentication');
    const grant=await rpc('claim-arcade-provider',{routingVersion:3,provider,revision:policy.revision},6500);
    if(grant.ok!==true)throw Error('invalid_claim');
    if(provider==='openrouter'){
     model=typeof grant.freeModel==='string'&&grant.freeModel.endsWith(':free')?grant.freeModel:ARCADE_FREE_MODEL;
     const response=await arcadeFreeRequest(env,fetcher,{messages,max_tokens:maxTokens,temperature,compactPack},policy.order.length>1?13000:freeTimeout,{primaryTimeout:8000,managedModel:grant.freeModel});
     result=await decode(response,true,validate,model);
    }else{
     model=typeof grant.model==='string'&&/^[a-zA-Z0-9_.:/-]{1,160}$/.test(grant.model)?grant.model:CREDIT_MODEL;
     const effort=grant.effort??'default';
     const response=await fetcher(CREDIT_URL,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+env.ONEMIN_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model,messages,max_completion_tokens:maxTokens,store:false,...(effort!=='default'?{reasoning_effort:effort}:model===CREDIT_MODEL?{temperature}:{})}),signal:AbortSignal.timeout(16000)});
     result=await decode(response,false,validate,model);
    }
   }
   attempts.push({provider,model:result.model,outcome:'success',usage:result.usage});await report();
   return {status:200,data:{provider:provider==='openrouter'?'OpenRouter':provider==='1min'?'1min.AI':'OpenAI',...result}};
  }catch(e){
   if(['arcade_free_limit','arcade_fallback_limit','app_budget_exhausted'].includes(e?.message)){limited=true;reason='rate_limited';}
   else reason=reasonFor(e);
   attempts.push({provider,model,outcome:reason});
   if(terminal.has(reason)||['stale_policy','arcade_consent_or_policy_changed'].includes(e?.message))break;
  }
 }
 await report();
 return {status:reason==='refused'?422:limited&&reason==='rate_limited'?429:502,data:{error:reason==='refused'?'That request could not be completed. Try a different request.':friendly,reason}};
}

export async function runArcadeGeneration({env,fetcher,rpc,allowFallback,routingVersion=1,messages,maxTokens,temperature,compactPack=false,freeTimeout=22000,validate}){
 if(routingVersion===3)return runOrderedArcade({env,fetcher,rpc,messages,maxTokens,temperature,compactPack,freeTimeout,validate});
 if(!available(env.ROUTING_SERVICE_TOKEN)||(!available(env.OPENROUTER_API_KEY)&&!(allowFallback&&available(env.ONEMIN_API_KEY))))
  return {status:503,data:{error:'AI is temporarily unavailable. Regular games still work.'}};
 let claim;
 try{claim=await rpc('claim-arcade-free',{...(allowFallback?{fallback:true,ordered:true}:{}),includeModel:true},6500);if(claim.ok!==true)throw Error('invalid_claim')}
 catch(e){const limited=['arcade_free_limit','arcade_fallback_limit'].includes(e.message);return {status:limited?429:503,data:{error:limited?'AI has reached its request limit. Try later.':'AI is temporarily unavailable. Regular games still work.'}}}
 let ticket=allowFallback&&typeof claim.fallbackTicket==='string'&&available(env.ONEMIN_API_KEY)?claim.fallbackTicket:null;
 let requestedFree=typeof claim.freeModel==='string'&&claim.freeModel.endsWith(':free')?claim.freeModel:ARCADE_FREE_MODEL;
 const attempts=[];
 const report=async()=>{if(attempts.length)try{await rpc('report',{attempts},1800)}catch{}};
 let reason='provider_authentication';
 const failure=()=>({status:reason==='refused'?422:502,data:{error:reason==='refused'?'That request could not be completed. Try a different request.':friendly,reason}});
 // Paid-first requires an explicit ordered reservation from the trusted
 // router and v2 consent. Never infer authorization from a client field.
 async function paidAttempt(grant){
  const model=typeof grant.model==='string'&&/^[a-zA-Z0-9_.:/-]{1,160}$/.test(grant.model)?grant.model:CREDIT_MODEL;
  const effort=typeof grant.effort==='string'?grant.effort:'default';
  try{
   if(!available(env.ONEMIN_API_KEY))throw Error('provider_authentication');
   const response=await fetcher(CREDIT_URL,{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+env.ONEMIN_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({model,messages,max_completion_tokens:maxTokens,store:false,...(effort!=='default'?{reasoning_effort:effort}:model===CREDIT_MODEL?{temperature}:{})}),signal:AbortSignal.timeout(16000)});
   const result=await decode(response,false,validate,model);
   attempts.push({provider:'1min',model:result.model,outcome:'success',usage:result.usage});await report();
   return {status:200,data:{provider:'1min.AI',...result}};
  }catch(e){reason=reasonFor(e);attempts.push({provider:'1min',model,outcome:reason});return null;}
 }
 if(claim.primaryPaid===true){
  if(!allowFallback){return {status:503,data:{error:'AI is temporarily unavailable. Regular games still work.'}};}
  const result=await paidAttempt(claim);if(result)return result;
  if(terminal.has(reason)||claim.freeFallback!==true){await report();return failure();}
  // Recheck and reserve free capacity under the current policy. Do not ask
  // for a paid fallback ticket: a paid attempt already occurred.
  try{claim=await rpc('claim-arcade-free',{includeModel:true},4500);if(claim.ok!==true||claim.primaryPaid===true)throw Error('invalid_claim');}
  catch{await report();return failure();}
  ticket=null;requestedFree=typeof claim.freeModel==='string'&&claim.freeModel.endsWith(':free')?claim.freeModel:ARCADE_FREE_MODEL;
 }
 try{
  if(!available(env.OPENROUTER_API_KEY))throw Error('provider_authentication');
  const response=await arcadeFreeRequest(env,fetcher,{messages,max_tokens:maxTokens,temperature,compactPack},ticket?13000:freeTimeout,{primaryTimeout:ticket?8000:12000,managedModel:claim.freeModel});
  const result=await decode(response,true,validate,requestedFree);
  attempts.push({provider:'openrouter',model:result.model,outcome:'success',usage:result.usage});await report();
  return {status:200,data:{provider:'OpenRouter',...result}};
 }catch(e){reason=reasonFor(e);attempts.push({provider:'openrouter',model:requestedFree,outcome:reason});}
 if(ticket&&!terminal.has(reason)){
  // Recheck the current routing policy and atomically consume the ticket
  // before sending any credit-bearing request. Never retry a paid attempt.
  let grant;
  try{grant=await rpc('claim-arcade-fallback',{ticket,includeModel:true},4500);}catch{}
  if(grant?.ok===true){
   const result=await paidAttempt(grant);if(result)return result;
  }
 }
 await report();
 return {status:reason==='refused'?422:502,data:{error:reason==='refused'?'That request could not be completed. Try a different request.':friendly,reason}};
}
