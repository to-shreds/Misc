import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

export const ROUTING_VERSION = "routing-v1";
export const MAX_BUDGET_CENTS = 10_000;
const DAY = 86_400_000;
const PENDING_LIMIT = 25;
const MODEL_RATES = {
  "gpt-6-luna": { input: 0.10, output: 0.50 },
  "gpt-6.2-sol": { input: 2.00, output: 10.00 },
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
  paused: [],
};
const shared = ["free-first", "free-openai", "free-only", "openai-first", "credits-first", "1min-only", "paused"];
const privateText = ["openai-first", "credits-first", "1min-only", "paused"];
export const FEATURES = {
  media: { title: "Media Tools", client: "shared", choices: shared },
  html: { title: "HTML Toolbox", client: "shared", choices: shared },
  rename: { title: "PathShift", client: "shared", choices: shared },
  utility: { title: "Utility Hub", client: "shared", choices: shared },
  "arcade-memory": { title: "Arcade Memory setup", client: "shared", choices: shared },
  "arcade-settings": { title: "Arcade game setup", client: "shared", choices: shared },
  "arcade-recommendations": { title: "Arcade Retro recommendations", client: "shared", choices: shared },
  "arcade-game-bot": { title: "Arcade Chat bonus game packs", client: "shared", choices: ["free-first","free-only","paused"] },
  "comment-master": { title: "Comment Master, public or synthetic inputs", client: "shared", choices: shared },
  torbox: { title: "TorBox, authenticated AI discovery", client: "torbox", choices: ["free-first", "free-openai", "free-only", "paused"] },
  pongbot: { title: "Pongbot drill generator", client: "local", choices: [...privateText, "free-first", "free-only"] },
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
export function tokenMatches(header, token) {
  return typeof token === "string" && token.length >= 32 && typeof header === "string" &&
    header.length <= 300 && timingSafeEqual(hash(header), hash("Bearer " + token));
}

function initial() {
  return { format: 1, revision: 0, routes: {}, history: [], grant: null,
    spentMicros: 0, pending: {}, metrics: {} };
}

function defaultRoute(feature) {
  return { strategy: FEATURES[feature].client === "local" ? "openai-first" : "free-first", model: MODELS[0] };
}

function routeFor(state, feature) {
  if (!own(FEATURES, feature)) fail("unknown_feature", 400);
  const route = state.routes[feature] ?? defaultRoute(feature);
  const enabled = providerEnabled(state);
  return { ...route, order: ORDER[route.strategy].filter(p=>enabled[p]), revision: state.revision };
}

export function safeRoute(feature) {
  const route = routeFor(initial(), feature);
  return { ...route, order: route.order.filter(provider => provider !== "openai") };
}

function routeInput(feature, value) {
  if (!own(FEATURES, feature) || !FEATURES[feature].choices.includes(value?.strategy) || !own(MODEL_RATES, value?.model)) {
    fail("invalid_route", 400);
  }
  return { strategy: value.strategy, model: value.model };
}

function grantInput(value, now) {
  const until = typeof value?.until === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.until) ? Date.parse(value.until + "T00:00:00Z") : NaN;
  if (!Number.isFinite(until) || new Date(until).toISOString().slice(0, 10) !== value.until ||
      until <= now || until > now + 35 * DAY || !Number.isSafeInteger(value.capCents) ||
      value.capCents < 1 || value.capCents > MAX_BUDGET_CENTS || value.confirmed !== true) {
    fail("invalid_grant", 400);
  }
  return { until, capCents: value.capCents, paused: false };
}

function descriptor(state, now, credential) {
  const { grant } = state;
  const reserved = Object.values(state.pending).reduce((sum, row) => sum + row.micros, 0);
  return {
    active: !!grant && !!credential && grant.credential === credential && !grant.paused && grant.until > now,
    until: grant ? new Date(grant.until).toISOString().slice(0, 10) : null,
    limitCents: grant?.capCents ?? MAX_BUDGET_CENTS,
    spentMicros: state.spentMicros,
    reservedMicros: reserved,
    remainingMicros: grant ? Math.max(0, grant.capCents * 10_000 - state.spentMicros - reserved) : 0,
  };
}

function applyGrant(state, value, now, credential) {
  if (value?.pause === true) {
    if (state.grant) state.grant.paused = true;
    return;
  }
  if (!credential) fail("provider_not_configured");
  const next = { ...grantInput(value, now), credential };
  // A change during the existing period never clears usage or pending reservations.
  if (state.grant && state.grant.until <= now) {
    if (Object.keys(state.pending).length) fail("requests_still_settling", 409);
    state.spentMicros = 0;
  }
  state.grant = next;
}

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
}

