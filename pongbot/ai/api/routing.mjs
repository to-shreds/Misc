import { FEATURES, ROUTING_VERSION, RoutingError, tokenMatches } from "../lib/routing.mjs";
import { productionRouting } from "../lib/routing-store.mjs";

const handlers = {
  shared: "ROUTING_SHARED_TOKEN",
  torbox: "ROUTING_TORBOX_TOKEN",
};

export function createRoutingHandler({ env = process.env, getRouting = () => productionRouting(env) } = {}) {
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
        return res.status(400).json({ error: "invalid_action" });
      }
      if (!Object.hasOwn(FEATURES, body.feature) || FEATURES[body.feature].client !== client) {
        return res.status(403).json({ error: "feature_not_allowed" });
      }
      if (body.action === "claim-arcade-free" || body.action === "claim-arcade-fallback") {
        if (client !== "shared" || !["arcade-memory","arcade-settings","arcade-recommendations","arcade-game-bot"].includes(body.feature)) return res.status(403).json({error:"feature_not_allowed"});
        return res.status(200).json(body.action === "claim-arcade-free" ? await routing.claimArcadeFree(body.feature, body.fallback === true, body.includeModel === true) : await routing.claimArcadeFallback(body.feature, body.ticket, body.includeModel === true));
      }
      if (body.action === "policy") return res.status(200).json(await routing.policy(body.feature));
      if (body.action === "openai") return res.status(200).json(await routing.openAI(body.feature, body.input));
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
