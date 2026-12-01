import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import handler,{auth,requestSpec,permittedUrl,docPath,uploadForm} from "../../pongbot/ai/api/toolbox.mjs";

const access="fixture_access_token_12345678901234567890",key="fixture_provider_key_123456789";
process.env.ONEMIN_API_KEY=key;
process.env.TOOLBOX_ACCESS_TOKEN=access;
process.env.STUDIO_ACCESS_TOKEN="fixture_other_app_token_12345678901234567890";
const origin="https://to-shreds.github.io";
function response(){
 const r={headers:{},statusCode:200,payload:null,headersSent:false,setHeader(k,v){this.headers[k.toLowerCase()]=v},status(n){this.statusCode=n;return this},json(o){this.payload=o;return this},end(){return this},destroy(){this.destroyed=true}};
 return r;
}
async function invoke(method,body,token="Bearer "+access,o=origin){
 const r=response();await handler({method,headers:{origin:o,authorization:token},body},r);return r;
}
test("authentication and CORS boundary",async()=>{
 assert.equal(auth("Bearer "+access,access),true);
 assert.equal(auth("Bearer "+access+"x",access),false);
 let r=await invoke("GET",null,"");
 assert.equal(r.statusCode,200);assert.equal(r.payload.configured,true);
 assert.equal(r.headers["access-control-allow-origin"],origin);
 assert.equal((await invoke("OPTIONS",null,"")).statusCode,204);
 assert.equal((await invoke("POST",{op:"check",args:{}},"")).statusCode,401);
 assert.equal((await invoke("POST",{op:"check",args:{}},"Bearer wrong")).statusCode,401);
 assert.equal((await invoke("POST",{op:"check",args:{}},"Bearer "+process.env.STUDIO_ACCESS_TOKEN)).statusCode,401);
 const saved=process.env.TOOLBOX_ACCESS_TOKEN;
 try{delete process.env.TOOLBOX_ACCESS_TOKEN;assert.equal((await invoke("GET",null,"")).payload.configured,false);assert.equal((await invoke("POST",{op:"check",args:{}},"Bearer "+process.env.STUDIO_ACCESS_TOKEN)).statusCode,503)}finally{process.env.TOOLBOX_ACCESS_TOKEN=saved}
 assert.equal((await invoke("POST",{op:"check",args:{}},"Bearer "+access,"https://other.example")).statusCode,403);
 assert.equal((await invoke("POST",{op:"check",args:{}})).payload.ok,true);
});
test("fixed endpoint, docs and signed URL restrictions",()=>{
 assert.equal(requestSpec({method:"GET",path:"/openai/v1/models"}).compat,true);
 assert.equal(requestSpec({method:"GET",path:"/api/results/abc-123"}).compat,false);
 for(const p of ["https://example.com","/api/results/../../x","/api/features?isStreaming=true","/api/assets"])assert.throws(()=>requestSpec({method:"GET",path:p}));
 assert.equal(docPath("/docs/api/openai-compatible"),true);
 assert.equal(docPath("/docs/api/../x"),false);
 assert.equal(permittedUrl("https://storage.1min.ai/images/result.png?X-Amz-Signature=a"),true);
 assert.equal(permittedUrl("https://s3.us-east-1.amazonaws.com/asset-staging.1min.ai/audio/a.wav"),true);
 for(const u of ["http://storage.1min.ai/a","https://storage.1min.ai.evil.example/a","https://user@storage.1min.ai/a","https://s3.us-east-1.amazonaws.com/other/x","https://127.0.0.1/a","https://storage.1min.ai:8080/a"])assert.equal(permittedUrl(u),false);
});
test("chat disables storage and streaming, validates native request",()=>{
 const chat=requestSpec({method:"POST",path:"/openai/v1/chat/completions",body:{model:"gpt-4.1-mini",messages:[{role:"user",content:"fixture"}]}});
 assert.equal(chat.body.stream,false);assert.equal(chat.body.store,false);
 assert.throws(()=>requestSpec({method:"POST",path:"/openai/v1/chat/completions",body:{model:"x",messages:[],stream:true}}));
 const native=requestSpec({method:"POST",path:"/api/features",body:{model:"gpt-image-2",type:"IMAGE_GENERATOR",promptObject:{prompt:"fixture"},async:true}});
 assert.equal(native.body.async,true);assert.equal(native.compat,false);
 assert.throws(()=>requestSpec({method:"POST",path:"/api/chat-with-ai",body:{model:"x",type:"CHAT_WITH_AI",promptObject:{}}}));
});
test("base64 uploads are bounded and use documented multipart asset field",async()=>{
 const f=uploadForm({data:Buffer.from("fixture").toString("base64"),mime:"text/plain",name:"test.txt"});
 assert.equal(await f.get("asset").text(),"fixture");
 assert.equal(f.get("asset").name,"test.txt");
 assert.throws(()=>uploadForm({data:"A".repeat(4*1024*1024+4)}));
 assert.throws(()=>uploadForm({data:"bad%"}));
});
test("provider headers and request body never forward the browser token",async()=>{
 const original=globalThis.fetch,seen=[];
 globalThis.fetch=async(url,opts)=>{
   seen.push({url,opts});return new Response(JSON.stringify({data:[{id:"gpt-4.1-mini"}],echo:key}),{headers:{"content-type":"application/json"}});
 };
 try{
   const r=await invoke("POST",{op:"request",args:{method:"GET",path:"/openai/v1/models"}});
   assert.equal(r.statusCode,200);assert.equal(r.payload.echo,"[redacted]");
   assert.equal(seen[0].url,"https://api.1min.ai/openai/v1/models");
   assert.equal(seen[0].opts.headers.Authorization,"Bearer "+key);
   assert.equal(JSON.stringify(seen).includes(access),false);
   const before=seen.length;
   assert.equal((await invoke("POST",{op:"download",args:{url:"https://example.org/x"}})).statusCode,400);
   assert.equal((await invoke("POST",{op:"request",args:{method:"GET",path:"/api/assets"}})).statusCode,400);
   assert.equal(seen.length,before);
   const n=await invoke("POST",{op:"request",args:{method:"POST",path:"/api/features",body:{type:"IMAGE_GENERATOR",model:"gpt-image-2",promptObject:{prompt:"fixture"}}}});
   assert.equal(n.statusCode,200);assert.equal(seen.at(-1).opts.headers["API-KEY"],key);
   assert.equal(seen.at(-1).opts.headers.Authorization,undefined);
   assert.equal(seen.at(-1).opts.redirect,"error");
 }finally{globalThis.fetch=original}
});
test("HTML parses, no embedded provider key and both bridges remain",()=>{
 const html=fs.readFileSync(new URL("../web/index.html",import.meta.url),"utf8");
 const js=html.slice(html.indexOf("<script>")+8,html.lastIndexOf("</script>"));
 assert.doesNotThrow(()=>new Function(js));
 assert.match(js,/async function browserBridge/);
 assert.match(js,/Native\.postMessage/);
 assert.match(js,/https:\/\/pongbot-drill-generator\.vercel\.app\/api\/toolbox/);
 assert.equal(html.includes("Pongbot access token"),false);
 assert.equal(js.includes(key),false);assert.equal(js.includes(access),false);
});
