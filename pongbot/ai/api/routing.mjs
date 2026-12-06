import { FEATURES, ROUTING_VERSION, RoutingError, tokenMatches } from "../lib/routing.mjs";
import { productionRouting } from "../lib/routing-store.mjs";

const handlers = {
  shared: "ROUTING_SHARED_TOKEN",
  torbox: "ROUTING_TORBOX_TOKEN",
};

const DIAGNOSTIC_VERSION="managed-ai-controls-v1";
const gatewayHosts={shared:"https://jon-apps-ai.vercel.app",torbox:"https://stremio-web-ai.vercel.app"};
const policyFields=["strategy","model","oneMinModel","freeModel","openAIEffort","oneMinEffort"];
function matchesPolicy(a,b){
 return a&&b&&a.revision===b.revision&&policyFields.every(k=>a[k]===b[k])&&JSON.stringify(a.order)===JSON.stringify(b.order);
}
function capture(){return {code:0,value:null,setHeader(){},status(n){this.code=n;return this},json(v){this.value=v;return this},end(){return this}};}
const safe=s=>typeof s==="string"&&/^[a-zA-Z0-9_.:/ -]{1,160}$/.test(s)?s:null;
async function remoteDiagnostic(client,body,env,fetcher,timeout){
 const token=env[handlers[client]];
 if(!token)throw Error("gateway_not_configured");
 const response=await fetcher(gatewayHosts[client]+"/api/diagnostic",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(timeout),redirect:"error"});
 const data=await response.json();
 if(data.version!==DIAGNOSTIC_VERSION||!response.ok)throw Error("gateway_verification_unavailable");
 return data;
}
async function verifySaved(routing,body,env,fetcher){
 const state=await routing.status(),requested=body.features??Object.keys(FEATURES);
 if(!Array.isArray(requested)||!requested.length||requested.length>Object.keys(FEATURES).length||new Set(requested).size!==requested.length||!requested.every(f=>Object.hasOwn(FEATURES,f)))throw new RoutingError("invalid_feature",400);
 if(state.revision!==body.revision)return {ok:false,revision:state.revision,reason:"revision_changed",checks:[]};
 const checks=(await Promise.all(["local","shared","torbox"].map(async client=>{
  const features=requested.filter(f=>FEATURES[f].client===client);if(!features.length)return [];
  try{
   if(client==="local"){
    // The generator and toolbox share this deployed router and read its CAS state.
    // Check each public production health endpoint without invoking inference.
    return await Promise.all(features.map(async feature=>{
     const route=await routing.policy(feature);
     try{
      const response=await fetcher("https://pongbot-drill-generator.vercel.app/api/"+(feature==="pongbot"?"generate":"toolbox"),{method:"GET",redirect:"error",signal:AbortSignal.timeout(5000)});
      const d=await response.json(),ok=response.ok&&d.managedControls===DIAGNOSTIC_VERSION&&matchesPolicy(route,state.features[feature]);
      return {feature,ok,version:d.managedControls??null,deployment:d.deployment??env.VERCEL_URL??null,reason:ok?"live_policy_matches":"gateway_or_policy_unconfirmed"};
     }catch{return {feature,ok:false,reason:"gateway_unavailable"}}
    }));
   }
   const result=await remoteDiagnostic(client,{action:"inspect",features},env,fetcher,18000);
   return features.map(feature=>{
    const row=result.rows?.find(x=>x.feature===feature);
    const ok=row?.ok===true&&matchesPolicy(row.route,state.features[feature]);
    return {feature,ok,version:result.version,deployment:result.deployment??null,reason:ok?"live_policy_matches":"policy_unconfirmed"};
   });
  }catch{return features.map(feature=>({feature,ok:false,reason:"gateway_unavailable"}));}
 }))).flat();
 const latest=await routing.status();
 return {ok:latest.revision===state.revision&&checks.every(x=>x.ok),revision:latest.revision,checks,reason:latest.revision!==state.revision?"revision_changed":checks.every(x=>x.ok)?"verified":"gateway_unconfirmed"};
}
async function runFeatureTest(routing,body,env,fetcher){
 const feature=body.feature;
 if(!Object.hasOwn(FEATURES,feature)||!Number.isSafeInteger(body.revision))throw new RoutingError("invalid_feature",400);
 const before=await routing.policy(feature);
 if(before.revision!==body.revision)return {ok:false,reason:"revision_changed",revision:before.revision};
 if(!before.order.length)return {ok:false,skipped:true,reason:"disabled",feature};
 const client=FEATURES[feature].client;
 try{
  if(client!=="local")return await remoteDiagnostic(client,{action:"test",feature,revision:body.revision},env,fetcher,105000);
  const start=Date.now(),res=capture();
  if(feature==="pongbot"){
   const {createGenerator}=await import("./generate.mjs");
   await createGenerator({env,getRouting:()=>routing})({method:"POST",headers:{authorization:"Bearer "+env.STUDIO_ACCESS_TOKEN},body:{description:"A simple two-shot moderate practice drill. Use one repeat per shot.",context:{sport:"Padel",ballType:"padelDefault",position:103,model:"AURA",productSeries:"A28"}}},res);
  }else{
   const {default:toolbox}=await import("./toolbox.mjs");
   await toolbox({method:"POST",headers:{authorization:"Bearer "+env.TOOLBOX_ACCESS_TOKEN},body:{op:"request",args:{method:"POST",path:"/openai/v1/chat/completions",body:{model:"routing-auto",messages:[{role:"user",content:"Reply with the single word READY."}],max_completion_tokens:512}}}},res);
  }
  const v=res.value??{},after=await routing.policy(feature);
  const valid=res.code===200&&(feature==="pongbot"?Array.isArray(v.shots)&&v.shots.length>0:typeof v.choices?.[0]?.message?.content==="string"&&v.choices[0].message.content.trim().length>0);
  return {version:DIAGNOSTIC_VERSION,deployment:env.VERCEL_URL??null,ok:valid&&after.revision===before.revision,revision:before.revision,feature,httpStatus:res.code,provider:safe(v.generation?.provider??v.provider),model:safe(v.generation?.model??v.model),elapsedMs:Date.now()-start,reason:after.revision!==before.revision?"configuration_changed_during_test":valid?"validated_sample":"sample_failed"};
 }catch{return {feature,ok:false,reason:"test_unavailable"};}
}
export function createRoutingHandler({ env = process.env, getRouting = () => productionRouting(env), fetcher=fetch } = {}) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method === "GET") return res.status(200).json({ version: ROUTING_VERSION });
    if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
    const token = req.headers.authorization;
    const admin = tokenMatches(token, env.ROUTING_ADMIN_TOKEN);
    const client = Object.keys(handlers).find(name => tokenMatches(token, env[handlers[name]]));
    if (!admin && !client) return res.status(401).json({ error: "unauthorized" });
    try {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
      if (!body || JSON.stringify(body).length > 220_000) return res.status(400).json({ error: "invalid_request" });
      const routing = getRouting();
      if (admin) {
        if (body.action === "status") return res.status(200).json(await routing.status());
        if (body.action === "check") return res.status(200).json(await routing.checkProvider(body.provider));
        if (body.action === "catalog") return res.status(200).json(await routing.catalog());
        if (body.action === "save") return res.status(200).json(await routing.save(body));
        if (body.action === "verify") return res.status(200).json(await verifySaved(routing,body,env,fetcher));
        if (body.action === "test") return res.status(200).json(await runFeatureTest(routing,body,env,fetcher));
        return res.status(400).json({ error: "invalid_action" });
      }
      if (!Object.hasOwn(FEATURES, body.feature) || FEATURES[body.feature].client !== client) {
        return res.status(403).json({ error: "feature_not_allowed" });
      }
      if (body.action === "claim-arcade-free" || body.action === "claim-arcade-fallback") {
        if (client !== "shared" || !["arcade-memory","arcade-settings","arcade-recommendations","arcade-game-bot"].includes(body.feature)) return res.status(403).json({error:"feature_not_allowed"});
        return res.status(200).json(body.action === "claim-arcade-free" ? await routing.claimArcadeFree(body.feature, body.fallback === true, body.includeModel === true, body.ordered === true) : await routing.claimArcadeFallback(body.feature, body.ticket, body.includeModel === true));
      }
      if(body.action==="claim-arcade-provider"){
        if(client!=="shared"||!body.feature.startsWith("arcade-")||body.routingVersion!==3)return res.status(403).json({error:"feature_not_allowed"});
        return res.status(200).json(await routing.claimArcadeProvider(body.feature,body.provider,body.revision));
      }
      if (body.action === "policy") return res.status(200).json(await routing.policy(body.feature));
      if (body.action === "openai") return res.status(200).json(await routing.openAI(body.feature, body.input, body.routingVersion===3?body.revision:undefined));
      if (body.action === "report") {
        await routing.report(body.feature, body.attempts);
        return res.status(200).json({ ok: true });
      }
      return res.status(400).json({ error: "invalid_action" });
    } catch (error) {
      return res.status(error instanceof RoutingError ? error.status : error instanceof SyntaxError ? 400 : 503)
        .json({ error: error instanceof RoutingError ? error.code : error instanceof SyntaxError ? "invalid_request" : "routing_storage_unavailable" });
    }
  };
}

export default createRoutingHandler();
