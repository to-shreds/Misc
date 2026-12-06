import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validate,normalize,createHandler} from '../api/assist.mjs';
import {ARCADE_FREE_MODEL} from '../free-router.mjs';
const sample={players:[{name:'Mom',team:1},{name:'Dad',team:2},{name:'Scarlett',team:1},{name:'Logan',team:2}],teamNames:['Girls Rule','Girls Drool'],size:'5x9',matchSize:2,turnRule:'always'};
test('memory contract rejects unsupported size and teams',()=>{assert.ok(validate('arcade-memory',sample));assert.ok(!validate('arcade-memory',{...sample,size:'9x9'}));assert.ok(!validate('arcade-memory',{...sample,players:[{name:'Mom',team:9}]}));});
test('media contract rejects arbitrary keys and odd dimensions',()=>{assert.ok(validate('media',{settings:{outKind:'mp4',w:1280},summary:'ready'}));assert.ok(!validate('media',{settings:{run:'yes'},summary:'bad'}));assert.ok(!validate('media',{settings:{w:1279},summary:'bad'}));});
test('document consent required',()=>{assert.throws(()=>normalize({task:'comment-master',instruction:'review',context:'<w:p/>',consent:false}));assert.equal(normalize({task:'comment-master',instruction:'review',context:'<w:p/>',consent:true}).context,'<w:p/>');});
function mockRes(){return{statusCode:0,value:null,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(v){this.value=v;return this;},end(){return this;}}}
test('free first, fallback after invalid JSON, authorization before outbound',async()=>{
 const calls=[];const fetcher=async(url)=>{calls.push(url);return{ok:true,json:async()=>({choices:[{message:{content:calls.length===1?'invalid':JSON.stringify(sample)}}]})}};
 const env={AI_ACCESS_TOKEN:'test-token-01234567890123456789',OPENROUTER_API_KEY:'test',ONEMIN_API_KEY:'test'};
 const handler=createHandler({env,fetcher});
 const body={task:'arcade-memory',instruction:'setup',context:''};
 const unauthorized=mockRes();await handler({method:'POST',headers:{},body},unauthorized);assert.equal(unauthorized.statusCode,401);assert.equal(calls.length,0);
 const res=mockRes();await handler({method:'POST',headers:{authorization:'Bearer '+env.AI_ACCESS_TOKEN},body},res);assert.equal(res.statusCode,200);assert.equal(res.value.provider,'1min.AI');assert.equal(calls.length,2);assert.ok(calls[0].includes('openrouter.ai'));assert.ok(calls[1].includes('1min.ai'));
});

async function memoryResponse(proposal,instruction){
 const env={AI_ACCESS_TOKEN:'fixture-token-01234567890123456789',ONEMIN_API_KEY:'fixture'};
 const fetcher=async()=>({
  ok:true,
  json:async()=>({choices:[{message:{content:JSON.stringify(proposal)}}]})
 });
 const res=mockRes();
 await createHandler({env,fetcher})({
  method:'POST',
  headers:{authorization:'Bearer '+env.AI_ACCESS_TOKEN},
  body:{task:'arcade-memory',instruction,context:'{"turnRule":"miss","size":"4x4"}'}
 },res);
 assert.equal(res.statusCode,200);
 return res.value.result;
}

test('Memory applies the requested starter and alternates even when the provider used the old turn rule',async()=>{
 const grouped={
  ...sample,
  players:[sample.players[2],sample.players[0],sample.players[1],sample.players[3]],
  turnRule:'miss'
 };
 const result=await memoryResponse(
  grouped,
  'Scarlett and mom are Girls Rule, against dad and Logan, who are Girls Drool, alternating turns starting with mom, on the biggest board.'
 );
 assert.deepEqual(result,sample);
 assert.equal(grouped.turnRule,'miss');
});

test('Memory preserves explicit player order and the original keep-after-match rule',async()=>{
 const players=[sample.players[2],sample.players[0],sample.players[1],sample.players[3]];
 const result=await memoryResponse({...sample,players},'Keep playing after a match and play in this order: Scarlett, Mom, Dad, Logan.');
 assert.deepEqual(result.players,players);
 assert.equal(result.turnRule,'miss');
});

