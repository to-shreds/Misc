import test from "node:test";
import assert from "node:assert/strict";
import { createGenerator } from "../api/generate.mjs";
import { makeRouting } from "../lib/routing.mjs";
import { memoryStore } from "./storage-fixture.mjs";
const saved={...process.env};
const ctx={sport:"Padel",ballType:"padelDefault",position:103,model:"AURA",productSeries:"A28"};
const draft={name:"Overhead and volley",warnings:[],shots:[[4.5,0,2,85,3,3.5,3],[6,0,0,37,-1,3,1]]};
const freeUrl="https://openrouter.ai/api/v1/chat/completions", oneUrl="https://api.1min.ai/openai/v1/chat/completions", directUrl="https://api.openai.com/v1/responses";
const token="fixture-studio-token-abcdefghijklmnopqrstuvwxyz";
const chat=(value=draft,other={})=>Response.json({model:"fixture/free-model:free",choices:[{finish_reason:"stop",message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:150,completion_tokens:60,total_tokens:210,cost:0},...other});
const responses=(value=draft)=>Response.json({status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(value)}]}],usage:{input_tokens:150,output_tokens:60,total_tokens:210}});
async function run(replies,{free=true,method="POST",auth=true,origin="https://to-shreds.github.io",context=ctx,strategy="free-first",spentMicros=0,oneMinModel="gpt-6.2-sol"}={}){
 const originalFetch=globalThis.fetch;
 const calls=[];
 Object.assign(process.env,{ONEMIN_API_KEY:"fixture-one",OPENAI_API_KEY:"fixture-direct",STUDIO_ACCESS_TOKEN:token});
 if(free)process.env.OPENROUTER_API_KEY="fixture-free";else delete process.env.OPENROUTER_API_KEY;
 delete process.env.STUDIO_ORIGIN;
 globalThis.fetch=async(url,options)=>{calls.push({url,body:JSON.parse(options.body),headers:options.headers});const reply=replies.shift();assert.ok(reply,"unexpected provider request");return typeof reply==="function"?reply():reply;};
 const store=memoryStore();
 if(spentMicros||oneMinModel!=="gpt-6.2-sol")await store.write({format:1,revision:0,routes:{pongbot:{strategy:"openai-first",model:"gpt-6-luna",oneMinModel}},history:[],budgetMonth:"2026-12",spentMicros,pending:{},metrics:{}},null);
 const router=makeRouting({store,env:{...process.env,VERCEL_ENV:"production"},
  now:()=>Date.parse("2026-12-05T20:00:00Z"),fetcher:globalThis.fetch});
 await router.save({revision:0,feature:"pongbot",route:{strategy,model:"gpt-6-luna"}});
 const handler=createGenerator({getRouting:()=>router});
 const res={statusCode:0,headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.statusCode=code;return this},json(value){this.value=value;return this},end(){return this}};
 try{await handler({method,headers:{origin,authorization:auth?"Bearer "+token:"Bearer wrong"},body:{description:"Three moderate high feeds followed by a volley",context}},res);return {...res,calls};}
 finally{globalThis.fetch=originalFetch;for(const k of ["OPENROUTER_API_KEY","ONEMIN_API_KEY","OPENAI_API_KEY","STUDIO_ACCESS_TOKEN","STUDIO_ORIGIN"]){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k]}}
}
test("free first, strict schema, only one call, correct mapped shots and usage",async()=>{
 const r=await run([chat()]);assert.equal(r.statusCode,200);assert.equal(r.value.generation.provider,"OpenRouter Free");assert.equal(r.value.generation.model,"fixture/free-model:free");
 assert.deepEqual(r.calls.map(c=>c.url),[freeUrl]);assert.equal(r.calls[0].body.model,"openrouter/free");assert.equal(r.calls[0].body.provider.require_parameters,true);assert.equal(r.calls[0].body.response_format.json_schema.strict,true);
 assert.equal(r.value.attempts[0].inputTokens,150);assert.equal(r.value.attempts[0].outputTokens,60);assert.equal(r.value.shots[0].repeatNum,3);assert.equal(r.value.shots[0].arc,85);assert.equal(r.value.summary,"2 shot settings, 4 balls per sequence.");assert.match(r.value.warnings.at(-1),/not physically validated/);
});
test("missing optional free key preserves existing 1min path",async()=>{
 const r=await run([chat()],{free:false});assert.equal(r.statusCode,200);assert.equal(r.value.generation.provider,"1min.AI");assert.deepEqual(r.calls.map(c=>c.url),[oneUrl]);assert.equal(r.calls[0].body.model,"gpt-6.2-sol");assert.equal(r.calls[0].body.reasoning_effort,"low");
});
test("free rate limit, network failure, incomplete output and invalid rows each fall back once",async()=>{
 for(const failure of [()=>Response.json({error:{code:429}},{status:429}),()=>{throw Error("network")},()=>chat(draft,{choices:[{finish_reason:"length",message:{content:"{"}}]}),()=>chat({...draft,shots:[[4,0,0,40,0,1,1]]}),()=>chat({...draft,shots:[[4,0,1.5,40,0,3,1]]}),()=>chat({...draft,shots:[[4,0,0,40,0,3,11]]}),()=>chat({...draft,shots:Array(31).fill(draft.shots[0])}),()=>chat({...draft,shots:[[4,0,0,40,0,3]]})]){
  const r=await run([failure,chat()]);assert.equal(r.statusCode,200);assert.equal(r.value.generation.provider,"1min.AI");assert.equal(typeof r.value.generation.fallbackReason,"string");assert.deepEqual(r.calls.map(c=>c.url),[freeUrl,oneUrl]);assert.equal(r.value.attempts.length,2);
 }
});
test("OpenAI first uses the existing topology, 1min on a definitive quota failure",async()=>{
 const direct=await run([responses()],{free:false,strategy:"openai-first"});
 assert.deepEqual(direct.calls.map(c=>c.url),[directUrl]);assert.equal(direct.value.generation.provider,"OpenAI");
 assert.equal(direct.calls[0].body.reasoning.effort,"medium");assert.equal(direct.value.attempts[0].outputTokens,60);
 const r=await run([Response.json({error:{code:"credit_balance_exhausted"}},{status:429}),chat()],{free:false,strategy:"openai-first"});
 assert.equal(r.statusCode,200);assert.deepEqual(r.calls.map(c=>c.url),[directUrl,oneUrl]);assert.equal(r.value.generation.provider,"1min.AI");
 assert.equal(r.value.attempts[0].outcome,"credits_exhausted");
});
test("refusal, policy block, unexpected cost and non-retryable bad requests do not trigger another provider",async()=>{
 for(const [reply,code] of [[chat(draft,{choices:[{finish_reason:"content_filter",message:{}}]}),422],[Response.json({error:{code:"content_policy_violation"}},{status:400}),422],[chat(draft,{usage:{cost:0.01}}),502],[Response.json({error:{code:"bad_request"}},{status:400}),502]]){
  const r=await run([reply]);assert.equal(r.statusCode,code);assert.equal(r.calls.length,1);
 }
});
test("no requests before authentication, valid context and explicit POST; health has free-key flag",async()=>{
 const a=await run([],{method:"GET"});assert.equal(a.statusCode,200);assert.equal(a.value.version,"routing-v4");assert.equal(a.value.openrouterConfigured,true);assert.equal(a.calls.length,0);
 const b=await run([],{method:"GET",free:false});assert.equal(b.value.openrouterConfigured,false);
 const c=await run([],{auth:false});assert.equal(c.statusCode,401);assert.equal(c.calls.length,0);
 const d=await run([],{context:{...ctx,position:999}});assert.equal(d.statusCode,400);assert.equal(d.calls.length,0);
 const e=await run([],{origin:"https://example.org"});assert.equal(e.statusCode,403);assert.equal(e.calls.length,0);
});
test("all providers unavailable stops without retrying or returning a draft",async()=>{
 const replies=Array.from({length:2},()=>Response.json({error:{code:"unavailable"}},{status:503}));
 const r=await run(replies);assert.equal(r.statusCode,502);assert.equal(r.calls.length,2);assert.equal(r.value.shots,undefined);
});

test("exhausted calendar-month allowance falls back to 1min without a direct request",async()=>{
 const r=await run([chat()],{free:false,strategy:"openai-first",spentMicros:100_000_000});
 assert.equal(r.statusCode,200);assert.equal(r.value.generation.provider,"1min.AI");assert.deepEqual(r.calls.map(c=>c.url),[oneUrl]);
 assert.equal(r.value.attempts[0].outcome,"app_budget_exhausted");
});

test("Pongbot sends the managed 1min model with compatible parameters",async()=>{
 const r=await run([chat()],{free:false,strategy:"1min-only",oneMinModel:"gpt-4.1-mini"});
 assert.equal(r.statusCode,200);assert.equal(r.calls[0].body.model,"gpt-4.1-mini");assert.equal(r.calls[0].body.reasoning_effort,undefined);assert.equal(r.calls[0].body.messages[0].role,"system");assert.equal(r.calls[0].body.response_format.json_schema.strict,true);
});
