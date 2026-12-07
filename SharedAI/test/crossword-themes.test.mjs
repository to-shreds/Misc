import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize, validate, createHandler} from '../api/assist.mjs';
import {createDiagnostic} from '../api/diagnostic.mjs';
import {normalizeCrosswordContext, validateCrosswordResult} from '../crossword-themes.mjs';

const context = (size=15) => JSON.stringify({gridSize:size,mode:'brainstorm',themeDescription:'Letter play',entries:[],revealerPosition:'either',preferFamiliar:true});
const sample = () => ({summary:'A synthetic theme proposal for review.',ideas:[{title:'Letter play',mechanism:'Explore familiar letter phrases.',entries:[{answer:'ALPHABETSOUP',explanation:'A familiar letter phrase.',revealer:false},{answer:'MIXEDLETTERS',explanation:'A proposed revealer to review.',revealer:true}],concerns:['Review the consistency of the mechanism.']}]});
const body = () => ({task:'crossword-themes',instruction:'Suggest a theme about wordplay.',context:context(),consent:true});
const env = {AI_ACCESS_TOKEN:'fixture-private-token-abcdefghijklmnopqrstuvwxyz',ROUTING_SERVICE_TOKEN:'fixture-routing-token-abcdefghijklmnopqrstuvwxyz',ONEMIN_API_KEY:'fixture-provider'};
const res = () => ({statusCode:0,value:null,setHeader(){},status(code){this.statusCode=code;return this;},json(value){this.value=value;return this;},end(){return this;}});
const send = async (handler, requestBody=body(), headers={authorization:'Bearer '+env.AI_ACCESS_TOKEN}) => { const out=res(); await handler({method:'POST',headers,body:requestBody},out); return out; };

test('crossword context accepts 15/21 and rejects private-data or unsupported context fields', () => {
  assert.equal(normalizeCrosswordContext(context(15)).gridSize,15); assert.equal(normalizeCrosswordContext(context(21)).gridSize,21);
  assert.throws(()=>normalizeCrosswordContext(context(17)));
  assert.throws(()=>normalize({...body(),consent:false}));
  assert.throws(()=>normalize({...body(),context:JSON.stringify({...JSON.parse(context()),email:'private@example.test'})}));
  assert.throws(()=>normalize({...body(),context:JSON.stringify({...JSON.parse(context()),entries:[{answer:'A'.repeat(16),revealer:true}]})}));
  assert.equal(normalize(body()).task,'crossword-themes');
});

test('strict theme contract rejects grid instructions, duplicates, bad types and missing revealers', () => {
  assert.ok(validate('crossword-themes',sample(),context()));
  assert.ok(!validateCrosswordResult({...sample(),grid:[]},context()));
  for (const mutate of [
    value=>value.ideas[0].entries[1].answer='ALPHABETSOUP',
    value=>value.ideas[0].entries[1].revealer=false,
    value=>value.ideas[0].entries[0].revealer=true,
    value=>value.ideas[0].entries[1].revealer='true',
    value=>value.ideas[0].entries[0].answer='A'.repeat(16),
    value=>value.ideas[0].entries[0].answer='ALPHA BET',
    value=>value.ideas[0].coordinates=[1,2],
    value=>value.ideas[0].concerns=[null]
  ]) { const value=sample(); mutate(value); assert.ok(!validateCrosswordResult(value,context())); }
  const longer=sample(); longer.ideas[0].entries[0].answer='A'.repeat(16); assert.ok(validateCrosswordResult(longer,context(21)));
});

test('private authorization and consent are checked before any provider or router request', async () => {
  let calls=0; const handler=createHandler({env,fetcher:async()=>{calls++;throw Error('unexpected');}});
  assert.equal((await send(handler,body(),{})).statusCode,401);
  assert.equal((await send(handler,{...body(),consent:false})).statusCode,400);
  assert.equal((await send(handler,body(),{origin:'https://untrusted.example',authorization:'Bearer '+env.AI_ACCESS_TOKEN})).statusCode,403);
  assert.equal(calls,0);
  const publicHandler=createHandler({env,arcadePublic:true,fetcher:async()=>{calls++;throw Error('unexpected');}});
  assert.equal((await send(publicHandler,body(),{origin:'https://to-shreds.github.io'})).statusCode,400);
  assert.equal(calls,0);
});

