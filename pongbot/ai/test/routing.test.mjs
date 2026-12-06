import test from "node:test";
import assert from "node:assert/strict";
import { makeRouting, buildPaidRequest } from "../lib/routing.mjs";
import { createRoutingHandler } from "../api/routing.mjs";
import { memoryStore } from "./storage-fixture.mjs";

const at = Date.parse("2026-12-05T20:00:00Z");
const env = { VERCEL_ENV: "production", OPENAI_API_KEY: "fixture-key", ROUTING_ADMIN_TOKEN: "a".repeat(64),
  ROUTING_SHARED_TOKEN: "s".repeat(64), ROUTING_TORBOX_TOKEN: "t".repeat(64) };
const input = { messages: [{role:"user",content:"Make a tiny test."}], maxTokens: 200 };
const success = () => Response.json({status:"completed",usage:{input_tokens:20,output_tokens:20},
  output:[{type:"message",content:[{type:"output_text",text:"ok"}]}]});
const modelList = ids=>Response.json({data:ids.map(id=>({id,owned_by:"fixture"}))});
const start = (overrides={}) => makeRouting({store:memoryStore(), env, now:()=>at, fetcher:async(url)=>url.endsWith("/models")?modelList(["gpt-6-luna","gpt-6.2-sol"]):success(), ...overrides});
async function call(backend, action, key, args={}) {
  const res={headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(v){this.value=v;return this}};
  await backend({method:"POST",headers:{authorization:"Bearer "+key},body:{action,...args}},res);
  return res;
}

test("routing changes are versioned and can roll back without changing spending",async()=>{
  const r=start();
  assert.deepEqual((await r.policy("media")).order,["openrouter","1min"]);
  const updated=await r.save({revision:0,feature:"media",route:{strategy:"credits-first",model:"gpt-6.2-sol"}});
  assert.equal(updated.revision,1);
  assert.deepEqual((await r.policy("media")).order,["1min","openai"]);
  await assert.rejects(r.save({revision:0,feature:"media",rollback:true}),{code:"stale_policy"});
  await r.save({revision:1,feature:"media",rollback:true});
  assert.equal((await r.policy("media")).strategy,"free-first");
  await assert.rejects(r.save({revision:2,feature:"torbox",route:{strategy:"not-a-route",model:"gpt-6-luna"}}),{code:"invalid_route"});
  await assert.rejects(r.save({revision:2,grant:{confirmed:true,capCents:10001,until:"2026-12-31"}}),{code:"grant_obsolete"});
});

test("OpenAI starts automatically with a $100 Eastern calendar-month cap; key rotation and switches preserve spending",async()=>{
  let now=at, calls=0;
  const store=memoryStore(), fetcher=async()=>{calls++;return success()};
  const r=start({store,now:()=>now,fetcher});
  let status=await r.status();
  assert.equal(status.budget.active,true);assert.equal(status.budget.period,"2026-12");
  assert.equal(status.budget.limitCents,10000);assert.equal(status.budget.remainingMicros,100_000_000);
  assert.equal((await r.openAI("pongbot",input)).text,"ok");
  const spent=(await r.status()).budget.spentMicros;assert.ok(spent>0);
  const rotated=start({store,env:{...env,OPENAI_API_KEY:"rotated-fixture-key"},now:()=>now,fetcher});
  assert.equal((await rotated.status()).budget.spentMicros,spent);
  await rotated.openAI("pongbot",input);
  await r.save({revision:0,providerToggle:{provider:"openai",enabled:false}});
  await assert.rejects(rotated.openAI("pongbot",input),{code:"openai_disabled"});
  assert.equal((await r.status()).budget.spentMicros,spent*2);
  await r.save({revision:1,providerToggle:{provider:"openai",enabled:true}});
  now=Date.parse("2027-01-01T04:59:59Z");
  assert.equal((await r.status()).budget.spentMicros,spent*2);
  now=Date.parse("2027-01-01T05:00:00Z");
  status=await r.status();assert.equal(status.budget.period,"2027-01");assert.equal(status.budget.spentMicros,0);
  assert.equal(status.budget.remainingMicros,100_000_000);assert.equal(status.budget.active,true);
  await r.openAI("pongbot",input);assert.equal((await r.status()).budget.spentMicros,spent);
  assert.equal(calls,3);
  const missing=start({store,env:{VERCEL_ENV:"production"}});assert.equal((await missing.status()).budget.active,false);
  await assert.rejects(missing.openAI("pongbot",input),{code:"provider_not_configured"});
});

