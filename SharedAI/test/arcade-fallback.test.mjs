import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandler} from '../api/assist.mjs';
import {createGameBotHandler} from '../api/game-bot.mjs';
import {ARCADE_FREE_MODEL} from '../free-router.mjs';
const env={OPENROUTER_API_KEY:'free-key',ONEMIN_API_KEY:'paid-key',ROUTING_SERVICE_TOKEN:'service'};
const memory={players:[{name:'A',team:1},{name:'B',team:2}],teamNames:[],size:'5x9',matchSize:2,turnRule:'always'};
const settings={settings:{difficulty:'hard'},summary:'Ready'};
const recommendations={recommendations:[{id:1,reason:'Co-op'}],summary:'Try this'};
const pack={type:'madlibs',level:'grade2',stories:[{title:'Zoo',slots:['animal','adjective','food','action'],template:'A {0} wore a {1} hat, ate {2}, and began {3}.'}]};
const response=(result,extra={})=>Response.json({choices:[{message:{content:JSON.stringify(result)}}],usage:{total_tokens:20,cost:0},...extra});
const bodyFor={
 'arcade-memory':{task:'arcade-memory',instruction:'Two players A and B',context:'',consent:true,routingVersion:2},
 'arcade-settings':{task:'arcade-settings',instruction:'Hard',context:JSON.stringify({game:'Chess',choices:[{id:'difficulty',options:[{value:'hard'}]}]}),consent:true,routingVersion:2},
 'arcade-recommendations':{task:'arcade-recommendations',instruction:'Co-op',context:JSON.stringify({console:'NES',entries:[{id:1,title:'Contra'}]}),consent:true,routingVersion:2},
 'arcade-game-bot':{type:'madlibs',level:'grade2',topic:'animals',consent:true,routingVersion:2}
};
async function invoke(feature,{free=()=>Response.json({error:{code:503}},{status:503}),paid,permit=true,ticket=true,model,primaryPaid=false,freeFallback=true,body=bodyFor[feature],config=env}={}){
 const calls=[],reports=[];
 const fetcher=async(url,opts)=>{
  const payload=JSON.parse(opts.body);calls.push({url,payload});
  if(url.includes('/api/routing')){
   assert.equal(payload.feature,feature);
   if(payload.action==='claim-arcade-free'){
    if(primaryPaid&&payload.ordered&&payload.fallback)return Response.json({ok:true,primaryPaid:true,freeFallback,model:model??'gpt-4.1-mini'});
    return Response.json({ok:true,...(payload.fallback&&ticket&&!primaryPaid?{fallbackTicket:'fixture-ticket'}:{})});
   }
   if(payload.action==='claim-arcade-fallback'){assert.equal(payload.ticket,'fixture-ticket');return permit?Response.json({ok:true,...(model?{model}:{})}):Response.json({error:'arcade_fallback_disabled'},{status:503});}
   if(payload.action==='report'){reports.push(payload.attempts);return Response.json({ok:true});}
   assert.fail('Unexpected routing action');
  }
  if(url.includes('openrouter.ai')){assert.equal(opts.headers.Authorization,'Bearer free-key');assert.equal(payload.provider.max_price.prompt,0);return free();}
  assert.equal(url,'https://api.1min.ai/openai/v1/chat/completions');assert.equal(opts.headers.Authorization,'Bearer paid-key');assert.equal(payload.model,model??'gpt-4.1-mini');assert.equal(payload.store,false);if(model)assert.equal(payload.temperature,undefined);
  return paid();
 };
 const handler=feature==='arcade-game-bot'?createGameBotHandler({env:config,fetcher}):createHandler({env:config,fetcher,arcadePublic:true});
 const res={setHeader(){},status(code){this.code=code;return this},json(data){this.data=data;return this},end(){return this}};
 await handler({method:'POST',headers:{origin:'https://to-shreds.github.io'},body},res);
 return {res,calls,reports};
}
const countPaid=x=>x.calls.filter(c=>c.url.includes('1min.ai')).length;
test('each public Arcade feature seamlessly uses its validated 1min result after free provider failure',async()=>{
 for(const [feature,value] of Object.entries({'arcade-memory':memory,'arcade-settings':settings,'arcade-recommendations':recommendations,'arcade-game-bot':pack})){
  const out=await invoke(feature,{paid:()=>response(value)});
  assert.equal(out.res.code,200,feature);assert.equal(out.res.data.provider,'1min.AI');
  assert.deepEqual(out.res.data.result??out.res.data.pack,value);
  assert.equal(countPaid(out),1);assert.equal(out.calls.filter(c=>c.payload.action==='claim-arcade-free').length,1);
  assert.equal(out.calls.filter(c=>c.payload.action==='claim-arcade-fallback').length,1);
  assert.deepEqual(out.reports[0].map(a=>[a.provider,a.outcome]),[['openrouter','provider_unavailable'],['1min','success']]);
  if(feature==='arcade-game-bot')assert.equal(out.res.data.reviewRequired,true);
 }
});
test('success, refusal, nonzero free cost and legacy consent never invoke paid fallback',async()=>{
 for(const [free,expected] of [[()=>response(memory),200],[()=>Response.json({choices:[{message:{refusal:'refused'}}]}),422],[()=>response(memory,{usage:{cost:0.01}}),502]]){
  const out=await invoke('arcade-memory',{free,paid:()=>assert.fail('paid')});
  assert.equal(out.res.code,expected);assert.equal(countPaid(out),0);
 }
 const {routingVersion,...legacy}=bodyFor['arcade-memory'];
 const out=await invoke('arcade-memory',{body:legacy,paid:()=>assert.fail('legacy paid')});
 assert.equal(out.res.code,502);assert.equal(countPaid(out),0);
});
test('invalid controls, nonexistent recommendations, and free timeout fall back; invalid paid result stays rejected',async()=>{
 for(const [feature,free,paid] of [
  ['arcade-settings',()=>response({settings:{difficulty:'impossible'},summary:'bad'}),()=>response(settings)],
  ['arcade-recommendations',()=>response({recommendations:[{id:2,reason:'bad'}],summary:'bad'}),()=>response(recommendations)],
  ['arcade-memory',()=>{throw Object.assign(Error('timed out'),{name:'TimeoutError'})},()=>response(memory)]
 ]){
  const out=await invoke(feature,{free,paid});assert.equal(out.res.code,200);assert.equal(countPaid(out),1);
 }
 const out=await invoke('arcade-game-bot',{paid:()=>response({invalid:true})});
 assert.equal(out.res.code,502);assert.equal(countPaid(out),1);
 assert.doesNotMatch(out.res.data.error,/1min|OpenRouter|key|token/i);
});
test('missing key, policy pause and denied fallback reservation never bypass guard',async()=>{
 const a=await invoke('arcade-memory',{config:{...env,OPENROUTER_API_KEY:''},paid:()=>response(memory)});assert.equal(a.res.code,200);assert.equal(countPaid(a),1);
 for(const opts of [{permit:false},{ticket:false},{config:{...env,ONEMIN_API_KEY:''}}]){
  const out=await invoke('arcade-memory',{...opts,paid:()=>assert.fail('not allowed')});assert.equal(out.res.code,502);assert.equal(countPaid(out),0);
 }
});

