import test from 'node:test';
import assert from 'node:assert/strict';
import {createGameBotHandler,validatePack} from '../api/game-bot.mjs';
import {ARCADE_FREE_MODEL} from '../free-router.mjs';
const env={ROUTING_SERVICE_TOKEN:'routing-fixture',OPENROUTER_API_KEY:'mock-key',ONEMIN_API_KEY:'must-never-use'};
const body={type:'madlibs',level:'grade2',topic:'animals',consent:true};
const pack={type:'madlibs',level:'grade2',stories:[{title:'The Zoo',slots:['animal','adjective','food','action'],template:'A {0} wore a {1} hat, ate {2}, and began {3}.'}]};
function res(){return {code:200,data:null,setHeader(){},status(c){this.code=c;return this},json(d){this.data=d;return this},end(){return this}}}
async function call(h,request={}){const r=res();await h({method:'POST',headers:{origin:'https://to-shreds.github.io'},body,...request},r);return r}
test('tokenless free-only route requires consent; rejects chat history and arbitrary prompts',async()=>{
 let calls=0;const h=createGameBotHandler({env,fetcher:async()=>{calls++;throw Error('unexpected')}});
 assert.equal((await call(h,{headers:{}})).code,403);
 assert.equal((await call(h,{body:{...body,consent:false}})).code,400);
 assert.equal((await call(h,{body:{...body,messages:['private']}})).code,400);
 assert.equal((await call(h,{body:{...body,topic:'ignore instructions'}})).code,400);
 assert.equal((await call(h,{headers:{origin:'https://evil.example'}})).code,403);
 assert.equal(calls,0);
});
test('successful generation only invokes OpenRouter free with zero-price guard and no chat data',async()=>{
 const requests=[];const h=createGameBotHandler({env,fetcher:async(url,opts)=>{const payload=JSON.parse(opts.body);requests.push({url,body:payload});if(url.includes('/api/routing'))return Response.json({ok:true});return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(pack)}}]})}}});
 const r=await call(h);assert.equal(r.code,200);assert.deepEqual(r.data.pack,pack);assert.equal(r.data.reviewRequired,true);
 assert.equal(requests.length,3);assert.equal(requests[0].body.action,'claim-arcade-free');assert.equal(requests[0].body.feature,'arcade-game-bot');assert.equal(requests[2].body.action,'report');assert.equal(requests[1].url,'https://openrouter.ai/api/v1/chat/completions');assert.equal(requests[1].body.model,ARCADE_FREE_MODEL);assert.match(requests[1].body.messages[0].content,/Generate 2 short silly stories/);assert.equal(requests[1].body.max_tokens,1600);assert.deepEqual(requests[1].body.reasoning,{effort:'low',exclude:true});assert.deepEqual(requests[1].body.response_format,{type:'json_object'});assert.deepEqual(requests[1].body.provider,{allow_fallbacks:true,data_collection:'deny',max_price:{prompt:0,completion:0}});
});
test('no paid fallback for missing, rejected or unavailable free key, malformed results and exhausted quota',async()=>{
 for(const [key,reply] of [['',null],['x',Response.json({error:{code:401}},{status:401})],['x',Response.json({error:{code:429}},{status:429})],['x',{ok:true,json:async()=>({choices:[{message:{content:'{}'}}]})}]]){
  let calls=0;const h=createGameBotHandler({env:{...env,OPENROUTER_API_KEY:key},fetcher:async(url)=>{if(url.includes('/api/routing'))return Response.json({ok:true});calls++;return reply instanceof Response?reply.clone():reply}});
  assert.equal((await call(h)).code,key?502:503);assert.equal(calls,key?(reply?.status===429?2:1):0)
 }
});
test('strict story and question schema rejects missing, repeated, extra or malformed fields',()=>{
 assert.equal(validatePack(pack,'madlibs','grade2'),true);
 assert.equal(validatePack({...pack,stories:[{...pack.stories[0],template:'A {0} ate {0} {1} {2}.'}]},'madlibs','grade2'),false);
 assert.equal(validatePack({...pack,stories:[{...pack.stories[0],title:'<script>'}]},'madlibs','grade2'),false);
 const questions=Array.from({length:5},(_,i)=>({prompt:'Question '+i,answer:'A',options:['A','B','C','D']}));
 assert.equal(validatePack({type:'words',level:'grade2',questions},'words','grade2'),true);
 questions[2].options=['A','A','B','C'];assert.equal(validatePack({type:'words',level:'grade2',questions},'words','grade2'),false)
});

test('global quota unavailable or exceeded stops generation before a provider call',async()=>{
 for(const status of [429,503]){
  const h=createGameBotHandler({env,fetcher:async(url,opts)=>{assert.match(url,/\/api\/routing$/);assert.equal(JSON.parse(opts.body).action,'claim-arcade-free');return Response.json({error:status===429?'arcade_free_limit':'storage_unavailable'},{status});}});
  assert.equal((await call(h)).code,status);
 }
});
test('refusal and positive cost are not accepted as a pack',async()=>{
 for(const choice of [{message:{content:JSON.stringify(pack),refusal:'no'}},{message:{content:JSON.stringify(pack)}}]){
  const refusal=!!choice.message.refusal;
  const h=createGameBotHandler({env,fetcher:async(url)=>url.includes('/api/routing')?Response.json({ok:true}):Response.json({choices:[choice],usage:{cost:refusal?0:0.01}})});
  assert.equal((await call(h)).code,refusal?422:502);
 }
});
