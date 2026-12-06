import { runArcadeGeneration } from "../arcade-inference.mjs";
// Dedicated tokenless Game Bot pack generator; explicit review remains.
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
 if(type==='madlibs')return head+'Generate 2 short silly stories. Return {"type":"madlibs","level":"'+level+'","stories":[{"title":"...","slots":["animal","food","adjective","object"],"template":"A {0} ate {1} in a {2} {3}."}]}. Each template uses each numbered placeholder exactly once, consecutively starting with {0}. Use 4–8 slots from '+SLOTS.join(', ')+'. Ensure every placeholder is grammatically positioned for the slot and the story is coherent.';
 return head+'Generate 5 '+(type==='words'?'distinct vocabulary, spelling, rhyme, missing-letter, synonym or antonym questions':'distinct factual trivia questions')+'. Return {"type":"'+type+'","level":"'+level+'","questions":[{"prompt":"...","answer":"...","options":["...","...","...","..."]}]}. Exactly one correct answer in each set of four distinct options. Avoid ambiguous questions, time-sensitive facts, controversial topics and clues that admit multiple correct answers. Double-check each answer.';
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
  const allowFallback=[2,3].includes(input?.routingVersion);
  if(Number(req.headers['content-length'])>2048||!exact(input,allowFallback?['type','level','topic','consent','routingVersion']:['type','level','topic','consent'])||!TYPES.includes(input.type)||!LEVELS.includes(input.level)||!TOPICS.includes(input.topic)||input.consent!==true)return res.status(400).json({error:'Select a game, level and topic, and confirm adult review.'});
  const timestamp=now();while(recent.length&&recent[0]<timestamp-60000)recent.shift();if(recent.length>=5)return res.status(429).json({error:'Too many generation requests. Try again in a minute.'});recent.push(timestamp);
  const rpc=(action,payload={},timeout=6500)=>routingCall(env.ROUTING_SERVICE_TOKEN,action,'arcade-game-bot',payload,timeout,fetcher);
  const outcome=await runArcadeGeneration({env,fetcher,rpc,allowFallback,routingVersion:input.routingVersion??1,messages:[{role:'system',content:promptFor(input.type,input.level,input.topic)},{role:'user',content:'Generate the reviewed game pack now.'}],maxTokens:1600,temperature:0.5,compactPack:true,freeTimeout:32000,validate:pack=>validatePack(pack,input.type,input.level)?pack:null});
  if(outcome.status!==200)return res.status(outcome.status).json({error:outcome.data.error,reason:outcome.data.reason});
  return res.status(200).json({provider:outcome.data.provider==='OpenRouter'?'OpenRouter Free':outcome.data.provider,pack:outcome.data.result,reviewRequired:true,model:outcome.data.model,usage:outcome.data.usage});
 }
}
export default createGameBotHandler();