test('public Arcade fallback uses the model returned by the authorized ticket claim',async()=>{
 const out=await invoke('arcade-memory',{model:'gpt-6-luna',paid:()=>response(memory)});
 assert.equal(out.res.code,200);assert.equal(out.res.data.model,'gpt-6-luna');
 assert.equal(out.calls.find(c=>c.payload.action==='claim-arcade-fallback').payload.includeModel,true);
 assert.equal(out.reports[0].find(a=>a.provider==='1min').model,'gpt-6-luna');
});

test('paid-first uses the reserved model, then only the separately authorized free fallback',async()=>{
 for(const [feature,value] of Object.entries({'arcade-memory':memory,'arcade-settings':settings,'arcade-recommendations':recommendations,'arcade-game-bot':pack})){
  const out=await invoke(feature,{primaryPaid:true,paid:()=>response(value),free:()=>assert.fail('free should not run')});
  assert.equal(out.res.code,200);assert.equal(out.res.data.provider,'1min.AI');assert.equal(countPaid(out),1);
  assert.equal(out.calls.some(c=>c.payload.action==='claim-arcade-fallback'),false);
  const fallback=await invoke(feature,{primaryPaid:true,paid:()=>Response.json({error:{code:503}},{status:503}),free:()=>response(value)});
  assert.equal(fallback.res.code,200);assert.equal(fallback.res.data.provider,feature==='arcade-game-bot'?'OpenRouter Free':'OpenRouter');
  assert.equal(countPaid(fallback),1);assert.deepEqual(fallback.reports[0].map(a=>a.provider),['1min','openrouter']);
  assert.equal(fallback.calls.filter(c=>c.payload.action==='claim-arcade-free').length,2);
 }
 const only=await invoke('arcade-memory',{primaryPaid:true,freeFallback:false,paid:()=>Response.json({error:{code:503}},{status:503}),free:()=>assert.fail('disabled free provider')});
 assert.equal(only.res.code,502);assert.equal(countPaid(only),1);
 const refusal=await invoke('arcade-memory',{primaryPaid:true,paid:()=>Response.json({choices:[{message:{refusal:'declined'}}]}),free:()=>assert.fail('refusal must stop')});
 assert.equal(refusal.res.code,422);
 const {routingVersion,...legacy}=bodyFor['arcade-memory'];
 const old=await invoke('arcade-memory',{body:legacy,primaryPaid:true,paid:()=>assert.fail('legacy paid'),free:()=>response(memory)});
 assert.equal(old.res.code,200);assert.equal(countPaid(old),0);
});