test('Retro recommendations require consent and a bounded, unique title catalog',()=>{
 const context=JSON.stringify({console:'Nintendo',entries:[{id:1,title:'Game A'},{id:2,title:'Game B'}]});
 const body={task:'arcade-recommendations',instruction:'two player games',context,consent:true};
 assert.equal(normalize(body).context,context);
 assert.throws(()=>normalize({...body,consent:false}));
 assert.throws(()=>normalize({...body,context:JSON.stringify({console:'Nintendo',entries:[{id:1,title:'A'},{id:1,title:'B'}]})}));
 assert.throws(()=>normalize({...body,context:JSON.stringify({console:'Nintendo',entries:[{id:1,title:'A',key:'private-path'}]})}));
 assert.ok(!validate('arcade-recommendations',{recommendations:[{id:1,reason:'A'},{id:1,reason:'B'}],summary:''}));
});
test('Retro recommendations fall back on invented IDs and return only catalog entries',async()=>{
 const calls=[],env={AI_ACCESS_TOKEN:'fixture-token-01234567890123456789',OPENROUTER_API_KEY:'fixture',ONEMIN_API_KEY:'fixture'};
 const body={task:'arcade-recommendations',instruction:'two players',context:JSON.stringify({console:'Nintendo',entries:[{id:1,title:'Game A'}]}),consent:true};
 const fetcher=async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return{ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({recommendations:[{id:calls.length===1?9:1,reason:'A match'}],summary:'Pick'})}}],usage:{total_tokens:12}})}};
 const handler=createHandler({env,fetcher});const res=mockRes();
 await handler({method:'POST',headers:{authorization:'Bearer '+env.AI_ACCESS_TOKEN},body},res);
 assert.equal(res.statusCode,200);assert.equal(res.value.provider,'1min.AI');assert.equal(res.value.result.recommendations[0].id,1);
 assert.equal(calls[0].body.model,'openrouter/free');assert.ok(calls[1].url.includes('1min.ai'));
 const rejected=mockRes();await handler({method:'POST',headers:{authorization:'Bearer '+env.AI_ACCESS_TOKEN},body:{...body,consent:false}},rejected);
 assert.equal(rejected.statusCode,400);assert.equal(calls.length,2);
});

test('configured live policy picks OpenAI for media and validates its output', async () => {
 const calls=[];
 const handler=createHandler({env:{AI_ACCESS_TOKEN:'fixture-auth-token-abcdefghijklmnopqrstuvwxyz',ONEMIN_API_KEY:'one',ROUTING_SERVICE_TOKEN:'routing-fixture'},
  fetcher:async(url,options)=>{
   assert.match(url,/pongbot-drill-generator\.vercel\.app\/api\/routing$/);
   const body=JSON.parse(options.body);calls.push(body.action);
   assert.equal(body.feature,'media');
   if(body.action==='policy')return Response.json({order:['openai','1min'],revision:2});
   if(body.action==='openai')return Response.json({text:'{"settings":{"outKind":"gif"},"summary":"GIF"}',model:'gpt-6-luna',usage:{total_tokens:44}});
   assert.equal(body.attempts[0].provider,'openai');
   return Response.json({ok:true});
  }});
 const res={setHeader(){},status(n){this.code=n;return this},json(body){this.body=body;return this}};
 await handler({method:'POST',headers:{authorization:'Bearer fixture-auth-token-abcdefghijklmnopqrstuvwxyz'},body:{task:'media',instruction:'GIF'}},res);
 assert.equal(res.code,200);
 assert.equal(res.body.provider,'OpenAI');
 assert.equal(res.body.result.settings.outKind,'gif');
 assert.deepEqual(calls,['policy','openai','report']);
});

