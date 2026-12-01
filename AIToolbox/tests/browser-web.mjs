import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const base="https://to-shreds.github.io/Misc/AIToolbox/web/";
const endpoint="https://pongbot-drill-generator.vercel.app/api/toolbox";
const html=fs.readFileSync(new URL("../web/index.html",import.meta.url),"utf8");
const token="fixture_access_token_12345678901234567890";
const executablePath=execFileSync("which",["google-chrome"],{encoding:"utf8"}).trim();
const browser=await chromium.launch({executablePath,headless:true,args:["--no-sandbox"]});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,deviceScaleFactor:2,acceptDownloads:true});
 const errors=[],calls=[];
 page.on("pageerror",e=>errors.push(e.message));
 const cors={"Access-Control-Allow-Origin":"https://to-shreds.github.io","Access-Control-Allow-Headers":"authorization,content-type","Access-Control-Allow-Methods":"POST,GET,OPTIONS","Access-Control-Expose-Headers":"X-Toolbox-Binary,Content-Disposition"};
 await page.route("**/*",async route=>{
  const request=route.request(),url=request.url();
  if(url===base)return route.fulfill({status:200,contentType:"text/html",body:html});
  if(url!==endpoint)return route.fulfill({status:404,body:"fixture"});
  if(request.method()==="OPTIONS")return route.fulfill({status:204,headers:cors});
  if(request.method()==="GET")return route.fulfill({status:200,headers:cors,json:{configured:true,version:"fixture"}});
  const b=request.postDataJSON();calls.push(b);
  assert.equal(request.headers().authorization,"Bearer "+token);
  if(b.op==="check")return route.fulfill({status:200,headers:cors,json:{ok:true}});
  if(b.op==="upload"){assert.equal(Buffer.from(b.args.data,"base64").toString(),"fixture");return route.fulfill({status:200,headers:cors,json:{asset:{key:"images/test.png",mimetype:"image/png"}}});}
  if(b.op==="request"&&b.args.path==="/openai/v1/models")return route.fulfill({status:200,headers:cors,json:{data:[{id:"gpt-4.1-mini"},{id:"gpt-6.2-sol"}]}});
  if(b.op==="request"&&b.args.path==="/openai/v1/chat/completions")return route.fulfill({status:200,headers:cors,json:{choices:[{message:{content:"Fixture reply"},finish_reason:"stop"}],usage:{prompt_tokens:4,completion_tokens:2}}});
  if(b.op==="request"&&b.args.path==="/api/features")return route.fulfill({status:200,headers:cors,json:{aiRecord:{uuid:"fixture-id",status:"PROCESSING"}}});
  if(b.op==="request"&&b.args.path==="/api/results/fixture-id")return route.fulfill({status:200,headers:cors,json:{aiRecord:{uuid:"fixture-id",status:"SUCCESS",temporaryUrl:"https://storage.1min.ai/images/result.png?X-Amz-Signature=fixture",aiRecordDetail:{resultObject:["images/result.png"]}}}});
  if(b.op==="download")return route.fulfill({status:200,headers:{...cors,"Content-Type":"image/png","X-Toolbox-Binary":"1","Content-Disposition":"attachment; filename=fixture.png"},body:Buffer.from("fixture-image")});
  return route.fulfill({status:400,headers:cors,json:{error:"Unexpected mock request"}});
 });
 await page.goto(base);
 await page.getByRole("button",{name:"Connect account",exact:true}).click();
 await page.getByPlaceholder("Pongbot access token").fill(token);
 await page.getByRole("button",{name:"Connect",exact:true}).click();
 await page.waitForFunction(()=>document.querySelector("#keyState")?.textContent.includes("Connected"));
 assert.equal(await page.evaluate(()=>localStorage.getItem(WEB_PERSIST_KEY)),null);
 assert.equal(await page.evaluate(()=>sessionStorage.getItem(WEB_SESSION_KEY)),token);
 const count=await page.evaluate(()=>refreshModels());assert.equal(count,2);
 const reply=await page.evaluate(()=>bridge("request",{path:"/openai/v1/chat/completions",method:"POST",body:{model:"gpt-4.1-mini",messages:[{role:"user",content:"Hello"}]}}));
 assert.equal(reply.choices[0].message.content,"Fixture reply");
 const asset=await page.evaluate(async()=>{const [f]=registerWebFiles([new File(["fixture"],"test.png",{type:"image/png"})]);return bridge("upload",{token:f.token});});
 assert.equal(asset.asset.key,"images/test.png");
 const job=await page.evaluate(async()=>{const j=addJob("Fixture","gpt-image-2","image");setRecord(j,await bridge("request",{method:"POST",path:"/api/features",body:{type:"IMAGE_GENERATOR",model:"gpt-image-2",promptObject:{prompt:"fixture"},async:true}}));await pollJob(j,1);return j;});
 assert.equal(job.status,"SUCCESS");assert.equal(job.urls.length,1);
 const dl=page.waitForEvent("download");
 await page.evaluate(url=>browserDownload(url,"fixture.png"),job.urls[0]);
 assert.equal((await dl).suggestedFilename(),"fixture.png");
 for(const t of await page.evaluate(()=>catalog.map(t=>t.id))){
  if(t==="provider")continue;
  await page.evaluate(id=>activate(id),t);
  assert.equal(await page.locator("#main").count(),1);
 }
 await page.evaluate(()=>go("settings"));
 assert.match(await page.locator("#main").innerText(),/3 MiB/);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
 assert.deepEqual(errors,[]);
 console.log("Browser regression passed: connection, session storage, live-list mock, chat, upload, asynchronous job, download, tool screens, mobile layout.");
 console.log("No paid requests were made.");
}finally{await browser.close()}
