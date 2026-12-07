import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

export const ROUTING_VERSION = "routing-v1";
export const MAX_BUDGET_CENTS = 10_000;
const DAY = 86_400_000;
const PENDING_LIMIT = 25;
const MONTH_ZONE = "America/New_York";
const monthFormatter = new Intl.DateTimeFormat("en-US", {timeZone:MONTH_ZONE, year:"numeric", month:"2-digit"});
function monthKey(at) {
  const parts = Object.fromEntries(monthFormatter.formatToParts(new Date(at)).map(({type,value})=>[type,value]));
  return parts.year+"-"+parts.month;
}
const MODEL_RATES = {
  "gpt-6-luna": { input: 0.10, output: 0.50 },
  "gpt-6.2-sol": { input: 2.00, output: 10.00 },
  // Standard short-context rates per million tokens. Source: https://developers.openai.com/api/docs/models
  "gpt-6.2-astra": { input: 8, output: 40 },
  "gpt-6-astra": { input: 10, output: 50 },
  "gpt-6.1-sol": { input: 2, output: 10 },
  "gpt-6.1-terra": { input: 1, output: 5 },
  "gpt-6-sol": { input: 2, output: 10 },
};
const MODELS = Object.keys(MODEL_RATES);
const PROVIDERS = ["openrouter", "1min", "openai"];
const providerEnabled = state => Object.fromEntries(PROVIDERS.map(p=>[p,!(state.disabledProviders??[]).includes(p)]));
const ORDER = {
  "free-first": ["openrouter", "1min"],
  "free-openai": ["openrouter", "openai", "1min"],
  "free-only": ["openrouter"],
  "openai-first": ["openai", "1min"],
  "credits-first": ["1min", "openai"],
  "1min-only": ["1min"],
  "openai-only": ["openai"],
  "free-credits-openai": ["openrouter","1min","openai"],
  "openrouter-openai": ["openrouter","openai"],
  "credits-openrouter": ["1min","openrouter"],
  "credits-openrouter-openai": ["1min","openrouter","openai"],
  "credits-openai-openrouter": ["1min","openai","openrouter"],
  "openai-openrouter": ["openai","openrouter"],
  "openai-openrouter-credits": ["openai","openrouter","1min"],
  "openai-credits-openrouter": ["openai","1min","openrouter"],
  paused: [],
};
const shared = Object.keys(ORDER);
const privateText = shared;
const publicArcade = shared;
export const FEATURES = {
  media: { title: "Media Tools", client: "shared", choices: shared },
  html: { title: "HTML Toolbox", client: "shared", choices: shared },
  rename: { title: "PathShift", client: "shared", choices: shared },
  utility: { title: "Utility Hub", client: "shared", choices: shared },
  "arcade-memory": { title: "Arcade Memory setup", client: "shared", choices: publicArcade },
  "arcade-settings": { title: "Arcade game setup", client: "shared", choices: publicArcade },
  "arcade-recommendations": { title: "Arcade Retro recommendations", client: "shared", choices: publicArcade },
  "arcade-game-bot": { title: "Arcade Chat bonus game packs", client: "shared", choices: publicArcade },
  "comment-master": { title: "Comment Master, public or synthetic inputs", client: "shared", choices: shared },
  "crossword-themes": { title: "Crossword Studio themes", client: "shared", choices: shared },
  torbox: { title: "TorBox Web Player", client: "torbox", choices: shared },
  pongbot: { title: "Pongbot drill generator", client: "local", choices: shared },
  "toolbox-text": { title: "AI Toolbox automatic text chat", client: "local", choices: privateText },
};