test('crossword never uses unmanaged fallback and obeys the paused managed route', async () => {
  let calls=0;
  const absent=createHandler({env:{...env,ROUTING_SERVICE_TOKEN:''},fetcher:async()=>{calls++;throw Error('unexpected');}});
  assert.equal((await send(absent)).statusCode,503); assert.equal(calls,0);
  const paused=createHandler({env,fetcher:async(url,options)=>{calls++; const request=JSON.parse(options.body); assert.equal(request.action,'policy'); assert.equal(request.feature,'crossword-themes'); return Response.json({order:[]});}});
  assert.equal((await send(paused)).statusCode,503); assert.equal(calls,1);
});

test('managed OpenAI output is validated and attempts reported through the existing route', async () => {
  const calls=[];
  const handler=createHandler({env,fetcher:async(url,options)=>{
    assert.match(url,/pongbot-drill-generator\.vercel\.app\/api\/routing$/);
    const request=JSON.parse(options.body); calls.push(request.action); assert.equal(request.feature,'crossword-themes');
    if(request.action==='policy') return Response.json({order:['openai'],revision:7});
    if(request.action==='openai') { assert.equal(request.input.maxTokens,2600); return Response.json({text:JSON.stringify(sample()),model:'gpt-6-luna',usage:{total_tokens:40}}); }
    assert.equal(request.action,'report'); assert.equal(request.attempts[0].outcome,'success'); return Response.json({ok:true});
  }});
  const result=await send(handler); assert.equal(result.statusCode,200); assert.deepEqual(result.value.result,sample()); assert.deepEqual(calls,['policy','openai','report']);
});

test('invalid free output can fall back only to the next enabled managed provider', async () => {
  const calls=[];
  const handler=createHandler({env:{...env,OPENROUTER_API_KEY:'fixture'},fetcher:async(url,options)=>{
    const request=JSON.parse(options.body); calls.push(url);
    if(url.includes('/api/routing')) { if(request.action==='policy')return Response.json({order:['openrouter','1min'],oneMinModel:'gpt-4.1-mini'}); assert.equal(request.action,'report'); assert.equal(request.attempts[0].outcome,'invalid_output'); assert.equal(request.attempts[1].outcome,'success'); return Response.json({ok:true}); }
    if(url.includes('openrouter.ai')) {assert.deepEqual(request.provider.max_price,{prompt:0,completion:0});return Response.json({choices:[{message:{content:JSON.stringify({...sample(),grid:[]})}}]});}
    assert.match(url,/api\.1min\.ai/);return Response.json({choices:[{message:{content:JSON.stringify(sample())}}]});
  }});
  assert.equal((await send(handler)).statusCode,200); assert.equal(calls.filter(url=>url.includes('/api/routing')).length,2);
});

test('Project Manager diagnostics include crossword without weakening private auth', async () => {
  let providerCalls=0;
  const diagnostic=createDiagnostic({env,fetcher:async(url,options)=>{
    const request=JSON.parse(options.body);
    if(url.includes('/api/routing')) {if(request.action==='policy')return Response.json({order:['1min'],revision:9}); return Response.json({ok:true});}
    providerCalls++; assert.match(url,/api\.1min\.ai/); return Response.json({choices:[{message:{content:JSON.stringify(sample())}}]});
  }});
  const features=['media','html','rename','utility','comment-master','arcade-memory','arcade-settings','arcade-recommendations','arcade-game-bot','crossword-themes'];
  const inspected=await send(diagnostic,{action:'inspect',features},{authorization:'Bearer '+env.ROUTING_SERVICE_TOKEN});
  assert.equal(inspected.statusCode,200); assert.equal(inspected.value.rows.length,10); assert.equal(providerCalls,0);
  const tested=await send(diagnostic,{action:'test',feature:'crossword-themes',revision:9},{authorization:'Bearer '+env.ROUTING_SERVICE_TOKEN});
  assert.equal(tested.statusCode,200); assert.equal(tested.value.ok,true); assert.equal(tested.value.reason,'validated_sample'); assert.equal(providerCalls,1);
});