test("legacy grant data migrates conservatively without a new confirmation or clearing existing spend",async()=>{
  const store=memoryStore();
  await store.write({format:1,revision:7,routes:{},history:[],grant:{paused:true,until:at-1,capCents:10000,credential:"old"},spentMicros:12_345_678,pending:{legacy:{micros:2000,at}},metrics:{}},null);
  const r=start({store});const status=await r.status();
  assert.equal(status.budget.active,true);assert.equal(status.budget.spentMicros,12_345_678);assert.equal(status.budget.reservedMicros,2000);
  await r.openAI("pongbot",input);
  const saved=(await store.read()).state;assert.equal(saved.budgetMonth,"2026-12");assert.equal(saved.grant,undefined);
  assert.equal(saved.spentMicros,12_345_690);assert.equal(saved.pending.legacy.month,"2026-12");assert.equal(saved.revision,7);
});

test("requests crossing the Eastern month boundary settle against their original month, not the new allowance",async()=>{
  let now=Date.parse("2027-01-01T04:59:59Z"),release,entered;
  const running=new Promise(resolve=>{entered=resolve});
  const reply=new Promise(resolve=>{release=resolve});
  let calls=0;
  const r=start({now:()=>now,fetcher:async()=>{if(calls++===0){entered();return reply;}return success();}});
  const first=r.openAI("pongbot",input);await running;
  assert.ok((await r.status()).budget.reservedMicros>0);
  now+=2000;
  assert.equal((await r.status()).budget.remainingMicros,100_000_000);
  release(success());await first;
  assert.equal((await r.status()).budget.spentMicros,0);
  await r.openAI("pongbot",input);
  assert.equal((await r.status()).budget.spentMicros,12);
});

test("simultaneous invocations cannot reserve against the same remaining dollar",async()=>{
  let release, entered;
  const running=new Promise(resolve=>{entered=resolve});
  const reply=new Promise(resolve=>{release=resolve});
  const store=memoryStore();
  await store.write({format:1,revision:0,routes:{pongbot:{strategy:"openai-first",model:"gpt-6.2-sol"}},history:[],budgetMonth:"2026-12",spentMicros:99_980_000,pending:{},metrics:{}},null);
  const r=start({store,fetcher:async()=>{entered();return reply}});
  const first=r.openAI("pongbot",input);
  await running;
  await assert.rejects(r.openAI("pongbot",input),{code:"app_budget_exhausted"});
  assert.ok((await r.status()).budget.reservedMicros>10000);
  release(success());
  await first;
  const status=await r.status();
  assert.equal(status.budget.reservedMicros,0);
  assert.equal(status.budget.spentMicros,99_980_240);
});

test("network failure retains the full reservation as spend and provider refusal is terminal",async()=>{
  let failure=true;
  const r=start({fetcher:async()=>{
    if(failure)throw Error("connection lost");
    return Response.json({status:"completed",output:[{type:"message",content:[{type:"refusal",refusal:"fixture"}]}]});
  }});
  await assert.rejects(r.openAI("toolbox-text",input),{code:"provider_unavailable"});
  assert.ok((await r.status()).budget.spentMicros>0);
  failure=false;
  await assert.rejects(r.openAI("toolbox-text",input),{code:"refused"});
});

test("service tokens can only call their feature scopes and cannot change policy",async()=>{
  const r=start();
  const backend=createRoutingHandler({env,getRouting:()=>r});
  assert.equal((await call(backend,"status","invalid")).code,401);
  assert.equal((await call(backend,"status",env.ROUTING_ADMIN_TOKEN)).code,200);
  assert.equal((await call(backend,"policy",env.ROUTING_SHARED_TOKEN,{feature:"torbox"})).code,403);
  assert.equal((await call(backend,"save",env.ROUTING_SHARED_TOKEN,{feature:"media"})).code,400);
  assert.equal((await call(backend,"policy",env.ROUTING_SHARED_TOKEN,{feature:"media"})).value.strategy,"free-first");
  assert.equal((await call(backend,"policy",env.ROUTING_TORBOX_TOKEN,{feature:"pongbot"})).code,403);
  assert.throws(()=>buildPaidRequest({messages:[{role:"tool",content:"hidden"}],maxTokens:5},"gpt-6-luna"),{code:"incompatible_text_request"});
});