export class RoutingError extends Error {
  constructor(code, status = 503) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const own = (obj, key) => Object.hasOwn(obj, key);
const plain = obj => obj !== null && typeof obj === "object" && !Array.isArray(obj);
const fail = (code, status) => { throw new RoutingError(code, status); };
const hash = value => createHash("sha256").update(value).digest();
const validModelId = id => typeof id === "string" && /^[a-zA-Z0-9_.:/-]{1,160}$/.test(id);
const strictSchemaFeatures = new Set(["pongbot","torbox"]);
// The 1min compatible endpoint is the availability authority. This separate
// capability list is from https://docs.1min.ai/docs/api/openai-compatible.
// Unknown/new IDs can be used for compatible text, but not strict schemas.
const oneMinSchemaModels = new Set([
  "gpt-4.1","gpt-4.1-mini","gpt-4.1-nano","gpt-4o","gpt-4o-mini",
  "gpt-5","gpt-5-mini","gpt-5-nano","gpt-5.1","gpt-5.2","gpt-5.4","gpt-5.4-mini","gpt-5.4-nano","gpt-5.5","gpt-5.6-luna","gpt-5.6-terra","gpt-5.6-sol",
  "gpt-6-astra","gpt-6-sol","gpt-6-luna","gpt-6.1-sol","gpt-6.1-terra","gpt-6.2-astra","gpt-6.2-sol","o3","o3-mini",
  "magistral-medium-latest","magistral-small-latest","ministral-14b-latest","mistral-large-2512","mistral-large-4","mistral-large-latest","mistral-medium-3-5","mistral-medium-latest","mistral-small-2603","mistral-small-latest","open-mistral-nemo",
  "meta/muse-spark-1.1","meta/muse-spark-1.2","meta/muse-spark-1.3","meta/muse-wonder","meta/muse-ember"
]);
const modelFeatures = provider => Object.keys(FEATURES).filter(f=>FEATURES[f].choices.some(s=>ORDER[s].includes(provider)));
const MODEL_FIELDS={openai:"model","1min":"oneMinModel",openrouter:"freeModel"};
const EFFORT_FIELDS={openai:"openAIEffort","1min":"oneMinEffort"};
const freeModelId=id=>id==="auto"||(validModelId(id)&&id.endsWith(":free"));
export function reasoningChoices(provider,model){
  if(provider==="openai"&&own(MODEL_RATES,model))return ["default",...(["gpt-6-luna","gpt-6-sol","gpt-6.1-terra"].includes(model)?["none"]:[]),"low","medium","high","xhigh","max"];
  // Only expose documented, known model-dependent values on the adapter.
  if(provider==="1min"&&/^gpt-6(?:\.[12])?-(?:astra|sol|terra|luna)$/.test(model))
    return ["default",...(["gpt-6-luna","gpt-6-sol","gpt-6.1-terra"].includes(model)?["none"]:[]),"low","medium","high","xhigh"];
  if(provider==="1min"&&/^o3(?:-mini)?$/.test(model))return ["default","low","medium","high"];
  return ["default"];
}
function effortFor(provider,model,effort){
  return reasoningChoices(provider,model).includes(effort)?effort:"default";
}
const configFields=["strategy","model","oneMinModel","freeModel","openAIEffort","oneMinEffort"];
function configOnly(route){return Object.fromEntries(configFields.map(k=>[k,route[k]]));}
function eligibleModel(provider,id,feature) {
  if(!validModelId(id)||!modelFeatures(provider).includes(feature))return false;
  if(provider==="openai")return own(MODEL_RATES,id);
  if(provider==="openrouter")return freeModelId(id);
  return provider==="1min"&&(!strictSchemaFeatures.has(feature)||oneMinSchemaModels.has(id));
}
function modelTargets(provider,feature,id) {
  const targets=feature==="all"?modelFeatures(provider):[feature];
  if(!targets.length||!targets.every(f=>eligibleModel(provider,id,f)))fail("incompatible_model",400);
  return targets;
}
export function tokenMatches(header, token) {
  return typeof token === "string" && token.length >= 32 && typeof header === "string" &&
    header.length <= 300 && timingSafeEqual(hash(header), hash("Bearer " + token));
}

function initial() {
  return { format: 1, revision: 0, routes: {}, history: [],
    spentMicros: 0, pending: {}, metrics: {} };
}

function defaultRoute(feature) {
  return { strategy: FEATURES[feature].client === "local" ? "openai-first" : "free-first", model: MODELS[0], oneMinModel: feature==="pongbot"?"gpt-6.2-sol":"gpt-4.1-mini", freeModel:"auto", openAIEffort:"default", oneMinEffort:"default" };
}

function routeFor(state, feature) {
  if (!own(FEATURES, feature)) fail("unknown_feature", 400);
  const route = {...defaultRoute(feature), ...(state.routes[feature]??{})};
  const enabled = providerEnabled(state);
  // Normalize a historical public Arcade route that the public endpoint could never execute.
  if(!FEATURES[feature].choices.includes(route.strategy))route.strategy=defaultRoute(feature).strategy;
  const configured=ORDER[route.strategy];
  const order=configured.filter(p=>enabled[p]);
  // Preserve the legacy global free-first Arcade safety gate. Choosing an
  // explicit credits-first route is a separate owner-authorized policy.
  return { ...route, order: feature.startsWith("arcade-")&&configured[0]==="openrouter"&&!enabled.openrouter?[]:order, revision: state.revision };
}

export function safeRoute(feature) {
  const route = routeFor(initial(), feature);
  return { ...route, order: route.order.filter(provider => provider !== "openai") };
}

function routeInput(feature, value) {
  if (!own(FEATURES, feature) || !FEATURES[feature].choices.includes(value?.strategy) || !own(MODEL_RATES, value?.model)) {
    fail("invalid_route", 400);
  }
  const oneMinModel=value.oneMinModel??defaultRoute(feature).oneMinModel;
  if(!validModelId(oneMinModel)||(strictSchemaFeatures.has(feature)&&!oneMinSchemaModels.has(oneMinModel)))fail("invalid_route",400);
  const freeModel=value.freeModel??"auto";
  if(!freeModelId(freeModel))fail("invalid_route",400);
  return { strategy: value.strategy, model: value.model, oneMinModel, freeModel,
    openAIEffort:effortFor("openai",value.model,value.openAIEffort??"default"),
    oneMinEffort:effortFor("1min",oneMinModel,value.oneMinEffort??"default") };
}

// One budget for all routed direct OpenAI requests, independent of the key.
function normalizeBudget(state, at) {
  const month = monthKey(at);
  if (!state.budgetMonth) {
    // Keep any legacy grant-era spending and reservations in the current month.
    // Never clear existing usage just because the budget policy changed.
    state.budgetMonth = month;
    for (const pending of Object.values(state.pending)) pending.month ??= month;
  }
  if (month > state.budgetMonth) {
    state.budgetMonth = month;
    state.spentMicros = 0;
  }
  delete state.grant;
}

function descriptor(state, now, configured) {
  const reserved = Object.values(state.pending)
    .filter(row => row.month === state.budgetMonth)
    .reduce((sum, row) => sum + row.micros, 0);
  const remainingMicros = Math.max(0, MAX_BUDGET_CENTS * 10_000 - state.spentMicros - reserved);
  return {
    active: !!configured && providerEnabled(state).openai && remainingMicros > 0,
    configured: !!configured,
    enabled: providerEnabled(state).openai,
    period: state.budgetMonth,
    timeZone: MONTH_ZONE,
    limitCents: MAX_BUDGET_CENTS,
    spentMicros: state.spentMicros,
    reservedMicros: reserved,
    remainingMicros,
  };
}

function exportConfig(state){
  return {version:1,providers:providerEnabled(state),routes:Object.fromEntries(Object.keys(FEATURES).map(f=>[f,configOnly(routeFor(state,f))]))};
}
function monthUsage(state,at){
  const period=monthKey(at);
  if(state.usageMonth!==period){state.usageMonth=period;state.monthlyUsage={};}
  return state.monthlyUsage??={};
}
const tokenCount=n=>Number.isSafeInteger(n)&&n>=0&&n<=1_000_000_000?n:null;
function record(state, feature, a, now) {
  if (!own(FEATURES, feature) || !["openai", "openrouter", "1min"].includes(a?.provider)) return;
  const model = typeof a.model === "string" && /^[a-z0-9_.:/-]{1,160}$/i.test(a.model) ? a.model : null;
  const result = typeof a.outcome === "string" && /^[a-z0-9_]{1,45}$/i.test(a.outcome) ? a.outcome : "unknown";
  const m = state.metrics[feature] ??= { providers: {}, lastSuccess: null };
  const counts = m.providers[a.provider] ??= { success: 0, failure: 0, last: null };
  const last = { model, result, at: new Date(now).toISOString() };
  counts[result === "success" ? "success" : "failure"]++;
  counts.last = last;
  if (result === "success") m.lastSuccess = { ...last, provider: a.provider };
  const features=monthUsage(state,now),byProvider=features[feature]??={};
  const month=byProvider[a.provider]??={attempts:0,success:0,failure:0,inputTokens:0,outputTokens:0,totalTokens:0,reported:0,partial:0,unknown:0,estimatedMicros:0,reasons:{}};
  month.attempts++;month[result==="success"?"success":"failure"]++;
  if(result!=="success"){const key=Object.hasOwn(month.reasons,result)||Object.keys(month.reasons).length<40?result:"other";Object.defineProperty(month.reasons,key,{value:(Object.hasOwn(month.reasons,key)?month.reasons[key]:0)+1,enumerable:true,configurable:true,writable:true});}
  const input=tokenCount(a.usage?.prompt_tokens??a.usage?.inputTokens),output=tokenCount(a.usage?.completion_tokens??a.usage?.outputTokens),total=tokenCount(a.usage?.total_tokens??a.usage?.totalTokens);
  if(input!==null)month.inputTokens+=input;if(output!==null)month.outputTokens+=output;
  if(input!==null&&output!==null){month.reported++;month.totalTokens+=total??input+output;}
  else if(total!==null||input!==null||output!==null){month.partial++;month.totalTokens+=total??((input??0)+(output??0));}
  else month.unknown++;
  if(a.provider==="openai"&&Number.isSafeInteger(a.estimatedMicros)&&a.estimatedMicros>=0)month.estimatedMicros+=a.estimatedMicros;
  if(!["openai"].includes(a.provider)&&a.usage?.credits!==null&&Number.isFinite(a.usage?.credits)&&a.usage.credits>=0&&a.usage.credits<=1e12){
    month.reportedCredits=(month.reportedCredits??0)+a.usage.credits;
    month.creditReports=(month.creditReports??0)+1;
  }
}

function sweep(state, now) {
  normalizeBudget(state, now);monthUsage(state,now);
  for (const [id, pending] of Object.entries(state.pending)) {
    if (now - pending.at > 150_000) {
      if (pending.month === state.budgetMonth) state.spentMicros += pending.micros;
      delete state.pending[id];
    }
  }
}

export function buildPaidRequest(input, model) {
  const { messages, maxTokens, format, effort } = input ?? {};
  if (!own(MODEL_RATES, model) || !Array.isArray(messages) || !messages.length || messages.length > 80 ||
      !messages.every(m => plain(m) && ["system", "developer", "user", "assistant"].includes(m.role) && typeof m.content === "string") ||
      !Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 8192) {
    fail("incompatible_text_request", 400);
  }
  const clean = messages.map(({role, content}) => ({role, content}));
  if (Buffer.byteLength(JSON.stringify(clean)) > 160_000) fail("incompatible_text_request", 400);
  const body = { model, input: clean, max_output_tokens: maxTokens, store: false,
    reasoning: { effort: effort!=="default"&&reasoningChoices("openai",model).includes(effort)?effort:"low" },
    service_tier: "default" };
  if (format) {
    if (format.type === "json_object") body.text = { format: { type: "json_object" } };
    else if (format.type === "json_schema" && typeof format.name === "string" && /^\w{1,64}$/.test(format.name) &&
        plain(format.schema) && JSON.stringify(format.schema).length <= 20_000) {
      body.text = { format: { type: "json_schema", name: format.name, strict: true, schema: format.schema } };
    } else fail("incompatible_text_request", 400);
  }
  return body;
}

const price = (model, input, output) => Math.ceil(MODEL_RATES[model].input * input + MODEL_RATES[model].output * output);

function usageFrom(data) {
  const u = data?.usage;
  if (!Number.isSafeInteger(u?.input_tokens) || u.input_tokens < 0 ||
      !Number.isSafeInteger(u?.output_tokens) || u.output_tokens < 0) return null;
  return { prompt_tokens: u.input_tokens, completion_tokens: u.output_tokens,
    total_tokens: u.input_tokens + u.output_tokens, completion_tokens_details: u.output_tokens_details };
}

function providerError(code, status) {
  if (/content_filter|content_policy|moderation|safety|refusal/i.test(String(code))) return "refused";
  if (status === 401 || status === 403) return "provider_authentication";
  if (status === 402 || /credit|quota|spend_limit/i.test(String(code))) return "credits_exhausted";
  if (status === 429) return "rate_limited";
  if (status === 404) return "model_unavailable";
  return "provider_unavailable";
}

export function makeRouting({ store, env = process.env, fetcher = fetch, now = Date.now }) {
  const openAIConfigured = !!env.OPENAI_API_KEY;
  async function read() {
    const value = await store.read();
    if (value && (value.state?.format !== 1 || !value.etag)) fail("storage_invalid");
    return value ?? { state: initial(), etag: null };
  }

  async function change(update) {
    for (let i = 0; i < 8; i++) {
      const { state, etag } = await read();
      const at = now();
      sweep(state, at);
      const result = update(state, at);
      if (await store.write(state, etag)) return result;
      // Jitter limits repeated collisions without ever accepting stale writes.
      await new Promise(resolve => setTimeout(resolve, 18 + Math.floor(Math.random() * 30)));
    }
    fail("storage_busy", 409);
  }

  async function fetchCatalog(provider) {
    const endpoints={
      openrouter:["OPENROUTER_API_KEY","https://openrouter.ai/api/v1/models"],
      "1min":["ONEMIN_API_KEY","https://api.1min.ai/openai/v1/models"],
      openai:["OPENAI_API_KEY","https://api.openai.com/v1/models"]
    };
    if(!own(endpoints,provider))fail("invalid_provider",400);
    const [keyName,url]=endpoints[provider],key=env[keyName];
    const result=(ok,reason,models=[],reportedCount=0)=>({ok,reason,models,reportedCount,checkedAt:new Date(now()).toISOString()});
    if(!key)return result(false,"not_configured");
    try {
      const response=await fetcher(url,{method:"GET",redirect:"error",signal:AbortSignal.timeout(8000),headers:{Authorization:"Bearer "+key,Accept:"application/json"}});
      if(!response.ok)return result(false,response.status===401||response.status===403?"authentication_rejected":"provider_http_"+response.status);
      const body=await response.json();
      if(!Array.isArray(body?.data)||body.data.length>10000)return result(false,"unexpected_response");
      const ids=new Map();
      for(const item of body.data)if(validModelId(item?.id)&&!ids.has(item.id))ids.set(item.id,item);
      const models=[...ids].map(([id,item])=>{
        let features=modelFeatures(provider).filter(f=>eligibleModel(provider,id,f));
        if(provider==="openrouter"){
          const price=item.pricing,params=Array.isArray(item.supported_parameters)?item.supported_parameters:[];
          const zero=price&&price.prompt!=null&&price.completion!=null&&String(price.prompt).trim()!==""&&String(price.completion).trim()!==""&&Number(price.prompt)===0&&Number(price.completion)===0&&(price.request==null||Number(price.request)===0);
          const text=item.architecture?.input_modalities?.includes("text")&&item.architecture?.output_modalities?.includes("text");
          if(!zero||!text||!id.endsWith(":free"))features=[];
          else features=features.filter(f=>!strictSchemaFeatures.has(f)||params.includes("structured_outputs"));
          if(!params.includes("response_format"))features=features.filter(f=>f!=="arcade-game-bot");
        }
        return {id,owner:validModelId(item.owned_by)?item.owned_by:null,features,
          efforts:reasoningChoices(provider,id),
          ...(provider==="openai"&&own(MODEL_RATES,id)?{rates:MODEL_RATES[id]}:{})};
      }).filter(m=>m.features.length).sort((a,b)=>a.id.localeCompare(b.id));
      if(provider==="openrouter")models.unshift({id:"auto",features:modelFeatures(provider),efforts:["default"],automatic:true});
      return result(true,"live",models,ids.size);
    }catch{return result(false,"unreachable");}
  }
  async function requireAvailable(provider,id,targets) {
    if(provider==="openrouter"&&id==="auto")return;
    const catalog=await fetchCatalog(provider);
    if(!catalog.ok)fail("catalog_unavailable",503);
    if(!catalog.models.some(m=>m.id===id&&targets.every(f=>m.features.includes(f))))fail("model_unavailable",400);
  }
  const remember=(state,feature,previous,at)=>{
    state.history.unshift({feature,previous:routeInput(feature,previous),revision:state.revision,at:new Date(at).toISOString()});
    state.history=state.history.slice(0,48);
  };
  const info = (state, at) => ({
    version: ROUTING_VERSION,
    revision: state.revision,
    models: MODELS,
    modelFeatures:Object.fromEntries(PROVIDERS.map(p=>[p,modelFeatures(p)])),
    strategyOrders:ORDER,
    providerEnabled: providerEnabled(state),
    providerConfigured: { openrouter: !!env.OPENROUTER_API_KEY, "1min": !!env.ONEMIN_API_KEY, openai: !!env.OPENAI_API_KEY },
    features: Object.fromEntries(Object.keys(FEATURES).map(f => {const route=routeFor(state,f);return [f,{ ...FEATURES[f],...route,efforts:{openai:reasoningChoices("openai",route.model),"1min":reasoningChoices("1min",route.oneMinModel)}}];})),
    history: state.history,
    budget: descriptor(state, at, openAIConfigured),
    metrics: state.metrics, monthlyUsage:monthUsage(state,at),usageMonth:monthKey(at), configuration:exportConfig(state),canRestoreConfiguration:!!state.previousConfiguration,
    openAIConfigured: !!env.OPENAI_API_KEY,
    oneMinConfigured: !!env.ONEMIN_API_KEY,
  });

  return {
    async status() { const {state}=await read(); const at=now(); sweep(state,at); return info(state,at); },
    async catalog() { const [oneMin,openai,openrouter]=await Promise.all([fetchCatalog("1min"),fetchCatalog("openai"),fetchCatalog("openrouter")]);return {"1min":oneMin,openai,openrouter}; },
    async checkProvider(provider) {
      const endpoints = {
        openrouter: ["OPENROUTER_API_KEY","https://openrouter.ai/api/v1/key"],
        "1min": ["ONEMIN_API_KEY","https://api.1min.ai/openai/v1/models"],
        openai: ["OPENAI_API_KEY","https://api.openai.com/v1/models"],
      };
      if (!own(endpoints,provider)) fail("invalid_provider",400);
      const [keyName,url]=endpoints[provider], key=env[keyName];
      if (!key) return {provider,configured:false,ok:false,result:"not_configured"};
      try {
        const response=await fetcher(url,{method:"GET",redirect:"error",signal:AbortSignal.timeout(8000),headers:{Authorization:"Bearer "+key,Accept:"application/json"}});
        if(!response.ok) {
          try{await response.body?.cancel();}catch{}
          return {provider,configured:true,ok:false,result:response.status===401||response.status===403?"authentication_rejected":"http_error",status:response.status};
        }
        const json=await response.json();
        const ok=provider==="openrouter"?plain(json?.data):Array.isArray(json?.data);
        return {provider,configured:true,ok,result:ok?"authenticated":"unexpected_response",status:response.status};
      } catch {
        return {provider,configured:true,ok:false,result:"unreachable"};
      }
    },
    async policy(feature) { return routeFor((await read()).state, feature); },
    // v3 requests use the current ordered policy with an atomic reservation
    // for each actual provider attempt. The legacy v1/v2 paths remain intact.
    async claimArcadeProvider(feature, provider, revision) {
      if(!feature.startsWith("arcade-")||!own(FEATURES,feature)||!["openrouter","1min"].includes(provider))fail("feature_not_allowed",403);
      return change((state,at)=>{
        if(!Number.isSafeInteger(revision)||state.revision!==revision)fail("stale_policy",409);
        const route=routeFor(state,feature);
        if(!route.order.includes(provider))fail("provider_disabled",503);
        const key=provider==="openrouter"?"arcadeFreeClaims":"arcadePaidClaims";
        const claims=(state[key]??[]).filter(ts=>Number.isFinite(ts)&&ts>at-DAY);
        if(claims.length>=30||claims.filter(ts=>ts>at-60000).length>=4)fail(provider==="openrouter"?"arcade_free_limit":"arcade_fallback_limit",429);
        state[key]=[...claims,at];
        return provider==="openrouter"?{ok:true,freeModel:route.freeModel}:{ok:true,model:route.oneMinModel,effort:route.oneMinEffort};
      });
    },
    async claimArcadeFree(feature, fallbackRequested = false, includeModel = false, ordered = false) {
      if (!['arcade-memory','arcade-settings','arcade-recommendations','arcade-game-bot'].includes(feature)) fail('feature_not_allowed',403);
      const ticket = fallbackRequested === true ? randomUUID() : null;
      return change((state, at) => {
        const selected=routeFor(state,feature),order=selected.order.filter(p=>p!=="openai");
        // Only the trusted gateway, acting on v2 consent, may request a
        // primary credit reservation. It is subject to the same atomic daily
        // paid cap plus a rolling-minute cap, and never grants direct OpenAI.
        if(ordered===true&&fallbackRequested===true&&order[0]==="1min"&&ORDER[selected.strategy].filter(p=>p!=="openai")[0]==="1min"){
          const paid=(state.arcadePaidClaims??[]).filter(ts=>Number.isFinite(ts)&&ts>at-DAY);
          if(paid.length<30&&paid.filter(ts=>ts>at-60000).length<4){
            state.arcadePaidClaims=[...paid,at];
            return {ok:true,primaryPaid:true,freeFallback:order.includes("openrouter"),model:selected.oneMinModel,...(selected.oneMinEffort!=="default"?{effort:selected.oneMinEffort}:{})};
          }
          if(!order.includes("openrouter"))fail("arcade_fallback_limit",429);
          // A capped paid-first route may still use the separately capped free provider.
        }
        if (!order.includes('openrouter')) fail('arcade_free_disabled',503);
        const claims = (state.arcadeFreeClaims ?? []).filter(ts => Number.isFinite(ts) && ts > at - DAY);
        if (claims.length >= 30 || claims.filter(ts => ts > at - 60_000).length >= 4) fail('arcade_free_limit',429);
        state.arcadeFreeClaims = [...claims, at];
        // Tickets are internal server-to-server, single-use and expire after a minute.
        // Old clients retain free-only consent and get the original response shape.
        const freeModel=routeFor(state,feature).freeModel;
        if (!ticket) return includeModel?{ok:true,freeModel}:{ok:true};
        const tickets = Object.fromEntries(Object.entries(state.arcadeFallbackTickets ?? {}).filter(([,v])=>v && Number.isFinite(v.at) && v.at > at - 60_000));
        const allowed = order[0]==='openrouter' && order.includes('1min');
        if (allowed) tickets[ticket] = {feature,at};
        state.arcadeFallbackTickets = tickets;
        return {ok:true, fallbackTicket:allowed ? ticket : null,...(includeModel?{freeModel}:{})};
      });
    },
    async claimArcadeFallback(feature, ticket, includeModel = false) {
      if (!['arcade-memory','arcade-settings','arcade-recommendations','arcade-game-bot'].includes(feature)) fail('feature_not_allowed',403);
      if (typeof ticket !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ticket)) fail('invalid_fallback_ticket',403);
      return change((state, at) => {
        const order = routeFor(state, feature).order.filter(p=>p!=="openai");
        if (order[0]!=='openrouter' || !order.includes('1min')) fail('arcade_fallback_disabled',503);
        const tickets = Object.fromEntries(Object.entries(state.arcadeFallbackTickets ?? {}).filter(([,v])=>v && Number.isFinite(v.at) && v.at > at - 60_000));
        if (tickets[ticket]?.feature !== feature) fail('invalid_fallback_ticket',403);
        const paid = (state.arcadePaidClaims ?? []).filter(ts => Number.isFinite(ts) && ts > at - DAY);
        if (paid.length >= 30) fail('arcade_fallback_limit',429);
        delete tickets[ticket];
        state.arcadeFallbackTickets = tickets;
        state.arcadePaidClaims = [...paid,at];
        const selected=routeFor(state,feature);
        return includeModel?{ok:true,model:selected.oneMinModel,...(selected.oneMinEffort!=="default"?{effort:selected.oneMinEffort}:{})}:{ok:true};
      });
    },
    async save(request) {
      // Check availability on the server at the time of a model selection, not
      // solely when a browser opened a dropdown. The CAS below prevents races.
      let selection=null, effortSelection=null, configuration=null;
      const mutationKeys=["modelChange","effortChange","configuration","restoreConfiguration","providerToggle","grant","route","rollback"].filter(k=>request[k]!==undefined);
      if(mutationKeys.length!==1)fail("invalid_route",400);
      if(request.modelChange!==undefined){
        const m=request.modelChange;
        if(!plain(m)||!PROVIDERS.includes(m.provider)||typeof m.feature!=="string"||
          request.providerToggle!==undefined||request.grant!==undefined||request.feature!==undefined||request.route!==undefined||request.rollback!==undefined)fail("invalid_model_change",400);
        const targets=modelTargets(m.provider,m.feature,m.model);
        const current=(await read()).state;
        if(request.revision!==current.revision)fail("stale_policy",409);
        await requireAvailable(m.provider,m.model,targets);
        selection={...m,targets};
      }else if(request.effortChange!==undefined){
        const m=request.effortChange;
        if(!plain(m)||!own(EFFORT_FIELDS,m.provider)||!modelFeatures(m.provider).includes(m.feature))fail("invalid_effort",400);
        const current=(await read()).state;
        if(request.revision!==current.revision)fail("stale_policy",409);
        const route=routeFor(current,m.feature);
        if(!reasoningChoices(m.provider,route[MODEL_FIELDS[m.provider]]).includes(m.effort))fail("invalid_effort",400);
        effortSelection=m;
      }else if(request.configuration!==undefined||request.restoreConfiguration!==undefined){
        const current=(await read()).state;
        if(request.revision!==current.revision)fail("stale_policy",409);
        const candidate=request.restoreConfiguration===true?current.previousConfiguration:request.configuration;
        if(!plain(candidate)||candidate.version!==1||!plain(candidate.routes)||!plain(candidate.providers)||
          Object.keys(candidate.routes).length!==Object.keys(FEATURES).length||Object.keys(candidate.providers).length!==PROVIDERS.length||
          !PROVIDERS.every(p=>typeof candidate.providers[p]==="boolean"))fail("invalid_configuration",400);
        const routes={},needs=Object.fromEntries(PROVIDERS.map(p=>[p,new Map()]));
        for(const feature of Object.keys(FEATURES)){
          const before=routeFor(current,feature),raw=candidate.routes[feature];
          if(!plain(raw)||!configFields.every(k=>typeof raw[k]==="string")||Object.keys(raw).some(k=>!configFields.includes(k)))fail("invalid_configuration",400);
          const next=routeInput(feature,raw);
          if(next.openAIEffort!==raw.openAIEffort||next.oneMinEffort!==raw.oneMinEffort)fail("invalid_effort",400);
          for(const p of PROVIDERS){
            const field=MODEL_FIELDS[p];if(next[field]===before[field])continue;
            if(!eligibleModel(p,next[field],feature))fail("incompatible_model",400);
            const set=needs[p].get(next[field])??[];set.push(feature);needs[p].set(next[field],set);
          }
          routes[feature]=next;
        }
        await Promise.all(PROVIDERS.map(async p=>{
          const changed=[...needs[p]].filter(([id])=>!(p==="openrouter"&&id==="auto"));
          if(!changed.length)return;
          const live=await fetchCatalog(p);if(!live.ok)fail("catalog_unavailable",503);
          if(changed.some(([id,fs])=>!live.models.some(m=>m.id===id&&fs.every(f=>m.features.includes(f)))))fail("model_unavailable",400);
        }));
        configuration={routes,providers:candidate.providers};
      }else if(request.route && own(FEATURES,request.feature)){
        // Older clients can still submit strategy/model together. Validate
        // a changed OpenAI model; an order-only update never needs a catalog.
        const current=(await read()).state;
        if(request.revision!==current.revision)fail("stale_policy",409);
        const previous=routeFor(current,request.feature);
        if(!FEATURES[request.feature].choices.includes(request.route.strategy))fail("invalid_route",400);
        if(request.route.model!==undefined&&request.route.model!==previous.model){
          const targets=modelTargets("openai",request.feature,request.route.model);
          await requireAvailable("openai",request.route.model,targets);
        }
        if(Object.keys(request.route).some(k=>!["strategy","model","oneMinModel"].includes(k))||(request.route.oneMinModel!==undefined&&request.route.oneMinModel!==previous.oneMinModel))fail("use_model_change",400);
      }
      return change((state, at) => {
        if (request.revision !== state.revision) fail("stale_policy", 409);
        const backup=exportConfig(state);
        if(configuration){
          for(const [feature,next] of Object.entries(configuration.routes)){const previous=routeFor(state,feature);if(JSON.stringify(configOnly(previous))!==JSON.stringify(next)){state.routes[feature]=next;remember(state,feature,previous,at);}}
          state.disabledProviders=PROVIDERS.filter(p=>!configuration.providers[p]);
        }else if(effortSelection){
          const {provider,feature,effort}=effortSelection,previous=routeFor(state,feature);
          state.routes[feature]=routeInput(feature,{...previous,[EFFORT_FIELDS[provider]]:effort});remember(state,feature,previous,at);
        }else if(selection){
          for(const feature of selection.targets){
            const previous=routeFor(state,feature);
            const field=MODEL_FIELDS[selection.provider];
            if(previous[field]===selection.model)continue;
            state.routes[feature]=routeInput(feature,{...previous,[field]:selection.model});
            remember(state,feature,previous,at);
          }
        }else if (request.providerToggle !== undefined) {
          const p = request.providerToggle;
          if (!plain(p) || !PROVIDERS.includes(p.provider) || typeof p.enabled !== "boolean" || request.grant !== undefined || request.feature !== undefined || request.route !== undefined || request.rollback !== undefined) fail("invalid_provider_toggle",400);
          const disabled = new Set(state.disabledProviders ?? []);
          if(p.enabled) disabled.delete(p.provider); else disabled.add(p.provider);
          state.disabledProviders = PROVIDERS.filter(x=>disabled.has(x));
        } else if (request.grant !== undefined) fail("grant_obsolete",400);
        else {
          const feature = request.feature;
          if (!own(FEATURES, feature)) fail("unknown_feature", 400);
          const previous = routeFor(state, feature);
          const next = request.rollback === true
            ? state.history.find(row => row.feature === feature)?.previous
            : {...previous,...request.route,oneMinModel:previous.oneMinModel};
          state.routes[feature] = routeInput(feature, next);
          remember(state,feature,previous,at);
        }
        state.previousConfiguration=backup;
        state.revision++;
        return info(state, at);
      });
    },
    async report(feature, attempts) {
      if (!Array.isArray(attempts) || attempts.length > 4) fail("invalid_attempts", 400);
      const other = attempts.filter(a => a?.provider !== "openai");
      if (other.length) await change((state, at) => other.forEach(a => record(state, feature, a, at)));
    },
    async openAI(feature, input, arcadeRevision) {
      if (env.VERCEL_ENV !== "production" || !env.OPENAI_API_KEY) fail("provider_not_configured");
      const id = randomUUID();
      const job = await change((state, at) => {
        const route = routeFor(state, feature);
        if (!route.order.includes("openai")) fail("openai_disabled");
        const budget = descriptor(state, at, openAIConfigured);
        const body = buildPaidRequest({...input,effort:route.openAIEffort==="default"?input?.effort:route.openAIEffort}, route.model);
        // Text-only token count is bounded conservatively by the UTF-8 byte size plus framing.
        const micros = 2 * price(route.model, Buffer.byteLength(JSON.stringify(body)) + 2048, body.max_output_tokens);
        if (micros > budget.remainingMicros) fail("app_budget_exhausted", 429);
        if (Object.keys(state.pending).length >= PENDING_LIMIT) fail("routing_busy", 429);
        if(feature.startsWith("arcade-")){
          if(!Number.isSafeInteger(arcadeRevision)||arcadeRevision!==state.revision)fail("arcade_consent_or_policy_changed",403);
          const paid=(state.arcadePaidClaims??[]).filter(ts=>Number.isFinite(ts)&&ts>at-DAY);
          if(paid.length>=30||paid.filter(ts=>ts>at-60000).length>=4)fail("arcade_fallback_limit",429);
          state.arcadePaidClaims=[...paid,at];
        }
        state.pending[id] = { micros, at, month: state.budgetMonth,feature };
        return { body, model: route.model, micros, month:state.budgetMonth };
      });
      let estimated = job.micros;
      let recordedUsage=null;
      let result = "provider_unavailable";
      try {
        const response = await fetcher("https://api.openai.com/v1/responses", {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
          headers: { Authorization: "Bearer " + env.OPENAI_API_KEY, "Content-Type": "application/json" },
          body: JSON.stringify(job.body),
        });
        const data = await response.json();
        const usage = usageFrom(data);recordedUsage=usage;
        if (usage) estimated = price(job.model, usage.prompt_tokens, usage.completion_tokens);
        if (!response.ok || data?.error) {
          result = providerError(data?.error?.code, response.status);
          // A definite 4xx rejection with no usage never started a completion.
          if (!usage && response.status >= 400 && response.status < 500 && response.status !== 408) estimated = 0;
          fail(result, result === "refused" ? 422 : 503);
        }
        const parts = Array.isArray(data.output)
          ? data.output.filter(row => row?.type === "message" && Array.isArray(row.content)).flatMap(row => row.content)
          : [];
        if (parts.some(p => p?.type === "refusal") || data?.incomplete_details?.reason === "content_filter") {
          result = "refused";
          fail(result, 422);
        }
        const answer = parts.filter(p => p?.type === "output_text" && typeof p.text === "string").map(p => p.text).join("");
        const truncated = data.status === "incomplete" && data?.incomplete_details?.reason === "max_output_tokens";
        if ((!truncated && data.status !== "completed") || !answer.trim()) {
          result = "invalid_provider_output";
          fail(result, 502);
        }
        result = truncated ? "truncated" : "success";
        return { text: answer, model: job.model, usage, truncated };
      } catch (error) {
        if (error instanceof RoutingError) throw error;
        fail(result);
      } finally {
        try {
          await change((state, at) => {
            if (state.pending[id]) {
              if (state.pending[id].month === state.budgetMonth) state.spentMicros += estimated;
              delete state.pending[id];
            }
            record(state, feature, { provider: "openai", model: job.model, outcome: result,usage:recordedUsage,estimatedMicros:job.month===state.budgetMonth?estimated:0 }, at);
          });
        } catch {
          // A failed settlement leaves the full reservation committed.
        }
      }
    },
  };
}

