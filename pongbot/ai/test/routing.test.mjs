import test from "node:test";
import assert from "node:assert/strict";
import { makeRouting, buildPaidRequest } from "../lib/routing.mjs";
import { createRoutingHandler } from "../api/routing.mjs";
import { memoryStore } from "./storage-fixture.mjs";

const at = Date.parse("2026-12-05T20:00:00Z");
const env = { VERCEL_ENV: "production", OPENAI_API_KEY: "fixture-key", ROUTING_ADMIN_TOKEN: "a".repeat(64),
  ROUTING_SHARED_TOKEN: "s".repeat(64), ROUTING_TORBOX_TOKEN: "t".repeat(64) };
const input = { messages: [{role:"user",content:"Make a tiny test."}], maxTokens: 200 };
const grant = (revision, capCents = 10_000, until = "2026-12-31") => ({revision,grant:{confirmed:true,capCents,until}});
const success = () => Response.json({status:"completed",usage:{input_tokens:20,output_tokens:20},
  output:[{type:"message",content:[{type:"output_text",text:"ok"}]}]});
const start = (overrides={}) => makeRouting({store:memoryStore(), env, now:()=>at, fetcher:success, ...overrides});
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
  await assert.rejects(r.save({revision:2,feature:"torbox",route:{strategy:"openai-first",model:"gpt-6-luna"}}),{code:"invalid_route"});
  await assert.rejects(r.save(grant(2,10001)),{code:"invalid_grant"});
});

test("OpenAI is gated by the grant, key fingerprint, pause and expiry",async()=>{
  let now=at, calls=0;
  const store=memoryStore(), fetcher=async()=>{calls++;return success()};
  const r=start({store,now:()=>now,fetcher});
  await assert.rejects(r.openAI("pongbot", input),{code:"grant_confirmation_required"});
  await r.save(grant(0));
  assert.equal((await r.openAI("pongbot", input)).text,"ok");
  const spent=(await r.status()).budget.spentMicros;
  assert.ok(spent>0);
  const rotated=start({store,env:{...env,OPENAI_API_KEY:"rotated-fixture-key"},fetcher});
  await assert.rejects(rotated.openAI("pongbot",input),{code:"grant_confirmation_required"});
  await r.save({revision:1,grant:{pause:true}});
  await assert.rejects(r.openAI("pongbot",input),{code:"grant_confirmation_required"});
  await r.save(grant(2));
  assert.equal((await r.status()).budget.spentMicros,spent);
  now=Date.parse("2026-12-31T00:00:00Z");
  await assert.rejects(r.openAI("pongbot",input),{code:"grant_confirmation_required"});
  assert.equal(calls,1);
});

test("simultaneous invocations cannot reserve against the same remaining dollar",async()=>{
  let release, entered;
  const running=new Promise(resolve=>{entered=resolve});
  const reply=new Promise(resolve=>{release=resolve});
  const r=start({fetcher:async()=>{entered();return reply}});
  await r.save({revision:0,feature:"pongbot",route:{strategy:"openai-first",model:"gpt-6.2-sol"}});
  await r.save(grant(1,2));
  const first=r.openAI("pongbot",input);
  await running;
  await assert.rejects(r.openAI("pongbot",input),{code:"app_budget_exhausted"});
  assert.ok((await r.status()).budget.reservedMicros>10000);
  release(success());
  await first;
  const status=await r.status();
  assert.equal(status.budget.reservedMicros,0);
  assert.equal(status.budget.spentMicros,240);
});

test("network failure retains the full reservation as spend and provider refusal is terminal",async()=>{
  let failure=true;
  const r=start({fetcher:async()=>{
    if(failure)throw Error("connection lost");
    return Response.json({status:"completed",output:[{type:"message",content:[{type:"refusal",refusal:"fixture"}]}]});
  }});
  await r.save(grant(0));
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
 await assert.rejects(r.save({revision:0,feature:'arcade-game-bot',route:{strategy:'credits-first',model:'gpt-6-luna'}}),{code:'invalid_route'});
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