test('tokenless Arcade setup is free-only, consent-gated and requires a durable quota claim',async()=>{
 const calls=[],env={OPENROUTER_API_KEY:'fixture',ONEMIN_API_KEY:'fixture',ROUTING_SERVICE_TOKEN:'routing-fixture'};
 const origin='https://to-shreds.github.io';
 let denied=false,invalid=false;
 const fetcher=async(url,options)=>{
  const body=JSON.parse(options.body);
  calls.push({url,body});
  if(url.includes('/api/routing')){
   if(body.action==='claim-arcade-free')return denied?Response.json({error:'arcade_free_limit'},{status:429}):Response.json({ok:true});
   assert.equal(body.action,'report');return Response.json({ok:true});
  }
  assert.match(url,/openrouter\.ai/);
  assert.equal(body.model,ARCADE_FREE_MODEL);assert.deepEqual(body.provider.max_price,{prompt:0,completion:0});
  assert.equal(body.provider.zdr,undefined);assert.equal(body.provider.allow_fallbacks,true);assert.equal(body.provider.data_collection,'deny');
  return Response.json({choices:[{message:{content:invalid?'invalid':JSON.stringify(sample)}}]});
 };
 const handler=createHandler({env,fetcher,arcadePublic:true});
 const body={task:'arcade-memory',instruction:'Four players',context:'',consent:true};
 async function send(b=body,o=origin){const res=mockRes();await handler({method:'POST',headers:{origin:o},body:b},res);return res;}
 assert.equal((await send({...body,task:'media'})).statusCode,400);
 assert.equal((await send({...body,consent:false})).statusCode,400);
 assert.equal((await send(body,'https://example.com')).statusCode,403);
 assert.equal(calls.length,0);
 assert.equal((await send()).statusCode,200);
 assert.deepEqual(calls.map(c=>c.body.action??'free'),['claim-arcade-free','free','report']);
 denied=true;assert.equal((await send()).statusCode,429);assert.equal(calls.length,4);
 denied=false;invalid=true;assert.equal((await send()).statusCode,502);
 assert.deepEqual(calls.slice(4).map(c=>c.body.action??'free'),['claim-arcade-free','free','report']);
 assert.equal(calls.some(c=>c.url.includes('1min.ai')||c.body.action==='openai'),false);
});

test('public recommendations accept a real bounded catalog with no credential and reject invented IDs',async()=>{
 const env={OPENROUTER_API_KEY:'fixture',ONEMIN_API_KEY:'never',ROUTING_SERVICE_TOKEN:'fixture'};
 let invalid=false;const calls=[];
 const handler=createHandler({env,arcadePublic:true,fetcher:async(url,opts)=>{
  const body=JSON.parse(opts.body);calls.push({url,body});
  if(url.includes('/api/routing'))return Response.json({ok:true});
  assert.match(url,/openrouter\.ai/);assert.equal(body.model,ARCADE_FREE_MODEL);
  return Response.json({choices:[{message:{content:JSON.stringify({recommendations:[{id:invalid?1800:1,reason:'Game choice'}],summary:'Try this'})}}]});
 }});
 const body={task:'arcade-recommendations',instruction:'Two players',context:JSON.stringify({console:'Nintendo',entries:Array.from({length:1047},(_,i)=>({id:i+1,title:'Game '+i}))}),consent:true};
 assert.ok(body.context.length>14000);
 async function send(b){const res=mockRes();await handler({method:'POST',headers:{origin:'https://to-shreds.github.io'},body:b},res);return res;}
 assert.equal((await send(body)).statusCode,200);
 invalid=true;assert.equal((await send(body)).statusCode,502);
 assert.equal(calls.some(c=>c.url.includes('1min.ai')||c.body.action==='openai'),false);
 const before=calls.length;assert.equal((await send({...body,context:'x'.repeat(100001)})).statusCode,400);assert.equal(calls.length,before);
});
test('public Arcade uses its working direct free key, never the incompatible relay or paid providers',async()=>{
 const env={OPENROUTER_API_KEY:'direct-fixture',ROUTING_FREE_TOKEN:'relay-fixture',ROUTING_SERVICE_TOKEN:'routing-fixture',ONEMIN_API_KEY:'never'};
 const calls=[];let code=200;
 const handler=createHandler({env,arcadePublic:true,fetcher:async(url,opts)=>{
  const body=JSON.parse(opts.body);calls.push({url,body});
  if(url.includes('/api/routing'))return Response.json({ok:true});
  assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(opts.headers.Authorization,'Bearer direct-fixture');
  assert.ok([ARCADE_FREE_MODEL,'openrouter/free'].includes(body.model));assert.deepEqual(body.provider,{allow_fallbacks:true,data_collection:'deny',max_price:{prompt:0,completion:0}});
  if(code!==200)return Response.json({error:{code}},{status:code});
  return Response.json({choices:[{message:{content:JSON.stringify(sample)}}],usage:{cost:0}});
 }});
 async function send(){const res=mockRes();await handler({method:'POST',headers:{origin:'https://to-shreds.github.io'},body:{task:'arcade-memory',instruction:'setup',context:'',consent:true}},res);return res;}
 assert.equal((await send()).statusCode,200);
 code=429;const r=await send();assert.equal(r.statusCode,502);assert.equal(r.value.reason,'rate_limited');
 assert.deepEqual(calls.filter(c=>c.url.includes('openrouter.ai')).map(c=>c.body.model),[ARCADE_FREE_MODEL,ARCADE_FREE_MODEL,'openrouter/free']);
 assert.equal(calls.some(c=>c.url.includes('/api/openrouter')||c.url.includes('1min.ai')||c.body.action==='openai'),false);
});

