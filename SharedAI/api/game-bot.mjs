import { freeRequest } from "../free-router.mjs";
// Dedicated tokenless, free-only Game Bot pack generator; explicit review remains.
// No chat messages, participant identifiers, custom prompts, or provider keys leave the server.
import { routingCall } from '../lib-routing.mjs';
const TYPES=['madlibs','words','trivia'];
const LEVELS=['little','grade2','older','adult'];
const TOPICS=['mixed','animals','space','sports','school','nature','adventure'];
const SLOTS=['animal','adjective','food','action','place','object','plural','sound','name','number'];
const ORIGIN='https://to-shreds.github.io';
const LEVEL_HINTS={little:'ages 5–6, beginning readers',grade2:'ages 7–8, second-grade vocabulary',older:'ages 9–12',adult:'adults, but family-friendly'};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const exact=(x,keys)=>obj(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const safeText=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>]/.test(x);
const norm=x=>x.trim().toLowerCase().replace(/\s+/g,' ');
export function validatePack(pack,type,level){
 if(type==='madlibs'){
  if(!exact(pack,['type','level','stories'])||pack.type!==type||pack.level!==level||!Array.isArray(pack.stories)||pack.stories.length<1||pack.stories.length>8)return false;
  return pack.stories.every(s=>{
   if(!exact(s,['title','slots','template'])||!safeText(s.title,80)||!safeText(s.template,700)||!Array.isArray(s.slots)||s.slots.length<4||s.slots.length>10||!s.slots.every(k=>SLOTS.includes(k)))return false;
   const tags=[...s.template.matchAll(/\{(\d+)\}/g)].map(m=>Number(m[1]));
   return tags.length===s.slots.length&&tags.every((n,i)=>n===i)&&!/[{}]/.test(s.template.replace(/\{\d+\}/g,''))
  });
 }
 if(!['words','trivia'].includes(type)||!exact(pack,['type','level','questions'])||pack.type!==type||pack.level!==level||!Array.isArray(pack.questions)||pack.questions.length<5||pack.questions.length>20)return false;
 const seen=new Set();
 return pack.questions.every(q=>{
  if(!exact(q,['prompt','answer','options'])||!safeText(q.prompt,200)||!safeText(q.answer,60)||!Array.isArray(q.options)||q.options.length!==4||!q.options.every(x=>safeText(x,60)))return false;
  if(seen.has(norm(q.prompt))||new Set(q.options.map(norm)).size!==4||!q.options.some(x=>norm(x)===norm(q.answer)))return false;
  seen.add(norm(q.prompt));return true
 });
}
function promptFor(type,level,topic){
 const head='You generate family-friendly educational game content for adult review before children play. No adult material, bullying, personal information, scary or violent details, medical/legal advice, links, executable code, or real names. Only JSON, no markdown. Difficulty: '+LEVEL_HINTS[level]+'. Topic: '+topic+'. Use concise clear English. ';
 if(type==='madlibs')return head+'Generate 4 silly stories. Return {"type":"madlibs","level":"'+level+'","stories":[{"title":"...","slots":["animal","food","adjective","object"],"template":"A {0} ate {1} in a {2} {3}."}]}. Each template uses each numbered placeholder exactly once, consecutively starting with {0}. Use 4–8 slots from '+SLOTS.join(', ')+'. Ensure every placeholder is grammatically positioned for the slot and the story is coherent.';
 return head+'Generate 10 '+(type==='words'?'distinct vocabulary, spelling, rhyme, missing-letter, synonym or antonym questions':'distinct factual trivia questions')+'. Return {"type":"'+type+'","level":"'+level+'","questions":[{"prompt":"...","answer":"...","options":["...","...","...","..."]}]}. Exactly one correct answer in each set of four distinct options. Avoid ambiguous questions, time-sensitive facts, controversial topics and clues that admit multiple correct answers. Double-check each answer.';
}
export function createGameBotHandler({env=process.env,fetcher=fetch,now=Date.now}={}){
 const recent=[];
 return async function handler(req,res){
  const origin=req.headers.origin;
  if(origin!==ORIGIN)return res.status(403).json({error:'Origin not allowed.'});
  if(origin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin')}
  res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method==='OPTIONS')return res.status(204).end();
  if(req.method!=='POST')return res.status(405).json({error:'Use POST.'});
  let input;try{input=typeof req.body==='string'?JSON.parse(req.body):req.body}catch{return res.status(400).json({error:'Invalid request.'})}
  if(Number(req.headers['content-length'])>2048||!exact(input,['type','level','topic','consent'])||!TYPES.includes(input.type)||!LEVELS.includes(input.level)||!TOPICS.includes(input.topic)||input.consent!==true)return res.status(400).json({error:'Select a game, level and topic, and confirm adult review.'});
  const key=env.OPENROUTER_API_KEY;
  if(!env.ROUTING_FREE_TOKEN&&(typeof key!=='string'||!key.trim()))return res.status(503).json({error:'OpenRouter Free is not configured. Built-in games still work.'});
  const timestamp=now();while(recent.length&&recent[0]<timestamp-60000)recent.shift();if(recent.length>=5)return res.status(429).json({error:'Too many generation requests. Try again in a minute.'});recent.push(timestamp);
  const rpc=(action,payload={},timeout=6500)=>routingCall(env.ROUTING_SERVICE_TOKEN,action,'arcade-game-bot',payload,timeout,fetcher);
  try{if((await rpc('claim-arcade-free')).ok!==true)throw Error('invalid_claim');}
  catch(e){return res.status(e.message==='arcade_free_limit'?429:503).json({error:e.message==='arcade_free_limit'?'Free Arcade AI has reached its request limit. Built-in games still work.':'Free AI is temporarily unavailable. Built-in games still work.'});}
  const report=(outcome,model='openrouter/free')=>rpc('report',{attempts:[{provider:'openrouter',model,outcome}]},1800).catch(()=>{});
  try{
   const r=await freeRequest(env,fetcher,{model:'openrouter/free',messages:[{role:'system',content:promptFor(input.type,input.level,input.topic)},{role:'user',content:'Generate the reviewed game pack now.'}],max_tokens:2500,temperature:0.7,provider:{allow_fallbacks:false,data_collection:'deny',zdr:true,max_price:{prompt:0,completion:0}}},24000,{retryDirectAuth:true});
   if(!r.ok){const reason=[401,403].includes(r.status)?'provider_authentication':r.status===429?'rate_limited':'provider_unavailable';await report(reason);return res.status(502).json({error:reason==='provider_authentication'?'The free AI service needs its server credentials checked. Built-in games still work.':'OpenRouter Free is unavailable. No paid fallback was attempted.',reason});}
   const data=await r.json(),choice=data?.choices?.[0],raw=choice?.message?.content;
   if(Number(data?.usage?.cost)>0||data?.error?.code==='nonzero_free_cost'){await report('nonzero_free_cost');return res.status(502).json({error:'The free provider returned an unexpected cost.'});}
   if(choice?.message?.refusal||choice?.finish_reason==='content_filter'){await report('refused');return res.status(422).json({error:'The free provider declined the request. Built-in games still work.'});}
   if(typeof raw!=='string'||raw.length>30000)throw Error('Invalid pack');
   const cleaned=raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'');
   const pack=JSON.parse(cleaned);
   if(!validatePack(pack,input.type,input.level))throw Error('Invalid pack');
   await report('success',typeof data.model==='string'?data.model:'openrouter/free');
   return res.status(200).json({provider:'OpenRouter Free',pack,reviewRequired:true});
  }catch{await report('invalid_or_unavailable');return res.status(502).json({error:'Free generation failed or returned an invalid pack. No paid fallback was attempted.'})}
 }
}
export default createGameBotHandler();