test('public Arcade quota is shared across tasks and instances, and respects the pause control',async()=>{
 let timestamp=at;
 const store=memoryStore();
 const first=start({store,now:()=>timestamp}),second=start({store,now:()=>timestamp});
 const outcomes=await Promise.allSettled(Array.from({length:5},(_,i)=>(i%2?first:second).claimArcadeFree(i%2?'arcade-memory':'arcade-settings')));
 assert.equal(outcomes.filter(o=>o.status==='fulfilled').length,4);
 assert.equal(outcomes.filter(o=>o.status==='rejected').length,1);
 await assert.rejects(first.claimArcadeFree('media'),{code:'feature_not_allowed'});
 timestamp+=60_001;
 for(let n=4;n<30;n++){
  await first.claimArcadeFree('arcade-memory');
  if(n%4===3)timestamp+=60_001;
 }
 await assert.rejects(second.claimArcadeFree('arcade-settings'),{code:'arcade_free_limit'});
 timestamp+=86_400_001;
 await second.claimArcadeFree('arcade-settings');
 await first.save({revision:0,feature:'arcade-memory',route:{strategy:'paused',model:'gpt-6-luna'}});
 await assert.rejects(second.claimArcadeFree('arcade-memory'),{code:'arcade_free_disabled'});
 const backend=createRoutingHandler({env,getRouting:()=>first});
 assert.equal((await call(backend,'claim-arcade-free',env.ROUTING_SHARED_TOKEN,{feature:'media'})).code,403);
 assert.equal((await call(backend,'claim-arcade-free',env.ROUTING_TORBOX_TOKEN,{feature:'arcade-settings'})).code,403);
});

test('all four public Arcade AI features share the existing quota and Game Bot can be paused',async()=>{
 const r=start();
 assert.deepEqual((await r.policy('arcade-game-bot')).order,['openrouter','1min']);
 for(const feature of ['arcade-memory','arcade-settings','arcade-recommendations','arcade-game-bot'])assert.deepEqual(await r.claimArcadeFree(feature),{ok:true});
 await assert.rejects(r.claimArcadeFree('arcade-game-bot'),{code:'arcade_free_limit'});
 await assert.rejects(r.save({revision:0,feature:'arcade-game-bot',route:{strategy:'unknown',model:'gpt-6-luna'}}),{code:'invalid_route'});
 const backend=createRoutingHandler({env,getRouting:()=>r});
 assert.equal((await call(backend,'claim-arcade-free',env.ROUTING_SHARED_TOKEN,{feature:'arcade-game-bot'})).code,429);
 await r.save({revision:0,feature:'arcade-game-bot',route:{strategy:'paused',model:'gpt-6-luna'}});
 await assert.rejects(r.claimArcadeFree('arcade-game-bot'),{code:'arcade_free_disabled'});
});