function sweep(state, now) {
  for (const [id, pending] of Object.entries(state.pending)) {
    if (now - pending.at > 150_000) {
      state.spentMicros += pending.micros;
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
    reasoning: { effort: model === "gpt-6-luna" && effort === "none" ? "none" : effort === "medium" ? "medium" : "low" },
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
  const credential = env.OPENAI_API_KEY ? hash(env.OPENAI_API_KEY).toString("hex") : null;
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

  const info = (state, at) => ({
    version: ROUTING_VERSION,
    revision: state.revision,
    models: MODELS,
    providerEnabled: providerEnabled(state),
    providerConfigured: { openrouter: !!env.OPENROUTER_API_KEY, "1min": !!env.ONEMIN_API_KEY, openai: !!env.OPENAI_API_KEY },
    features: Object.fromEntries(Object.keys(FEATURES).map(f => [f, { ...FEATURES[f], ...routeFor(state, f) }])),
    history: state.history,
    budget: descriptor(state, at, credential),
    metrics: state.metrics,
    openAIConfigured: !!env.OPENAI_API_KEY,
    oneMinConfigured: !!env.ONEMIN_API_KEY,
  });

  return {
    async status() { return info((await read()).state, now()); },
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
    async claimArcadeFree(feature, fallbackRequested = false) {
      if (!['arcade-memory','arcade-settings','arcade-recommendations','arcade-game-bot'].includes(feature)) fail('feature_not_allowed',403);
      const ticket = fallbackRequested === true ? randomUUID() : null;
      return change((state, at) => {
        const order = routeFor(state, feature).order;
        if (!order.includes('openrouter')) fail('arcade_free_disabled',503);
        const claims = (state.arcadeFreeClaims ?? []).filter(ts => Number.isFinite(ts) && ts > at - DAY);
        if (claims.length >= 30 || claims.filter(ts => ts > at - 60_000).length >= 4) fail('arcade_free_limit',429);
        state.arcadeFreeClaims = [...claims, at];
        // Tickets are internal server-to-server, single-use and expire after a minute.
        // Old clients retain free-only consent and get the original response shape.
        if (!ticket) return {ok:true};
        const tickets = Object.fromEntries(Object.entries(state.arcadeFallbackTickets ?? {}).filter(([,v])=>v && Number.isFinite(v.at) && v.at > at - 60_000));
        const allowed = order.includes('1min');
        if (allowed) tickets[ticket] = {feature,at};
        state.arcadeFallbackTickets = tickets;
        return {ok:true, fallbackTicket:allowed ? ticket : null};
      });
    },
    async claimArcadeFallback(feature, ticket) {
      if (!['arcade-memory','arcade-settings','arcade-recommendations','arcade-game-bot'].includes(feature)) fail('feature_not_allowed',403);
      if (typeof ticket !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ticket)) fail('invalid_fallback_ticket',403);
      return change((state, at) => {
        const order = routeFor(state, feature).order;
        if (!order.includes('openrouter') || !order.includes('1min')) fail('arcade_fallback_disabled',503);
        const tickets = Object.fromEntries(Object.entries(state.arcadeFallbackTickets ?? {}).filter(([,v])=>v && Number.isFinite(v.at) && v.at > at - 60_000));
        if (tickets[ticket]?.feature !== feature) fail('invalid_fallback_ticket',403);
        const paid = (state.arcadePaidClaims ?? []).filter(ts => Number.isFinite(ts) && ts > at - DAY);
        if (paid.length >= 30) fail('arcade_fallback_limit',429);
        delete tickets[ticket];
        state.arcadeFallbackTickets = tickets;
        state.arcadePaidClaims = [...paid,at];
        return {ok:true};
      });
    },
    async save(request) {
      return change((state, at) => {
        if (request.revision !== state.revision) fail("stale_policy", 409);
        if (request.providerToggle !== undefined) {
          const p = request.providerToggle;
          if (!plain(p) || !PROVIDERS.includes(p.provider) || typeof p.enabled !== "boolean" || request.grant !== undefined || request.feature !== undefined || request.route !== undefined || request.rollback !== undefined) fail("invalid_provider_toggle",400);
          const disabled = new Set(state.disabledProviders ?? []);
          if(p.enabled) disabled.delete(p.provider); else disabled.add(p.provider);
          state.disabledProviders = PROVIDERS.filter(x=>disabled.has(x));
        } else if (request.grant !== undefined) applyGrant(state, request.grant, at, credential);
        else {
          const feature = request.feature;
          if (!own(FEATURES, feature)) fail("unknown_feature", 400);
          const previous = routeFor(state, feature);
          const next = request.rollback === true
            ? state.history.find(row => row.feature === feature)?.previous
            : request.route;
          state.routes[feature] = routeInput(feature, next);
          state.history.unshift({ feature, previous: routeInput(feature, previous), revision: state.revision,
            at: new Date(at).toISOString() });
          state.history = state.history.slice(0, 24);
        }
        state.revision++;
        return info(state, at);
      });
    },
    async report(feature, attempts) {
      if (!Array.isArray(attempts) || attempts.length > 4) fail("invalid_attempts", 400);
      const other = attempts.filter(a => a?.provider !== "openai");
      if (other.length) await change((state, at) => other.forEach(a => record(state, feature, a, at)));
    },
    async openAI(feature, input) {
      if (env.VERCEL_ENV !== "production" || !env.OPENAI_API_KEY) fail("provider_not_configured");
      const id = randomUUID();
      const job = await change((state, at) => {
        const route = routeFor(state, feature);
        if (!route.order.includes("openai")) fail("openai_disabled");
        const budget = descriptor(state, at, credential);
        if (!budget.active) fail("grant_confirmation_required");
        const body = buildPaidRequest(input, route.model);
        // Text-only token count is bounded conservatively by the UTF-8 byte size plus framing.
        const micros = 2 * price(route.model, Buffer.byteLength(JSON.stringify(body)) + 2048, body.max_output_tokens);
        if (micros > budget.remainingMicros) fail("app_budget_exhausted", 429);
        if (Object.keys(state.pending).length >= PENDING_LIMIT) fail("routing_busy", 429);
        state.pending[id] = { micros, at };
        return { body, model: route.model, micros };
      });
      let estimated = job.micros;
      let result = "provider_unavailable";
      try {
        const response = await fetcher("https://api.openai.com/v1/responses", {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
          headers: { Authorization: "Bearer " + env.OPENAI_API_KEY, "Content-Type": "application/json" },
          body: JSON.stringify(job.body),
        });
        const data = await response.json();
        const usage = usageFrom(data);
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
              state.spentMicros += estimated;
              delete state.pending[id];
            }
            record(state, feature, { provider: "openai", model: job.model, outcome: result }, at);
          });
        } catch {
          // A failed settlement leaves the full reservation committed.
        }
      }
    },
  };
}
