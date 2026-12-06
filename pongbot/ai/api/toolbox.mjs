import { timingSafeEqual } from "node:crypto";
import { RoutingError, safeRoute } from "../lib/routing.mjs";
import { productionRouting } from "../lib/routing-store.mjs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const VERSION="toolbox-web-v2";
const API="https://api.1min.ai";
const DOCS="https://docs.1min.ai";
const MAX_UPLOAD=3*1024*1024; // base64 plus JSON must fit Vercel's standard 4.5 MB inbound limit
const MAX_JSON=3*1024*1024;
const MAX_DOWNLOAD=100*1024*1024;
const OBJ=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const ID=/^[A-Za-z0-9._/-]{1,150}$/;
const resultPath=/^\/api\/results\/[A-Za-z0-9_-]{1,100}$/;
function permittedUrl(raw){
  if(typeof raw!=="string"||raw.length>8192)return false;
  try{
    const u=new URL(raw),h=u.hostname;
    return u.protocol==="https:"&&!u.username&&!u.password&&(!u.port||u.port==="443")&&(
      h==="storage.1min.ai"||h==="asset.1min.ai"||
      /^asset(?:-staging)?\.1min\.ai\.s3\.[a-z0-9-]+\.amazonaws\.com$/.test(h)||
      (/^s3[.-][a-z0-9-]+\.amazonaws\.com$/.test(h)||h==="s3.amazonaws.com")&&/^\/asset(?:-staging)?\.1min\.ai\/.+/.test(u.pathname));
  }catch{return false}
}
function auth(header,secret){
  if(typeof header!=="string"||header.length>512||typeof secret!=="string"||secret.length<32)return false;
  const a=Buffer.from(header),b=Buffer.from("Bearer "+secret);
  return a.length===b.length&&timingSafeEqual(a,b);
}
function requestSpec(a){
  if(!OBJ(a))throw Error("Invalid request.");
  const p=a.path,m=a.method;
  if(m==="GET"&&(p==="/openai/v1/models"||typeof p==="string"&&resultPath.test(p)))return {path:p,method:m,compat:p.startsWith("/openai/")};
  if(m!=="POST"||!["/openai/v1/chat/completions","/api/features","/api/chat-with-ai","/api/conversations"].includes(p)||!OBJ(a.body))throw Error("Endpoint or request not allowed.");
  const b=a.body;
  if(typeof b.model!=="string"||!ID.test(b.model)||JSON.stringify(b).length>250000)throw Error("Invalid model or request size.");
  if(b.stream===true||b.isStreaming===true||b.api_key||b.apiKey||b.Authorization||b["API-KEY"])throw Error("Use non-streaming requests without credentials.");
  if(p==="/openai/v1/chat/completions"){
    if(!Array.isArray(b.messages)||!b.messages.length||b.messages.length>200||JSON.stringify(b).length>100000)throw Error("Invalid chat messages or request size.");
    return {path:p,method:m,compat:true,body:{...b,stream:false,store:false}};
  }
  if(!/^[A-Z][A-Z_0-9]{1,100}$/.test(b.type||""))throw Error("Invalid feature type.");
  if(p==="/api/chat-with-ai"||p==="/api/conversations"){
    if(b.type!=="UNIFY_CHAT_WITH_AI")throw Error("Use unified chat.");
  }
  if(p!=="/api/conversations"&&!OBJ(b.promptObject))throw Error("Missing promptObject.");
  if(p==="/api/conversations"&&(typeof b.title!=="string"||b.title.length>150))throw Error("Invalid conversation title.");
  return {path:p,method:m,compat:false,body:b};
}
async function boundedText(r,max){
  if(!r.body)return "";
  const reader=r.body.getReader(),chunks=[];let n=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>max){await reader.cancel();throw Error("Upstream response exceeds the size limit.");}chunks.push(Buffer.from(value));}}
  finally{reader.releaseLock()}
  return Buffer.concat(chunks).toString("utf8");
}
function redact(raw,key,access){
  return [key,access].filter(Boolean).reduce((s,k)=>s.split(k).join("[redacted]"),String(raw));
}
function fileName(s){return String(s||"output").replace(/[^a-zA-Z0-9._ -]/g,"_").replace(/^\.+/,"").slice(0,120)||"output"}
export async function automaticChat(body,key,res,{getRouting=()=>productionRouting(),fetcher=fetch,env=process.env}={}){
  const maxTokens=body.max_completion_tokens;
  if(!Number.isSafeInteger(maxTokens)||maxTokens<1||maxTokens>8192||!Array.isArray(body.messages)||body.messages.length>80||
    !body.messages.every(m=>OBJ(m)&&["system","developer","user","assistant"].includes(m.role)&&typeof m.content==="string")){
    return res.status(400).json({error:"Automatic chat supports text, up to 80 messages and 8192 completion tokens."});
  }
  const messages=body.messages.map(({role,content})=>({role,content}));
  const compatibleMessages=messages.map(m=>m.role==="developer"?{...m,role:"system"}:m);
  let routing,route=safeRoute("toolbox-text");
  try{routing=getRouting();route=await routing.policy("toolbox-text");}
  catch{if(env.VERCEL_ENV==="production")return res.status(503).json({error:"Routing settings are temporarily unavailable."});}
  const attempts=[];
  const report=async()=>{if(routing&&attempts.length)await routing.report("toolbox-text",attempts).catch(()=>{});};
  for(const provider of route.order){
    let model=provider==="openrouter"?(route.freeModel==="auto"||!route.freeModel?"openrouter/free":route.freeModel):provider==="1min"?(route.oneMinModel??"gpt-4.1-mini"):route.model;
    try{
      if(provider==="openai"){
        const result=await routing.openAI("toolbox-text",{messages,maxTokens});
        await report();
        return res.status(200).json({provider:"OpenAI",model:result.model,usage:result.usage,
          choices:[{index:0,finish_reason:result.truncated?"length":"stop",message:{role:"assistant",content:result.text}}]});
      }
      const free=provider==="openrouter",credential=free?env.OPENROUTER_API_KEY:key;
      if(!credential)throw new RoutingError("provider_authentication",503);
      const endpoint=free?"https://openrouter.ai/api/v1/chat/completions":API+"/openai/v1/chat/completions";
      const payload=free?{model,messages:compatibleMessages,max_tokens:maxTokens,stream:false,provider:{max_price:{prompt:0,completion:0,request:0},data_collection:"deny"}}:
        {model,messages:compatibleMessages,max_completion_tokens:maxTokens,stream:false,store:false,...(route.oneMinEffort&&route.oneMinEffort!=="default"?{reasoning_effort:route.oneMinEffort}:{})};
      const r=await fetcher(endpoint,{method:"POST",redirect:"error",signal:AbortSignal.timeout(free?18000:30000),headers:{Authorization:"Bearer "+credential,"Content-Type":"application/json"},body:JSON.stringify(payload)});
      const result=JSON.parse(await boundedText(r,MAX_JSON));
      const choice=result?.choices?.[0];
      const refused=choice?.message?.refusal||choice?.finish_reason==="content_filter"||
        /content_filter|content_policy|refusal/i.test(String(result?.error?.code??""));
      if(refused)throw new RoutingError("refused",422);
      if(free&&Number(result?.usage?.cost??0)>0)throw new RoutingError("nonzero_free_cost",502);
      if(!r.ok||result?.error||typeof choice?.message?.content!=="string"||!choice.message.content.trim())throw new RoutingError("provider_unavailable",503);
      model=typeof result.model==="string"?result.model:model;
      attempts.push({provider,model,outcome:"success",usage:result.usage});
      await report();
      return res.status(200).json({...result,provider:free?"OpenRouter":"1min.AI"});
    }catch(error){
      const reason=error instanceof RoutingError?error.code:"provider_unavailable";
      if(provider!=="openai")attempts.push({provider,model,outcome:reason});
      if(reason==="refused"||reason==="nonzero_free_cost"){
        await report();
        return res.status(reason==="refused"?422:502).json({error:reason==="refused"?"The provider declined the request.":"The free provider returned an unexpected cost."});
      }
    }
  }
  await report();
  return res.status(503).json({error:route.order.length?"Automatic chat providers are unavailable.":"Automatic text chat is paused."});
}