test('Arcade paid fallback tickets are feature-bound, single-use, policy-gated and expiring',async()=>{
 let timestamp=at;
 const r=start({now:()=>timestamp});
 const a=await r.claimArcadeFree('arcade-memory',true);
 assert.equal(a.ok,true);assert.match(a.fallbackTicket,/^[a-f0-9-]{36}$/);
 await assert.rejects(r.claimArcadeFallback('arcade-settings',a.fallbackTicket),{code:'invalid_fallback_ticket'});
 const results=await Promise.allSettled([r.claimArcadeFallback('arcade-memory',a.fallbackTicket),r.claimArcadeFallback('arcade-memory',a.fallbackTicket)]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(results.filter(x=>x.status==='rejected').length,1);
 const b=await r.claimArcadeFree('arcade-game-bot',true);
 await r.save({revision:0,feature:'arcade-game-bot',route:{strategy:'free-only',model:'gpt-6-luna'}});
 await assert.rejects(r.claimArcadeFallback('arcade-game-bot',b.fallbackTicket),{code:'arcade_fallback_disabled'});
 assert.deepEqual(await r.claimArcadeFree('arcade-game-bot',true),{ok:true,fallbackTicket:null});
 const c=await r.claimArcadeFree('arcade-settings',true);
 timestamp+=60001;
 await assert.rejects(r.claimArcadeFallback('arcade-settings',c.fallbackTicket),{code:'invalid_fallback_ticket'});
 const backend=createRoutingHandler({env,getRouting:()=>r});
 assert.equal((await call(backend,'claim-arcade-fallback',env.ROUTING_SHARED_TOKEN,{feature:'media',ticket:a.fallbackTicket})).code,403);
 assert.equal((await call(backend,'claim-arcade-fallback',env.ROUTING_TORBOX_TOKEN,{feature:'arcade-memory',ticket:a.fallbackTicket})).code,403);
});
test('Arcade fallback reservation preserves the rolling 30-generation cap and consumes a ticket once',async()=>{
 let timestamp=at;
 const r=start({now:()=>timestamp});
 for(let n=0;n<30;n++){
  const claim=await r.claimArcadeFree('arcade-memory',true);
  assert.deepEqual(await r.claimArcadeFallback('arcade-memory',claim.fallbackTicket),{ok:true});
  if(n%4===3)timestamp+=60001;
 }
 await assert.rejects(r.claimArcadeFree('arcade-settings',true),{code:'arcade_free_limit'});
 timestamp+=86400001;
 const claim=await r.claimArcadeFree('arcade-game-bot',true);
 assert.deepEqual(await r.claimArcadeFallback('arcade-game-bot',claim.fallbackTicket),{ok:true});
});


test("global provider switches preserve configured routes and deny stale fallback tickets", async () => {
  const state = {value:null,version:0};
  const store = {read:async()=>state.value?{state:structuredClone(state.value),etag:String(state.version)}:null,write:async(value,etag)=>{if(etag!==(state.value?String(state.version):null))return false;state.value=structuredClone(value);state.version++;return true;}};
  const r=makeRouting({store,env:{},now:()=>Date.UTC(2026,11,6)});
  let s=await r.status();assert.equal(s.providerEnabled["1min"],true);
  s=await r.save({revision:s.revision,providerToggle:{provider:"1min",enabled:false}});
  assert.deepEqual(s.features.media.order,["openrouter"]);assert.equal(s.features.media.strategy,"free-first");
  assert.equal((await r.claimArcadeFree("arcade-memory",true)).fallbackTicket,null);
  s=await r.save({revision:s.revision,providerToggle:{provider:"1min",enabled:true}});
  const ticket=(await r.claimArcadeFree("arcade-memory",true)).fallbackTicket;assert.ok(ticket);
  s=await r.save({revision:s.revision,providerToggle:{provider:"1min",enabled:false}});
  await assert.rejects(r.claimArcadeFallback("arcade-memory",ticket),{code:"arcade_fallback_disabled"});
  s=await r.save({revision:s.revision,providerToggle:{provider:"openrouter",enabled:false}});
  await assert.rejects(r.claimArcadeFree("arcade-memory"),{code:"arcade_free_disabled"});
  await assert.rejects(r.save({revision:0,providerToggle:{provider:"openrouter",enabled:true}}),{code:"stale_policy"});
});


test("provider connection checks are GET only, authenticated, and redact response data",async()=>{
 const requests=[];const r=makeRouting({store:{},env:{OPENROUTER_API_KEY:"router-secret",ONEMIN_API_KEY:"one-secret",OPENAI_API_KEY:"open-secret"},fetcher:async(url,opts)=>{requests.push({url,method:opts.method,auth:opts.headers.Authorization});return Response.json({data:url.includes("openrouter")?{label:"secret-label"}:[{id:"model"}]});}});
 for(const provider of ["openrouter","1min","openai"]){const result=await r.checkProvider(provider);assert.equal(result.ok,true);assert.equal(result.result,"authenticated");assert.equal(Object.hasOwn(result,"data"),false);}
 assert.equal(requests.every(r=>r.method==="GET"),true);assert.equal(requests[1].auth,"Bearer one-secret");assert.equal(requests[2].url,"https://api.openai.com/v1/models");
 const missing=makeRouting({store:{},env:{},fetcher:async()=>{throw Error("unexpected request")}});assert.equal((await missing.checkProvider("1min")).result,"not_configured");await assert.rejects(missing.checkProvider("invalid"),{code:"invalid_provider"});
 const denied=makeRouting({store:{},env:{ONEMIN_API_KEY:"test"},fetcher:async()=>Response.json({error:"secret"},{status:401})});assert.equal((await denied.checkProvider("1min")).result,"authentication_rejected");
});


test("live catalogs, compatible per-feature selections and atomic bulk selection",async()=>{
 const modelEnv={...env,ONEMIN_API_KEY:env.OPENAI_API_KEY};
 const calls=[];
 const r=start({env:modelEnv,fetcher:async(url,opts)=>{
  calls.push({url,method:opts.method});
  if(url.includes("api.1min.ai"))return modelList(["gpt-4.1-mini","gpt-6.2-sol","qwen3-max"]);
  if(url.endsWith("/models"))return modelList(["gpt-6-luna","gpt-6.2-astra","gpt-image-2.6-flare","unpriced-model"]);
  return success();
 }});
 const catalog=await r.catalog();
 assert.equal(catalog["1min"].ok,true);
 assert.equal(catalog.openai.reportedCount,4);
 assert.equal(catalog.openai.models.length,2);
 assert.ok(!catalog["1min"].models.find(x=>x.id==="qwen3-max").features.includes("pongbot"));
 assert.ok(catalog["1min"].models.find(x=>x.id==="qwen3-max").features.includes("media"));
 assert.ok(catalog.openai.models[0].features.includes("arcade-memory"));
 assert.equal((await r.policy("pongbot")).oneMinModel,"gpt-6.2-sol");
 let s=await r.save({revision:0,modelChange:{provider:"1min",feature:"media",model:"qwen3-max"}});
 assert.equal(s.features.media.oneMinModel,"qwen3-max");
 assert.equal(s.features.pongbot.oneMinModel,"gpt-6.2-sol");
 await assert.rejects(r.save({revision:s.revision,modelChange:{provider:"1min",feature:"all",model:"qwen3-max"}}),{code:"incompatible_model"});
 await assert.rejects(r.save({revision:s.revision,modelChange:{provider:"openai",feature:"all",model:"gpt-6.2-sol"}}),{code:"model_unavailable"});
 s=await r.save({revision:s.revision,modelChange:{provider:"1min",feature:"all",model:"gpt-4.1-mini"}});
 assert.equal(s.features.pongbot.oneMinModel,"gpt-4.1-mini");
 assert.equal(s.features.media.oneMinModel,"gpt-4.1-mini");
 assert.equal(s.features.media.strategy,"free-first");
 s=await r.save({revision:s.revision,modelChange:{provider:"openai",feature:"all",model:"gpt-6.2-astra"}});
 assert.equal(s.features.pongbot.model,"gpt-6.2-astra");
 assert.equal(s.features["arcade-memory"].model,"gpt-6.2-astra");
 assert.equal(s.budget.limitCents,10000);
 const ticket=(await r.claimArcadeFree("arcade-memory",true)).fallbackTicket;
 assert.equal((await r.claimArcadeFallback("arcade-memory",ticket,true)).model,"gpt-4.1-mini");
 await r.openAI("pongbot",input);
 assert.equal((await r.status()).budget.spentMicros,960);
 assert.ok(calls.filter(x=>x.url.endsWith("/models")).every(x=>x.method==="GET"));
 await assert.rejects(r.save({revision:0,modelChange:{provider:"1min",feature:"media",model:"gpt-4.1-mini"}}),{code:"stale_policy"});
 const backend=createRoutingHandler({env:modelEnv,getRouting:()=>r});
 assert.equal((await call(backend,"catalog",env.ROUTING_ADMIN_TOKEN)).code,200);
 assert.notEqual((await call(backend,"catalog",env.ROUTING_SHARED_TOKEN,{feature:"media"})).code,200);
});
test("failed catalog refresh cannot change model policy",async()=>{
 const r=start({env:{...env,ONEMIN_API_KEY:env.OPENAI_API_KEY},fetcher:async()=>Response.json({error:"fixture"},{status:401})});
 const catalog=await r.catalog();
 assert.equal(catalog["1min"].ok,false);
 assert.equal(catalog["1min"].reason,"authentication_rejected");
 await assert.rejects(r.save({revision:0,modelChange:{provider:"1min",feature:"all",model:"gpt-4.1-mini"}}),{code:"catalog_unavailable"});
 assert.equal((await r.status()).revision,0);
});


test("free catalogs exclude paid and schema-incompatible models; effort and backup persist atomically",async()=>{
 const liveEnv={...env,OPENROUTER_API_KEY:env.OPENAI_API_KEY,ONEMIN_API_KEY:env.OPENAI_API_KEY};
 const store=memoryStore(),calls=[];
 const free=(id,parameters=[],price="0")=>({id,pricing:{prompt:price,completion:price,request:"0"},architecture:{input_modalities:["text"],output_modalities:["text"]},supported_parameters:parameters});
 const r=start({store,env:liveEnv,fetcher:async(url,opts)=>{
  calls.push({url,method:opts.method,body:opts.body?JSON.parse(opts.body):null});
  if(url.includes("openrouter.ai"))return Response.json({data:[free("fixture/text:free"),free("fixture/schema:free",["structured_outputs","response_format"]),free("fixture/paid:free",["structured_outputs"],"0.01"),free("fixture/paid")]});
  if(url.includes("api.1min.ai"))return modelList(["gpt-6.2-sol","gpt-4.1-mini"]);
  if(url.endsWith("/models"))return modelList(["gpt-6-luna","gpt-6.2-sol"]);
  return success();
 }});
 const cat=await r.catalog();
 assert.deepEqual(cat.openrouter.models.map(x=>x.id),["auto","fixture/schema:free","fixture/text:free"]);
 assert.ok(!cat.openrouter.models.find(x=>x.id==="fixture/text:free").features.includes("pongbot"));
 await assert.rejects(r.save({revision:0,modelChange:{provider:"openrouter",feature:"pongbot",model:"fixture/text:free"}}),{code:"model_unavailable"});
 let s=await r.save({revision:0,modelChange:{provider:"openrouter",feature:"all",model:"fixture/schema:free"}});
 assert.equal(s.features.media.freeModel,"fixture/schema:free");
 assert.equal(s.features["toolbox-text"].freeModel,"fixture/schema:free");
 assert.equal((await r.claimArcadeFree("arcade-memory",true,true)).freeModel,"fixture/schema:free");
 const original=structuredClone(s.configuration);
 s=await r.save({revision:s.revision,effortChange:{provider:"openai",feature:"pongbot",effort:"high"}});
 assert.equal(s.features.pongbot.openAIEffort,"high");
 await r.openAI("pongbot",input);
 assert.equal(calls.at(-1).body.reasoning.effort,"high");
 assert.equal((await r.status()).monthlyUsage.pongbot.openai.reported,1);
 assert.equal((await r.status()).monthlyUsage.pongbot.openai.totalTokens,40);
 await assert.rejects(r.save({revision:s.revision,effortChange:{provider:"1min",feature:"media",effort:"high"}}),{code:"invalid_effort"});
 const changed=structuredClone(s.configuration);changed.routes.pongbot.oneMinEffort="medium";changed.providers.openai=false;
 s=await r.save({revision:s.revision,configuration:changed});
 assert.equal(s.features.pongbot.oneMinEffort,"medium");
 assert.equal(s.providerEnabled.openai,false);
 assert.equal(s.budget.spentMicros,12);
 s=await r.save({revision:s.revision,restoreConfiguration:true});
 assert.equal(s.providerEnabled.openai,true);
 assert.equal(s.features.pongbot.oneMinEffort,"default");
 s=await r.save({revision:s.revision,configuration:original});
 assert.equal(s.features.pongbot.openAIEffort,"default");
 assert.equal(s.budget.spentMicros,12);
 assert.ok(!JSON.stringify(s.configuration).includes("spentMicros"));
 assert.ok(!JSON.stringify(s.configuration).includes("fixture-key"));
});

test("monthly telemetry preserves unknown usage and failure reasons and resets separately from configuration",async()=>{
 let now=at;
 const r=start({now:()=>now});
 await r.report("media",[{provider:"1min",model:"gpt-4.1-mini",outcome:"rate_limited"},{provider:"openrouter",model:"openrouter/free",outcome:"success",usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}}]);
 let s=await r.status();
 assert.equal(s.monthlyUsage.media["1min"].unknown,1);
 assert.equal(s.monthlyUsage.media["1min"].reasons.rate_limited,1);
 assert.equal(s.monthlyUsage.media.openrouter.totalTokens,15);
 now=Date.parse("2027-01-01T05:00:00Z");s=await r.status();
 assert.deepEqual(s.monthlyUsage,{});assert.equal(s.metrics.media.providers["1min"].failure,1);
});

