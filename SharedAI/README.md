# Shared personal AI gateway

Scope: PathShift, Utility Hub, Media Tools, HTMLTools, Arcade setup, and Comment Master. Server-side OpenRouter free first; one 1min.AI fallback. Separate from existing Pongbot and Stremio deployments. Provider credentials never go into a browser, APK, or repository.

Production project: jon-apps-ai. Set sensitive production environment variables OPENROUTER_API_KEY, ONEMIN_API_KEY and AI_ACCESS_TOKEN (at least 24 random characters) directly in Vercel, then redeploy. The browser/native client supplies only the personal access token. No provider calls occur without it. A 12-per-minute per-instance guard is best-effort, not a global quota; use provider-side spending limits. No source material or prompts are logged by this application; provider handling is outside this guarantee.

Only supported task contracts and bounded JSON outputs are accepted. Local apps must independently validate and preview settings, and never execute model-generated code. Comment Master requires consent for selected OOXML and must reject confidential or PHI submissions through a clear warning and user confirmation; XML is not de-identification. Arcade is parent-initiated game configuration only, not open-ended chat.

Run npm test here. Deploy api/assist.mjs, package.json, vercel.json, index.html. Do not claim live provider success until credentials are configured and a harmless request has passed.
