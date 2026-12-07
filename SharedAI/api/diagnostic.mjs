import {createHash,timingSafeEqual} from "node:crypto";
import {createHandler} from "./assist.mjs";
import {createGameBotHandler} from "./game-bot.mjs";
import {routingCall} from "../lib-routing.mjs";
const version="managed-ai-controls-v1";
const fixtures={
 media:{instruction:"Set the output format to GIF."},
 html:{instruction:"Extract the color from this HTML.",context:"<p>Color: blue</p>",consent:true},
 rename:{instruction:"Rename .jpeg filenames to .jpg using a regex. Do not change other names."},
 utility:{instruction:"Propose one uppercase text transformation if available.",context:'{"tools":[{"id":"uppercase","name":"Uppercase text"}]}'},
 "comment-master":{instruction:"Summarize only the visible text.",context:"<w:p><w:r><w:t>Sample sentence.</w:t></w:r></w:p>",consent:true},
 "crossword-themes":{instruction:"Propose one coherent, familiar theme involving everyday phrases with colors. Explain weaknesses and include one revealer. Do not claim a grid can be filled.",context:JSON.stringify({gridSize:15,mode:"brainstorm",themeDescription:"",entries:[],revealerPosition:"either",preferFamiliar:true}),consent:true},
 "arcade-memory":{instruction:"Set up two players named A and B on a 4x4 board.",consent:true,routingVersion:3},
 "arcade-settings":{instruction:"Choose hard difficulty.",context:'{"game":"Chess","choices":[{"id":"difficulty","options":[{"value":"easy"},{"value":"hard"}]}]}',consent:true,routingVersion:3},
 "arcade-recommendations":{instruction:"Recommend a two-player game from this catalog.",context:'{"console":"NES","entries":[{"id":1,"title":"Contra"}]}',consent:true,routingVersion:3},
 "arcade-game-bot":{type:"madlibs",level:"grade2",topic:"animals",consent:true,routingVersion:3}
};
const own=(o,k)=>Object.hasOwn(o,k);
function auth(header,key){
 if(typeof key!=="string"||key.length<24||typeof header!=="string"||header.length>300)return false;
 const hash=s=>createHash("sha256").update(s).digest();
 return timingSafeEqual(hash(header),hash("Bearer "+key));
}
const clean=s=>typeof s==="string"&&/^[a-zA-Z0-9_.:/ -]{1,160}$/.test(s)?s:null;
function capture(){return {code:0,value:null,setHeader(){},status(n){this.code=n;return this},json(v){this.value=v;return this},end(){return this}};}
export function createDiagnostic({env=process.env,fetcher=fetch}={}){
 const privateHandler=createHandler({env,fetcher}),publicHandler=createHandler({env,fetcher,arcadePublic:true}),gameHandler=createGameBotHandler({env,fetcher});
 return async(req,res)=>{
  res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
  if(req.method!=="POST")return res.status(405).json({error:"method_not_allowed"});
  if(!auth(req.headers.authorization,env.ROUTING_SERVICE_TOKEN))return res.status(401).json({error:"unauthorized"});
  let b;try{b=typeof req.body==="string"?JSON.parse(req.body):req.body}catch{return res.status(400).json({error:"invalid_request"})}
  const policy=f=>routingCall(env.ROUTING_SERVICE_TOKEN,"policy",f,{},9000,fetcher);
  const base={version,deployment:env.VERCEL_URL??null};
  if(b?.action==="inspect"&&Array.isArray(b.features)&&b.features.length>=1&&b.features.length<=Object.keys(fixtures).length&&new Set(b.features).size===b.features.length&&b.features.every(f=>own(fixtures,f))){
   const rows=await Promise.all(b.features.map(async feature=>{try{return {feature,ok:true,route:await policy(feature)}}catch{return {feature,ok:false,reason:"policy_unavailable"}}}));
   return res.status(200).json({...base,rows});
  }
  if(b?.action!=="test"||!own(fixtures,b.feature)||!Number.isSafeInteger(b.revision))return res.status(400).json({error:"invalid_request"});
  try{
   const feature=b.feature,before=await policy(feature);
   if(before.revision!==b.revision)return res.status(409).json({...base,ok:false,reason:"stale_policy"});
   if(!before.order.length)return res.status(200).json({...base,ok:false,skipped:true,reason:"disabled"});
   const out=capture(),start=Date.now(),body=feature==="arcade-game-bot"?fixtures[feature]:{task:feature,...fixtures[feature]};
   await (feature==="arcade-game-bot"?gameHandler:feature.startsWith("arcade-")?publicHandler:privateHandler)({method:"POST",headers:{origin:"https://to-shreds.github.io",...(feature.startsWith("arcade-")?{}:{authorization:"Bearer "+env.AI_ACCESS_TOKEN})},body},out);
   const after=await policy(feature);
   const data=out.value??{},valid=out.code===200&&(feature==="arcade-game-bot"?!!data.pack:!!data.result);
   return res.status(200).json({...base,ok:valid&&after.revision===before.revision,revision:before.revision,feature,httpStatus:out.code,provider:clean(data.provider),model:clean(data.model),elapsedMs:Date.now()-start,reason:after.revision!==before.revision?"configuration_changed_during_test":valid?"validated_sample":clean(data.reason)??"sample_failed"});
  }catch{return res.status(200).json({...base,ok:false,reason:"test_unavailable"})}
 };
}
export default createDiagnostic();