test('all five private shared apps try 1min before optional direct OpenAI and preserve validators',async()=>{
 const scenarios=[
  ['media','GIF','',{settings:{outKind:'gif'},summary:'Ready'}],
  ['html','Find a value','Example text',{answer:'Example',regex:null}],
  ['rename','Rename example','',{operation:'rename',pattern:'a',replacement:'b',scope:'filename',mode:'replace',summary:'Ready'}],
  ['utility','Choose a tool','',{steps:[{tool:'example',settings:{}}],summary:'Ready'}],
  ['comment-master','Review','<w:p/>',{answer:'A synthetic comment'}]
 ];
 for(const [task,instruction,context,result] of scenarios){
  const calls=[];
  const handler=createHandler({env:{AI_ACCESS_TOKEN:'fixture-token-abcdefghijklmnopqrstuvwxyz',OPENROUTER_API_KEY:'free',ONEMIN_API_KEY:'paid',ROUTING_SERVICE_TOKEN:'routing'},fetcher:async(url,opts)=>{
   const body=JSON.parse(opts.body);
   if(url.includes('/api/routing')){
    if(body.action==='policy')return Response.json({order:['openrouter','openai','1min']});
    if(body.action==='report')return Response.json({ok:true});
    assert.fail('Direct OpenAI should not be reached after successful 1min fallback');
   }
   calls.push(url);
   if(url.includes('openrouter.ai'))return Response.json({error:{code:503}},{status:503});
   assert.match(url,/api\.1min\.ai/);assert.equal(body.model,'gpt-4.1-mini');
   return Response.json({choices:[{message:{content:JSON.stringify(result)}}]});
  }});
  const res=mockRes();await handler({method:'POST',headers:{authorization:'Bearer fixture-token-abcdefghijklmnopqrstuvwxyz'},body:{task,instruction,context,consent:true}},res);
  assert.equal(res.statusCode,200,task);assert.equal(res.value.provider,'1min.AI');assert.deepEqual(res.value.result,result);assert.equal(calls.length,2);
 }
});
test('private free success, refusal, positive cost, and free-only policy never invoke 1min',async()=>{
 const good={settings:{outKind:'gif'},summary:'Ready'};
 for(const [reply,order,status] of [
  [Response.json({choices:[{message:{content:JSON.stringify(good)}}]}),['openrouter','1min'],200],
  [Response.json({error:{type:'moderation',code:400}},{status:400}),['openrouter','1min'],422],
  [Response.json({choices:[{message:{content:JSON.stringify(good)}}],usage:{cost:0.1}}),['openrouter','1min'],502],
  [Response.json({error:{code:503}},{status:503}),['openrouter'],502]
 ]){
  const handler=createHandler({env:{AI_ACCESS_TOKEN:'fixture-token-abcdefghijklmnopqrstuvwxyz',OPENROUTER_API_KEY:'free',ONEMIN_API_KEY:'paid',ROUTING_SERVICE_TOKEN:'routing'},fetcher:async(url,opts)=>{
   if(url.includes('/api/routing'))return Response.json(JSON.parse(opts.body).action==='policy'?{order}:{ok:true});
   assert.match(url,/openrouter\.ai/);return reply;
  }});
  const res=mockRes();await handler({method:'POST',headers:{authorization:'Bearer fixture-token-abcdefghijklmnopqrstuvwxyz'},body:{task:'media',instruction:'GIF',context:'',consent:true}},res);
  assert.equal(res.statusCode,status);
 }
});