test("admin verification reads actual feature policy, rejects stale revisions and does not call inference",async()=>{
 const r=start(),state=await r.status();
 const backend=createRoutingHandler({env,getRouting:()=>r,fetcher:async(url,opts)=>{
  if(url.includes("/api/diagnostic")){
   const b=JSON.parse(opts.body);
   assert.equal(b.action,"inspect");
   return Response.json({version:"managed-ai-controls-v1",deployment:"fixture.vercel.app",rows:await Promise.all(b.features.map(async feature=>({feature,ok:true,route:await r.policy(feature)})))});
  }
  assert.equal(opts.method,"GET");return Response.json({managedControls:"managed-ai-controls-v1",deployment:"fixture.vercel.app"});
 }});
 const good=await call(backend,"verify",env.ROUTING_ADMIN_TOKEN,{revision:state.revision,features:["media","torbox","pongbot"]});
 assert.equal(good.code,200);assert.equal(good.value.ok,true);assert.equal(good.value.checks.length,3);
 const stale=await call(backend,"verify",env.ROUTING_ADMIN_TOKEN,{revision:123,features:["media"]});assert.equal(stale.value.ok,false);
 assert.notEqual((await call(backend,"verify",env.ROUTING_SHARED_TOKEN,{feature:"media",revision:0})).code,200);
});