function mediaType(r){
  const t=(r.headers.get("content-type")||"application/octet-stream").split(";")[0].trim().toLowerCase();
  return /^(image|audio|video)\/[a-z0-9.+-]+$/.test(t)||["application/pdf","application/zip","application/octet-stream","application/vnd.openxmlformats-officedocument.wordprocessingml.document","application/vnd.openxmlformats-officedocument.presentationml.presentation","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"].includes(t)?t:null;
}
async function sendBinary(r,res,name){
  const type=mediaType(r);
  if(!type||type==="image/svg+xml")return res.status(502).json({error:"Unexpected or unsafe media response."});
  const declared=Number(r.headers.get("content-length"));
  if(declared>MAX_DOWNLOAD)return res.status(413).json({error:"Output exceeds the 100 MiB proxy limit. Open the provider result link directly."});
  if(!r.body)return res.status(502).json({error:"No file returned."});
  res.statusCode=200;
  res.setHeader("Content-Type",type);
  res.setHeader("Content-Disposition",'attachment; filename="'+fileName(name)+'"');
  res.setHeader("X-Toolbox-Binary","1");
  res.setHeader("X-Content-Type-Options","nosniff");
  // Stream without buffering the complete output in the function.
  let n=0;
  await pipeline(Readable.fromWeb(r.body),new Transform({transform(chunk,enc,done){n+=chunk.length;n>MAX_DOWNLOAD?done(Error("Output exceeds limit")):done(null,chunk)}}),res);
}
function parseBody(req){
  let b=req.body;
  if(Buffer.isBuffer(b))b=b.toString("utf8");
  if(typeof b==="string"){if(b.length>4.35*1024*1024)throw Error("Request too large.");b=JSON.parse(b);}
  if(!OBJ(b)||!OBJ(b.args))throw Error("Invalid operation.");
  return b;
}
function uploadForm(a){
  if(typeof a.data!=="string"||a.data.length>Math.ceil(MAX_UPLOAD/3)*4||!a.data.length||a.data.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(a.data))throw Error("File exceeds the 3 MiB browser upload limit or is invalid.");
  const bytes=Buffer.from(a.data,"base64");
  if(!bytes.length||bytes.length>MAX_UPLOAD)throw Error("File exceeds the 3 MiB browser upload limit or is empty.");
  const mime=typeof a.mime==="string"&&/^[A-Za-z0-9.+_-]+\/[A-Za-z0-9.+_-]+$/.test(a.mime)?a.mime:"application/octet-stream";
  const form=new FormData();form.append("asset",new Blob([bytes],{type:mime}),fileName(a.name));return form;
}
function docPath(p){return typeof p==="string"&&p.length<=350&&(p==="/sitemap.xml"||/^\/docs\/api\/[A-Za-z0-9._/-]+$/.test(p)&&!p.includes(".."))}
export default async function handler(req,res){
  const origin=req.headers.origin,allowed="https://to-shreds.github.io";
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Vary","Origin");
  res.setHeader("X-Content-Type-Options","nosniff");
  if(origin&&origin!==allowed)return res.status(403).json({error:"Origin not allowed."});
  if(origin===allowed){
    res.setHeader("Access-Control-Allow-Origin",allowed);
    res.setHeader("Access-Control-Allow-Methods","GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type");
    res.setHeader("Access-Control-Expose-Headers","Content-Disposition, X-Toolbox-Binary");
  }
  if(req.method==="OPTIONS")return res.status(204).end();
  const key=process.env.ONEMIN_API_KEY,access=process.env.TOOLBOX_ACCESS_TOKEN;
  const configured=Boolean(access&&access.length>=32);
  if(req.method==="GET")return res.status(200).json({service:"AI Toolbox",version:VERSION,managedControls:"managed-ai-controls-v1",deployment:process.env.VERCEL_URL??null,configured,maxUploadBytes:MAX_UPLOAD});
  if(req.method!=="POST")return res.status(405).json({error:"POST required."});
  if(!configured)return res.status(503).json({error:"Toolbox backend is not configured."});
  if(!auth(req.headers.authorization,access))return res.status(401).json({error:"Incorrect or missing AI Toolbox access code."});
  let op,args;
  try{({op,args}=parseBody(req))}catch{return res.status(400).json({error:"Invalid request body."})}
  // All upstream calls use fixed destinations or the strict signed-result host allowlist.
  let url,init,kind;
  try{
    if(op==="check")return res.status(200).json({ok:true,version:VERSION});
    if(op==="request"){
      const q=requestSpec(args);
      if(q.path==="/openai/v1/chat/completions"&&q.body?.model==="routing-auto")return await automaticChat(q.body,key,res);
      if(!key)return res.status(503).json({error:"1min.AI is not configured for manual tools."});
      url=API+q.path;kind="provider";
      init={method:q.method,headers:{Accept:"application/json, audio/*, image/*, video/*, application/octet-stream",...(q.compat?{Authorization:"Bearer "+key}:{"API-KEY":key})}};
      if(q.body){init.headers["Content-Type"]="application/json";init.body=JSON.stringify(q.body)}
    }else if(op==="upload"){if(!key)return res.status(503).json({error:"1min.AI is not configured for uploads."});url=API+"/api/assets";kind="provider";init={method:"POST",headers:{"API-KEY":key},body:uploadForm(args)}}
    else if(op==="readDocs"&&docPath(args.path)){url=DOCS+args.path;kind="docs";init={method:"GET",headers:{Accept:"text/html, application/xml, text/xml"}}}
    else if(op==="download"&&permittedUrl(args.url)){url=args.url;kind="download";init={method:"GET"}}
    else throw Error("Operation or destination not allowed.");
  }catch(e){return res.status(400).json({error:e.message})}
  try{
    const r=await fetch(url,{...init,redirect:"error",signal:AbortSignal.timeout(kind==="docs"?20000:140000)});
    if(!r.ok){
      let detail="";
      if(kind==="provider"){try{detail=redact(await boundedText(r,8192),key,access).slice(0,1200)}catch{}}
      return res.status(r.status>=400&&r.status<500?r.status:502).json({error:(kind==="provider"?"1min.AI":"Upstream")+" HTTP "+r.status+(detail?": "+detail:"")});
    }
    if(kind==="docs"){
      const text=await boundedText(r,MAX_JSON);
      return res.status(200).json({document:text});
    }
    if(kind==="download"||kind==="provider"&&mediaType(r)&&!/^application\/json/i.test(r.headers.get("content-type")||"")){
      // Some native endpoints return binary instead of an AI record.
      return await sendBinary(r,res,args.name||"ai-output");
    }
    const text=redact(await boundedText(r,MAX_JSON),key,access);
    let data;try{data=text.trim()?JSON.parse(text):{}}catch{return res.status(502).json({error:"Unexpected provider response. Check history before repeating a generation."})}
    return res.status(200).json(data);
  }catch{
    if(res.headersSent){res.destroy();return}
    return res.status(502).json({error:"Upstream request failed or timed out. A submitted generation may still have been charged; check history before trying again."});
  }
}
export {auth,requestSpec,permittedUrl,docPath,uploadForm};