test('v3 Arcade follows all three provider orders, with validated direct OpenAI and terminal refusals',async()=>{
 const values={'arcade-memory':memory,'arcade-settings':settings,'arcade-recommendations':recommendations,'arcade-game-bot':pack};
 const orders=[['openrouter','1min','openai'],['openrouter','openai','1min'],['1min','openrouter','openai'],['1min','openai','openrouter'],['openai','1min','openrouter'],['openai','openrouter','1min'],['openai'],['1min'],['openrouter']];
 for(const [feature,value] of Object.entries(values))for(const order of orders){
  const calls=[];
  const fetcher=async(url,opts)=>{
   const b=JSON.parse(opts.body);
   if(url.includes('/api/routing')){
    if(b.action==='policy')return Response.json({order,revision:9,model:'gpt-6-luna'});
    if(b.action==='claim-arcade-provider'){assert.equal(b.routingVersion,3);assert.equal(b.revision,9);return Response.json({ok:true,freeModel:'fixture/text:free',model:'gpt-4.1-mini',effort:'default'});}
    if(b.action==='report')return Response.json({ok:true});
    if(b.action==='openai'){calls.push('openai');assert.equal(b.routingVersion,3);assert.equal(b.revision,9);assert.equal(b.input.format.type,'json_object');return order.at(-1)==='openai'?Response.json({text:JSON.stringify(value),model:'gpt-6-luna'}):Response.json({error:'provider_unavailable'},{status:503});}
    assert.fail('unexpected action '+b.action);
   }
   const p=url.includes('openrouter')?'openrouter':'1min';calls.push(p);
   if(p==='openrouter')assert.equal(b.provider.max_price.prompt,0);
   return order.at(-1)===p?response(value):Response.json({error:{code:400}},{status:400});
  };
  const handler=feature==='arcade-game-bot'?createGameBotHandler({env,fetcher}):createHandler({env,fetcher,arcadePublic:true});
  const res={setHeader(){},status(code){this.code=code;return this},json(data){this.data=data;return this},end(){return this}};
  await handler({method:'POST',headers:{origin:'https://to-shreds.github.io'},body:{...bodyFor[feature],routingVersion:3}},res);
  assert.equal(res.code,200,feature+' '+order);assert.deepEqual(calls,order);
  assert.deepEqual(res.data.result??res.data.pack,value);
 }
 const calls=[];
 const fetcher=async(url,opts)=>{const b=JSON.parse(opts.body);calls.push(b.action);if(b.action==='policy')return Response.json({order:['openai','1min'],revision:9});if(b.action==='openai')return Response.json({error:'refused'},{status:422});if(b.action==='report')return Response.json({ok:true});assert.fail('must not fall back after refusal')};
 const handler=createHandler({env,fetcher,arcadePublic:true});
 const res={setHeader(){},status(code){this.code=code;return this},json(data){this.data=data;return this},end(){return this}};
 await handler({method:'POST',headers:{origin:'https://to-shreds.github.io'},body:{...bodyFor['arcade-memory'],routingVersion:3}},res);
 assert.equal(res.code,422);assert.deepEqual(calls,['policy','openai','report']);
});