test("managed three-provider routes accept every ordered subset and preserve global switches",async()=>{
 const r=start();
 const initial=await r.status();
 const orders=initial.strategyOrders;
 const expected=[[],["openrouter"],["1min"],["openai"],["openrouter","1min"],["openrouter","openai"],["1min","openrouter"],["1min","openai"],["openai","openrouter"],["openai","1min"],["openrouter","1min","openai"],["openrouter","openai","1min"],["1min","openrouter","openai"],["1min","openai","openrouter"],["openai","openrouter","1min"],["openai","1min","openrouter"]];
 assert.deepEqual(new Set(Object.values(orders).map(o=>o.join(","))),new Set(expected.map(o=>o.join(","))));
 let rev=initial.revision;
 for(const feature of Object.keys(initial.features)){
  for(const [strategy,order] of Object.entries(orders)){
   const status=await r.save({revision:rev++,feature,route:{strategy}});
   assert.deepEqual(status.features[feature].order,order,feature+" "+strategy);
   assert.deepEqual((await r.policy(feature)).order,order);
  }
 }
 await r.save({revision:rev++,feature:"torbox",route:{strategy:"credits-first"}});
 assert.deepEqual((await r.policy("torbox")).order,["1min","openai"]);
 await r.save({revision:rev++,providerToggle:{provider:"1min",enabled:false}});
 assert.deepEqual((await r.policy("torbox")).order,["openai"]);
 assert.equal((await r.policy("torbox")).strategy,"credits-first");
 await r.save({revision:rev++,providerToggle:{provider:"1min",enabled:true}});
 assert.deepEqual((await r.policy("torbox")).order,["1min","openai"]);
 for(const strategy of ["openai-only","1min-only","openai-first","credits-first","paused"]){
  const status=await r.save({revision:rev++,feature:"toolbox-text",route:{strategy}});
  assert.deepEqual(status.features["toolbox-text"].order,orders[strategy]);
 }
 await assert.rejects(r.save({revision:rev,feature:"toolbox-text",route:{strategy:"unknown"}}),{code:"invalid_route"});
 await assert.rejects(r.save({revision:rev,feature:"arcade-game-bot",route:{strategy:"unknown"}}),{code:"invalid_route"});
});

