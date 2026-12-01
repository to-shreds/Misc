/* Pongbot Drill Studio browser application. */
(function app(){
"use strict";
const $=id=>document.getElementById(id), c=Core;
const AI_ENDPOINT="https://pongbot-drill-generator.vercel.app/api/generate";
const SESSION="pongbot.studio.session.v1", AI="pongbot.studio.ai.v1", DRAFT="pongbot.studio.draft.v1", PENDING="pongbot.studio.pending.v1";
const USAGE_KEY="pongbot.studio.usage.v1";
const emptyUsage=()=>({providers:{"OpenRouter Free":{attempts:0,reported:0,input:0,output:0},"1min.AI":{attempts:0,reported:0,input:0,output:0},OpenAI:{attempts:0,reported:0,input:0,output:0}},unconfirmed:0,last:[],rates:{input:null,output:null}});
function loadUsage(){try{const v=JSON.parse(localStorage.getItem(USAGE_KEY)||"null");if(!v||!v.providers?.["1min.AI"]||!v.providers?.OpenAI||!v.rates||!Array.isArray(v.last))return null;return {...v,providers:{"OpenRouter Free":emptyUsage().providers["OpenRouter Free"],...v.providers}}}catch{return null}}
let usage=loadUsage()||emptyUsage();
function saveUsage(){try{localStorage.setItem(USAGE_KEY,JSON.stringify(usage))}catch{}}
function tokenCount(v){return Number.isSafeInteger(v)&&v>=0?v:null}
function recordUsage(attempts,unconfirmed=false){
 usage=loadUsage()||usage;
 const rows=Array.isArray(attempts)?attempts.filter(a=>a&&Object.hasOwn(usage.providers,a.provider)).map(a=>({provider:a.provider,inputTokens:tokenCount(a.inputTokens),outputTokens:tokenCount(a.outputTokens),reasoningTokens:tokenCount(a.reasoningTokens),outcome:typeof a.outcome==="string"?a.outcome.slice(0,80):"unknown"})):[];
 if(!rows.length&&!unconfirmed)return;
 if(unconfirmed)usage.unconfirmed++;
 usage.last=rows;
 for(const a of rows){const p=usage.providers[a.provider];p.attempts++;if(a.inputTokens!==null&&a.outputTokens!==null){p.reported++;p.input+=a.inputTokens;p.output+=a.outputTokens;}}
 saveUsage();renderUsage();
}
const numberText=n=>n.toLocaleString(undefined,{maximumFractionDigits:1});
function rateValue(v){if(v.trim()==="")return null;const n=Number(v);return Number.isFinite(n)&&n>=0?n:null}
function estimateCredit(input,output){const r=usage.rates;return r.input!==null&&r.output!==null&&Number.isFinite(r.input)&&Number.isFinite(r.output)?(input*r.input+output*r.output)/1000:null}
function renderUsage(){
 const target=$("usageSummary"),detail=$("usageDetail");if(!target||!detail)return;
 const p=usage.providers["1min.AI"],estimate=estimateCredit(p.input,p.output),all=Object.values(usage.providers);
 target.textContent="AI usage: "+all.reduce((n,v)=>n+v.attempts,0)+" provider attempts · "+numberText(all.reduce((n,v)=>n+v.input+v.output,0))+" reported tokens"+(estimate!==null&&p.reported?" · ~"+numberText(estimate)+" 1min.AI credits (estimate)":"");
 const lines=[...Object.entries(usage.providers).map(([name,v])=>name+": "+v.attempts+" attempts, "+numberText(v.input)+" input / "+numberText(v.output)+" output tokens"+(v.attempts-v.reported?", "+(v.attempts-v.reported)+" without complete usage":""))];
 if(usage.last.length)lines.push("Last request: "+usage.last.map(a=>{let x=a.provider+" ("+a.outcome+"): ";if(a.inputTokens===null||a.outputTokens===null)return x+"usage unknown";const cost=a.provider==="1min.AI"?estimateCredit(a.inputTokens,a.outputTokens):null;return x+numberText(a.inputTokens)+" input / "+numberText(a.outputTokens)+" output"+(a.reasoningTokens!==null?" ("+numberText(a.reasoningTokens)+" reasoning included)":"")+(cost!==null?" · ~"+numberText(cost)+" credits (estimate)":"")}).join("; "));
 if(usage.unconfirmed)lines.push(usage.unconfirmed+" request(s) had no confirmed provider response; charges may be missing.");
 if(estimate!==null&&p.reported)lines.push("Estimated 1min.AI credits for reported usage: "+numberText(estimate)+".");
 detail.textContent=lines.join("\n");
 if($("usageInputRate")&&document.activeElement!==$("usageInputRate"))$("usageInputRate").value=usage.rates.input??"";
 if($("usageOutputRate")&&document.activeElement!==$("usageOutputRate"))$("usageOutputRate").value=usage.rates.output??"";
}
function setupUsage(){
 if(!$("usageSummary"))return;
 $("usageSaveRates").onclick=()=>{usage=loadUsage()||usage;const input=rateValue($("usageInputRate").value),output=rateValue($("usageOutputRate").value);if(($("usageInputRate").value.trim()&&input===null)||($("usageOutputRate").value.trim()&&output===null)){alert("Enter nonnegative credit rates or leave blank.");return;}usage.rates={input,output};saveUsage();renderUsage()};
 $("usageReset").onclick=()=>{if(!confirm("Reset this browser's tracked usage? This does not affect provider billing."))return;usage=loadUsage()||usage;const rates=usage.rates;usage=emptyUsage();usage.rates=rates;saveUsage();renderUsage()};
 window.addEventListener("storage",e=>{if(e.key===USAGE_KEY){usage=loadUsage()||emptyUsage();renderUsage()}});
 renderUsage();
}
function read(k){try{return JSON.parse(sessionStorage.getItem(k)||"null")}catch{return null}}
function store(k,v){try{v==null?sessionStorage.removeItem(k):sessionStorage.setItem(k,JSON.stringify(v))}catch{}}
let d=read(DRAFT);try{if(!d||!Array.isArray(d.shots)||!Object.hasOwn(c.sports,d.sport))d=c.fresh();else d=c.clean(d)}catch{d=c.fresh()}
let account=read(SESSION), ai={url:AI_ENDPOINT,secret:(read(AI)||{}).secret||""}, selected=0, history=[], queue=[], busy=false, revision=0, libraryContext=null, pending=read(PENDING);
if(!account?.token||!account.device)account=null;
const local=location.hostname==="127.0.0.1"&&location.port==="8765";
const api=local?"/vendor/app":"https://intelpace.futuremind.com.cn/app";
const paths={login:"/user/login/userlogin",devices:"/machine/productSeriesMachine/queryDevices",sports:"/machine/sport/querySportListByDevice",position:"/machine/queryMachineConfigByPost",list:"/machine/userGroup/queryUserFolderGroup",detail:"/machine/userGroup/queryGroupDetail/",create:"/machine/userGroup/createCustomGroup",limits:"/machine/groupConfig/queryGroupCustomerParam",defaults:"/machine/userGroupConfig/queryDefaultSingleBall"};
function el(tag,text,cls){const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e}
function button(text,fn,cls){const b=el("button",text,cls);b.type="button";b.onclick=fn;return b}
function context(){return {sport:d.sport,ballType:d.ballType,position:d.position,model:d.model,productSeries:d.productSeries}}
function sameContext(a,b){return a&&b&&["sport","ballType","position","model","productSeries"].every(k=>a[k]===b[k])}
function message(text,type=""){const e=$("status");e.textContent=text;e.className="notice "+type}
function err(e){return e instanceof Error?e.message:String(e)}
function snapshot(){history.push(c.clone(d));if(history.length>40)history.shift()}
function changed(){revision++;$("review").checked=false;store(DRAFT,d);refreshStats()}
function mutate(fn,redraw=true){snapshot();fn();changed();if(redraw)render()}
function setDraft(next){snapshot();d=c.clean(next);selected=0;changed();render()}
function clearLibrary(){libraryContext=null;$("library").replaceChildren();$("limits").hidden=true}
function option(value,label){const o=el("option",label);o.value=value;return o}
function opts(target,items,chosen){target.replaceChildren(...items.map(x=>option(x[0],x[1])));target.value=chosen}
function summary(s){return "Speed "+s.speed+" · Arc "+s.arc+" · Drop "+s.dropPoint+" · "+s.repeatNum+" ball"+(s.repeatNum===1?"":"s")}
function valid(){return c.validate(d)}
function updateButtons(){
 const connected=!!account;
 $("accountBadge").textContent=connected?"Connected · "+(account.device.nickName||"Aura"):"Not connected";
 $("connect").hidden=connected;$("logout").hidden=!connected;
 $("aiBadge").textContent=ai.url&&ai.secret?"AI configured":"AI not configured";
 $("deviceText").textContent=connected?(account.device.nickName||"AURA")+" · "+account.device.productSeries:"Offline design";
 $("refresh").disabled=busy||!connected;$("devicePosition").disabled=busy||!connected;
 $("getLimits").disabled=busy||!connected||valid().length>0;
 $("push").disabled=busy||!connected||valid().length>0||!$("review").checked||!!pending;
 $("generate").disabled=busy;
 $("login").disabled=busy;
 $("connect").disabled=busy;$("logout").disabled=busy;
 $("undo").disabled=history.length===0||busy;
 $("resolvePending").hidden=!pending;$("resolvePending").disabled=busy||!connected;
 $("export").disabled=valid().length>0;$("export2").disabled=$("export").disabled;
}
function refreshStats(){
 const shots=d.shots;
 $("shotCount").textContent=shots.length;
 $("ballCount").textContent=shots.reduce((a,s)=>a+(Number(s.repeatNum)||0),0);
 $("feedTime").textContent=Math.round(shots.reduce((a,s)=>a+(Number(s.repeatNum)||0)*(Number(s.intervalTime)||0),0))+" s";
 const errors=valid();
 $("validation").className="notice "+(errors.length?"bad":"good");
 $("validation").textContent=errors.length?errors.slice(0,8).join("\n")+(errors.length>8?"\n…":""):"Format and basic ranges check out. Physical trajectory still needs review.";
 try{$("jsonPreview").textContent=JSON.stringify(c.payload(d),null,2)}catch{$("jsonPreview").textContent="Fix validation errors to preview."}
 drawCourt();updateButtons();
}
function drawCourt(){
 const markers=$("markers");markers.replaceChildren();
 const n=d.shots.length;
 d.shots.forEach((s,i)=>{
   if(!Number.isFinite(s.dropPoint))return;
   const b=button(String(i+1),ev=>{ev.stopPropagation();selected=i;render()},"marker"+(i===selected?" active":""));
   b.style.left=(8+84*(Math.max(-10,Math.min(10,s.dropPoint))+10)/20)+"%";
   b.style.top=(32+36*((i%5)/4))+"%";
   b.title="Shot "+(i+1)+": "+summary(s);
   b.setAttribute("aria-label",b.title);markers.append(b);
 });
}
function renderShots(){
 const list=$("shots");list.replaceChildren();
 d.shots.forEach((s,i)=>{
   const card=el("article",null,"shot"+(i===selected?" selected":""));
   const top=el("div",null,"shothead"), heading=el("h3","Shot "+(i+1));top.append(heading);
   const controls=el("div",null,"toolbar");
   const sel=button(i===selected?"Selected":"Select",()=>{selected=i;render()});controls.append(sel);
   const up=button("↑",()=>{mutate(()=>{[d.shots[i-1],d.shots[i]]=[d.shots[i],d.shots[i-1]];selected=i-1})});up.disabled=i===0;up.title="Move shot up";
   const down=button("↓",()=>{mutate(()=>{[d.shots[i+1],d.shots[i]]=[d.shots[i],d.shots[i+1]];selected=i+1})});down.disabled=i===d.shots.length-1;down.title="Move shot down";
   const copy=button("Copy",()=>{if(d.shots.length>=100)return message("Studio limit: 100 shot settings.","bad");mutate(()=>{d.shots.splice(i+1,0,c.clone(s));selected=i+1})});
   const remove=button("Remove",()=>mutate(()=>{d.shots.splice(i,1);selected=Math.max(0,Math.min(selected,d.shots.length-1))}),"danger");remove.disabled=d.shots.length<=1;
   controls.append(up,down,copy,remove);top.append(controls);card.append(top,el("small",summary(s)));
   const fields=el("div",null,"shotfields");
   for(const [key,[min,max,step]] of Object.entries(c.bounds(d.sport))){
     const label=el("label",c.label[key]);
     if(key==="rotateType"){
       const select=el("select");opts(select,[[0,"0 (observed neutral)"],[1,"1 (raw code)"],[2,"2 (raw code)"]],s[key]);
       select.onchange=()=>{mutate(()=>{s[key]=Number(select.value);selected=i})};label.append(select);
     }else{
       const pair=el("div",null,"fieldpair"),range=el("input"),number=el("input");
       range.type="range";range.min=min;range.max=max;range.step=step;range.value=Number.isFinite(s[key])?s[key]:min;range.setAttribute("aria-label",c.label[key]+" slider for shot "+(i+1));
       number.type="number";number.min=min;number.max=max;number.step=["repeatNum"].includes(key)?"1":"any";number.value=s[key]??"";
       number.setAttribute("aria-label",c.label[key]+" value for shot "+(i+1));
       range.onchange=()=>{mutate(()=>{s[key]=Number(range.value);selected=i})};range.oninput=()=>{number.value=range.value};
       number.onchange=()=>{const value=number.value.trim()===""?null:Number(number.value);mutate(()=>{s[key]=value;selected=i})};
       pair.append(range,number);label.append(pair);
     }
     fields.append(label);
   }
   card.append(fields);list.append(card);
 });
}
function render(){
 $("name").value=d.name??"";$("sport").value=d.sport;
 opts($("ball"),c.sports[d.sport],d.ballType);
 $("position").value=d.position??"";$("notes").value=d.notes??"";
 renderShots();refreshStats();
 if(!sameContext(libraryContext,context()))clearLibrary();
}
function appendShot(template){if(d.shots.length>=100)return message("Studio limit: 100 shot settings.","bad");mutate(()=>{d.shots.push(c.shot(template));selected=d.shots.length-1})}
$("name").onchange=()=>mutate(()=>{d.name=$("name").value},false);
$("name").oninput=()=>{$("review").checked=false;updateButtons()};
$("notes").onchange=()=>mutate(()=>{d.notes=$("notes").value},false);
$("sport").onchange=()=>mutate(()=>{const sport=$("sport").value;d.sport=sport;d.ballType=c.sports[sport][0][0];d.position=sport==="Padel"?103:null;clearLibrary()});
$("ball").onchange=()=>mutate(()=>{d.ballType=$("ball").value;clearLibrary()});
$("position").onchange=()=>mutate(()=>{d.position=$("position").value===""?null:Number($("position").value);clearLibrary()});
$("review").onchange=updateButtons;
$("new").onclick=()=>{if(confirm("Start a new draft? You can undo this change."))setDraft(c.fresh(d.sport))};
$("undo").onclick=()=>{if(history.length){d=history.pop();selected=0;changed();render()}};
$("add").onclick=()=>appendShot(0);opts($("preset"),c.templates.map((x,i)=>[i,x.name]),0);
$("addPreset").onclick=()=>appendShot(Number($("preset").value));
$("shuffle").onclick=()=>mutate(()=>{for(let i=d.shots.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[d.shots[i],d.shots[j]]=[d.shots[j],d.shots[i]]}selected=0});
$("court").onclick=e=>{if(!d.shots[selected])return;const rect=$("court").getBoundingClientRect();const fraction=Math.max(0,Math.min(1,((e.clientX-rect.left)/rect.width-.08)/.84));mutate(()=>{d.shots[selected].dropPoint=Math.round((fraction*20-10)*2)/2})};
function exportJSON(){const errors=valid();if(errors.length)return message(errors.join("\n"),"bad");const blob=new Blob([JSON.stringify(c.clean(d),null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=el("a");a.href=url;a.download=(d.name.trim().replace(/[^a-zA-Z0-9_-]+/g,"_").slice(0,80)||"drill")+".json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);message("Exported portable JSON. No credentials or account IDs included.","good")}
$("export").onclick=exportJSON;$("export2").onclick=exportJSON;
function renderQueue(){const e=$("importQueue");e.replaceChildren();e.hidden=queue.length<2;if(e.hidden)return;e.append(el("h3","Imported drill collection"));queue.forEach((q,i)=>{e.append(button((i+1)+". "+q.name,()=>{setDraft(q);message("Loaded "+q.name+" for review.")}))})}
$("load").onclick=()=>$("file").click();
$("file").onchange=async()=>{try{const f=$("file").files[0];if(!f)return;if(f.size>3_000_000)throw Error("JSON exceeds 3 MB.");const list=c.parseImport(JSON.parse(await f.text()),context());queue=list;setDraft(list[0]);renderQueue();message("Loaded "+list.length+" drill"+(list.length===1?"":"s")+". Check the selected sport and position, especially for raw Pongbot JSON.")}catch(e){message("Import failed: "+err(e),"bad")}finally{$("file").value=""}};
async function request(path,payload,session=account){
 const method=payload===undefined?"GET":"POST";
 const headers={"Content-Type":"application/json; charset=UTF-8","Accept":"application/json","Authorization":session?.token||"","versionNo":"v2.0.5","sn":session?.device?.deviceName||"","appOs":"android","clientType":"C","deviceMode":"2","Accept-Language":"en-US"};
 let res;
 try{res=await fetch(api+path,{method,headers,body:method==="POST"?JSON.stringify(payload):undefined,credentials:"omit",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(25000)})}
 catch(e){throw Error(local?"Local bridge or Pongbot request failed. Check connection.": "Browser could not reach Pongbot (network, timeout or CORS). See local bridge setup.")}
 if(!res.ok)throw Error("Pongbot HTTP "+res.status);
 let data;try{data=await res.json()}catch{throw Error("Invalid Pongbot response.")}
 if(data.code!==0)throw Error("Pongbot returned code "+String(data.code??"unknown")+(data.code===401?" (sign in again)":"")+".");
 return data.data;
}
function rows(data){if(Array.isArray(data))return data;if(Array.isArray(data?.rows))return data.rows;throw Error("Unexpected library response.")}
async function task(fn){if(busy)return;busy=true;updateButtons();try{await fn()}catch(e){message(err(e),"bad")}finally{busy=false;updateButtons()}}
$("connect").onclick=()=>{$("accountError").hidden=true;$("password").value="";$("accountDialog").showModal()};
$("cancelLogin").onclick=()=>{$("password").value="";$("accountDialog").close()};
$("accountDialog").addEventListener("close",()=>{$("password").value=""});
$("login").onclick=()=>task(async()=>{
 const error=$("accountError");error.hidden=true;
 const email=$("email").value.trim(), password=$("password").value, remember=$("remember").checked;
 $("password").value="";
 try{
  if(!email||!password)throw Error("Enter email and password.");
  const login=await request(paths.login,{account:email,password},null);
  if(typeof login?.token!=="string"||!login.token)throw Error("No usable token returned.");
  const provisional={token:login.token};
  const devices=rows(await request(paths.devices,{pageNum:1,pageSize:100,model:["pace","aura"]},provisional)).filter(x=>x.model?.toUpperCase()==="AURA"&&x.productSeries==="A28"&&typeof x.deviceName==="string");
  if(!devices.length)throw Error("No supported AURA A28 device was found.");
  let device=devices[0];
  if(devices.length>1){
    const choice=prompt("Select your Aura:\n"+devices.map((x,i)=>(i+1)+". "+(x.nickName||x.appNameEn||"AURA")).join("\n"),"1");
    if(choice===null||!Number.isInteger(Number(choice))||!devices[Number(choice)-1])throw Error("Device selection cancelled or invalid.");
    device=devices[Number(choice)-1];
  }
  account={token:login.token,device:{deviceName:device.deviceName,nickName:device.nickName||device.appNameEn||"AURA",productSeries:device.productSeries}};
  store(SESSION,remember?account:null);$("accountDialog").close();clearLibrary();message("Connected to Pongbot. Use device position, then refresh your drill library.","good");
  render();
 }catch(e){error.hidden=false;error.className="notice bad";error.textContent=err(e)}
});
$("logout").onclick=()=>{account=null;store(SESSION,null);clearLibrary();message("Disconnected locally. This does not revoke the vendor session.");render()};
async function getPosition(sport,session=account){const data=await request(paths.position,{sportType:sport,deviceName:session.device.deviceName},session);if(data?.devicePosition==null||data.devicePosition===""||!Number.isInteger(Number(data.devicePosition)))throw Error("Device did not return a usable position code.");return Number(data.devicePosition)}
$("devicePosition").onclick=()=>task(async()=>{const sport=d.sport, rev=revision;const p=await getPosition(sport);if(rev!==revision)throw Error("Draft changed while loading. Try again.");mutate(()=>{d.position=p;clearLibrary()});message("Device position loaded: "+p,"good")});
async function fetchLibrary(ctx){
 if(!Number.isInteger(ctx.position))throw Error("Choose or load a machine position.");
 const items=[];let page=1;
 do{
  const data=await request(paths.list,{pageNum:page,pageSize:100,productSeries:ctx.productSeries,devicePosition:String(ctx.position),itemType:null,folderId:null,sportType:ctx.sport,ballType:ctx.ballType});
  items.push(...rows(data));
  if(Array.isArray(data)||page>=Number(data.pages??1))break;
  page++;if(page>30)throw Error("Library pagination exceeded 30 pages.");
 }while(true);
 return items.filter(x=>x.itemType==="group"&&/^[0-9]+$/.test(String(x.id)));
}
async function detail(item,ctx){const id=String(item.id);if(!/^[0-9]+$/.test(id))throw Error("Invalid drill identifier.");const data=await request(paths.detail+id);if(!Array.isArray(data)||data.length!==1)throw Error("Unsupported drill detail shape.");return c.fromGroup(data[0],ctx)}
async function showLibrary(ctx=context()){
 const items=await fetchLibrary(ctx);
 if(!sameContext(ctx,context()))return;
 libraryContext=ctx;const e=$("library");e.replaceChildren();e.append(el("small",items.length+" top-level custom drill"+(items.length===1?"":"s")+" · "+ctx.sport));
 items.forEach(item=>{const row=el("div",null,"libraryrow");row.append(el("span",item.name||item.groupName||"Unnamed"),button("Load",()=>task(async()=>{const q=await detail(item,ctx);setDraft(q);message("Loaded "+q.name+". Editing here does not modify the original.","good")})));e.append(row)});
}
$("refresh").onclick=()=>task(async()=>{await showLibrary();message("Library refreshed.","good")});
$("getLimits").onclick=()=>task(async()=>{
 const ctx=context(),body={productSeries:ctx.productSeries,sportType:ctx.sport,ballType:ctx.ballType,devicePosition:ctx.position};
 const result={};try{result.parameterConfig=await request(paths.limits,body)}catch(e){result.parameterConfigError=err(e)}
 try{result.defaultShot=await request(paths.defaults,{model:ctx.model,devicePosition:ctx.position,sportType:ctx.sport,ballType:ctx.ballType})}catch(e){result.defaultShotError=err(e)}
 $("limitText").textContent=JSON.stringify(result,null,2).slice(0,40000);$("limits").hidden=false;message("Read-only parameter responses loaded for inspection. No new physical constraints inferred automatically.")
});
function savePending(v){pending=v;store(PENDING,v);updateButtons()}
$("push").onclick=()=>task(async()=>{
 if(pending)throw Error("Check the previous save first.");
 if(!$("review").checked||!account)throw Error("Connect and review the draft first.");
 const want=c.clean(d), ctx=context(), rev=revision, payload=c.payload(want);
 if(want.sport!=="Padel"||want.position!==103)throw Error("Live creation is currently enabled only for the tested padel position 103. You can export other drafts as JSON.");
 const livePos=await getPosition(want.sport);if(livePos!==want.position)throw Error("Selected position does not match your device. Use device position.");
 const before=await fetchLibrary(ctx);
 if(before.some(x=>(x.name||x.groupName)===want.name.trim()))throw Error("A drill with this name already exists. Choose a unique name; existing drills will not be changed.");
 if(revision!==rev||!$("review").checked)throw Error("Draft changed during checks. Review again.");
 if(!confirm("Create one new drill called “"+want.name.trim()+"” in your Pongbot account? Keep the machine off."))return;
 savePending({draft:want,ctx,name:want.name.trim(),deviceName:account.device.deviceName});
 try{await request(paths.create,payload)}catch(e){throw Error("Save result uncertain: "+err(e)+" Check previous save before attempting another.")}
 await checkPending();
});
async function checkPending(){
 if(!pending||!account)return;
 const p=pending;if(account.device.deviceName!==p.deviceName)throw Error("Reconnect the original device to check this save.");
 const items=await fetchLibrary(p.ctx), matches=items.filter(x=>(x.name||x.groupName)===p.name);
 if(matches.length===1){
   const actual=await detail(matches[0],p.ctx);
   if(c.matches(p.draft,actual)){savePending(null);message("Saved and read back successfully. Shot settings match. Check the official app before operating.","good");try{await showLibrary()}catch{}return}
   message("A drill with this name exists, but its settings differ. Inspect it in the official app. No automatic retry.","warn");
 }else{message(matches.length?"Multiple matching drills found. No automatic retry.":"No matching drill found yet. Refresh the official app before deciding whether the save failed.","warn")}
 if(confirm("Clear the pending-save warning only if you have independently checked the official app. This will not retry or modify anything."))savePending(null);
}
$("resolvePending").onclick=()=>task(checkPending);
$("settings").onclick=()=>{$("aiSecret").value=ai.secret||"";$("rememberAI").checked=!!read(AI);$("settingsDialog").showModal()};
$("cancelAI").onclick=()=>{$("aiSecret").value="";$("settingsDialog").close()};
$("settingsDialog").addEventListener("close",()=>{$("aiSecret").value=""});
$("saveAI").onclick=()=>{try{
 const secret=$("aiSecret").value.trim();
 if(!secret){ai={url:AI_ENDPOINT,secret:""};store(AI,null)}else{
   if(secret.length<32)throw Error("Enter your generator access token (at least 32 characters).");
   ai={url:AI_ENDPOINT,secret};store(AI,$("rememberAI").checked?{secret}:null);
 }
 $("settingsDialog").close();updateButtons();message("AI settings updated.","good")
 }catch(e){message(err(e),"bad");alert(err(e))}};
$("examplePrompt").onclick=()=>{$("prompt").value="Create a padel drill for overhead practice: three high-arc balls with ample recovery time, then a moderate lower feed. Repeat the pattern. Keep the pace manageable."};
$("generate").onclick=()=>task(async()=>{
 const description=$("prompt").value.trim();if(!description)throw Error("Describe a drill first.");
 if(!ai.url||!ai.secret){$("settings").click();return}
 if(!Number.isInteger(d.position))throw Error("Select a machine position first.");
 if(d.sport!=="Padel"||d.position!==103)throw Error("AI generation currently targets the tested padel position 103. Manual design is available for other sports.");
 const ctx=context(),rev=revision;
 message("Generating editable draft…");
 let r;try{r=await fetch(AI_ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+ai.secret},body:JSON.stringify({description,context:ctx}),credentials:"omit",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(145000)})}catch{recordUsage([],true);throw Error("AI endpoint unreachable. Check setup, access token and CORS. Usage is unconfirmed.")}
 const output=await r.json().catch(()=>null);
 if(Array.isArray(output?.attempts)&&output.attempts.length)recordUsage(output.attempts);
 else if(r.ok&&output?.generation?.provider==="OpenRouter Free")recordUsage([{provider:"OpenRouter Free",outcome:"success"}]);
 else if(r.ok&&output?.generation?.provider==="1min.AI")recordUsage([{provider:"1min.AI",outcome:"success"}]);
 else if(r.ok&&output?.generation?.provider==="OpenAI")recordUsage([{provider:"1min.AI",outcome:"unknown"},{provider:"OpenAI",outcome:"success"}]);
 else if(r.ok||r.status===502||r.status===422)recordUsage([],true);
 if(!r.ok)throw Error(output?.error||("AI service returned HTTP "+r.status+". Check backend configuration."));
 if(!output)throw Error("AI service returned invalid JSON.");
 const next=c.aiDraft(output,ctx);
 if(rev!==revision)throw Error("Your draft changed while AI was generating. No draft was overwritten.");
 if(!confirm("Replace the current draft with the generated draft? Undo is available."))return message("AI draft discarded. Existing drill unchanged.");
 setDraft(next);const provider=output.generation?.provider==="OpenRouter Free"?"OpenRouter Free"+(typeof output.generation?.model==="string"?" ("+output.generation.model.slice(0,160)+")":""):output.generation?.provider==="1min.AI"?"1min.AI"+(output.generation?.fallbackReason?" (automatic fallback)":""):output.generation?.provider==="OpenAI"?"OpenAI (automatic fallback)":"AI";message("Draft generated by "+provider+". Read its notes, check every shot, and adjust before saving.","good");
});
render();setupUsage();
if(pending)message("A prior save needs verification. Connect to its device and select Check previous save.","warn");
})();