test("explicit Arcade paid-first claims require ordered v2 consent and preserve quotas and safe fallback",async()=>{
 let timestamp=at;
 const r=start({now:()=>timestamp});
 const features=["arcade-memory","arcade-settings","arcade-recommendations","arcade-game-bot"];
 let rev=0;
 for(const feature of features)await r.save({revision:rev++,feature,route:{strategy:"credits-openrouter"}});
 const legacy=await r.claimArcadeFree(features[0],true,true);
 assert.equal(legacy.fallbackTicket,null);
 assert.equal(legacy.primaryPaid,undefined);
 for(const feature of features){
  const claim=await r.claimArcadeFree(feature,true,true,true);
  assert.equal(claim.primaryPaid,true);assert.equal(claim.freeFallback,true);
  assert.equal(claim.model,"gpt-4.1-mini");
 }
 const limited=await r.claimArcadeFree(features[0],true,true,true);
 assert.equal(limited.primaryPaid,undefined);assert.equal(limited.fallbackTicket,null);
 await r.save({revision:rev++,feature:features[0],route:{strategy:"1min-only"}});
 await assert.rejects(r.claimArcadeFree(features[0],true,true,true),{code:"arcade_fallback_limit"});
 await assert.rejects(r.claimArcadeFree(features[0],true,true,false),{code:"arcade_free_disabled"});
 timestamp+=60001;
 assert.equal((await r.claimArcadeFree(features[0],true,true,true)).primaryPaid,true);
 await r.save({revision:rev++,providerToggle:{provider:"openrouter",enabled:false}});
 assert.deepEqual((await r.policy(features[0])).order,["1min"]);
 assert.equal((await r.claimArcadeFree(features[0],true,true,true)).freeFallback,false);
 await r.save({revision:rev++,providerToggle:{provider:"1min",enabled:false}});
 await assert.rejects(r.claimArcadeFree(features[0],true,true,true),{code:"arcade_free_disabled"});
 await r.save({revision:rev++,feature:features[1],route:{strategy:"free-first"}});
 await r.save({revision:rev++,providerToggle:{provider:"1min",enabled:true}});
 assert.deepEqual((await r.policy(features[1])).order,[]);
 await assert.rejects(r.claimArcadeFree(features[1],true,true,true),{code:"arcade_free_disabled"});
});

test("v3 Arcade uses the same atomic paid quota and monthly OpenAI cap, rejects legacy and stale consent",async()=>{
 const r=start();const feature="arcade-memory";
 let status=await r.save({revision:0,feature,route:{strategy:"openai-credits-openrouter"}});
 await assert.rejects(r.openAI(feature,input),{code:"arcade_consent_or_policy_changed"});
 await assert.rejects(r.openAI(feature,input,0),{code:"arcade_consent_or_policy_changed"});
 assert.equal((await r.openAI(feature,input,status.revision)).text,"ok");
 assert.ok((await r.status()).budget.spentMicros>0);
 assert.equal((await r.claimArcadeProvider(feature,"1min",status.revision)).ok,true);
 assert.equal((await r.claimArcadeProvider(feature,"1min",status.revision)).ok,true);
 assert.equal((await r.openAI(feature,input,status.revision)).text,"ok");
 await assert.rejects(r.openAI(feature,input,status.revision),{code:"arcade_fallback_limit"});
 assert.equal((await r.claimArcadeProvider(feature,"openrouter",status.revision)).ok,true);
 await assert.rejects(r.claimArcadeProvider(feature,"1min",0),{code:"stale_policy"});
 status=await r.save({revision:status.revision,feature,route:{strategy:"openai-only"}});
 await assert.rejects(r.claimArcadeProvider(feature,"1min",status.revision),{code:"provider_disabled"});
 await assert.rejects(r.claimArcadeFree(feature,true,true,true),{code:"arcade_free_disabled"});
 const backend=createRoutingHandler({env,getRouting:()=>r});
 assert.equal((await call(backend,"claim-arcade-provider",env.ROUTING_SHARED_TOKEN,{feature,provider:"1min",revision:status.revision})).code,403);
 assert.equal((await call(backend,"openai",env.ROUTING_SHARED_TOKEN,{feature,input,revision:status.revision})).code,403);
});
test("automatic Toolbox executes every provider in selected order and never spends through the free adapter",async()=>{
 const {automaticChat}=await import("../api/toolbox.mjs");
 const calls=[],reported=[];
 const body={messages:input.messages,max_completion_tokens:100};
 const providers=["openrouter","1min","openai"];
 function capture(){return {status(n){this.code=n;return this},json(v){this.value=v;return this}}}
 const fixture={...env,OPENROUTER_API_KEY:"free-fixture"};
 const reply=()=>Response.json({choices:[{message:{content:"READY"}}],model:"fixture",usage:{cost:0}});
 for(const order of [providers,["1min","openai","openrouter"],["openai","openrouter","1min"]]){
  calls.length=0;
  const res=capture();
  const routing={policy:async()=>({order,freeModel:"fixture/text:free",oneMinModel:"gpt-4.1-mini",model:"gpt-6-luna"}),openAI:async()=>{calls.push("openai");if(order.at(-1)!=="openai")throw Error("unavailable");return {text:"READY",model:"gpt-6-luna"}},report:async(_,a)=>reported.push(a)};
  await automaticChat(body,"paid-fixture",res,{env:fixture,getRouting:()=>routing,fetcher:async(url,opts)=>{const p=url.includes("openrouter")?"openrouter":"1min";calls.push(p);const data=JSON.parse(opts.body);if(p==="openrouter"){assert.equal(data.model,"fixture/text:free");assert.equal(data.provider.max_price.prompt,0);assert.equal(data.provider.max_price.completion,0);}return order.at(-1)===p?reply():Response.json({error:{code:"unavailable"}},{status:503})}});
  assert.deepEqual(calls,order);assert.equal(res.code,200);
 }
 const res=capture();calls.length=0;
 await automaticChat(body,null,res,{env:fixture,getRouting:()=>({policy:async()=>({order:["openrouter","openai"],freeModel:"auto"}),openAI:async()=>{assert.fail("unexpected paid fallback")},report:async()=>{}}),fetcher:async()=>Response.json({choices:[{message:{content:"answer"}}],usage:{cost:1}})});
 assert.equal(res.code,502);
});
