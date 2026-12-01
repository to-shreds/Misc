# Pongbot Drill Studio handoff

## Current implementation
Static HTML/CSS/JavaScript in this folder; GitHub Pages enabled on to-shreds/Misc. Intended URL https://to-shreds.github.io/Misc/pongbot/ (public delivery not yet verified). Canonical source is index.html, core.js, app.js, bridge.py, ai/api/generate.mjs, ai/package.json, core.test.cjs, README.md. Project readiness/history: to-shreds/ProjectStatus projects/pongbot/STATUS.md and HANDOFF.md (including static APK analysis and successful live Termux reads/create).

## Features and constraints
- Manual shot sequence editor, schematic drop-point visualization (not physical trajectory), templates, repetitions, ordering, undo, portable JSON import/export; no account required. Browser session draft storage, no external libraries.
- Live account workflow uses vendor API and raw Authorization token; password not stored, optional tab-local sessionStorage only. Direct browser CORS unverified. Loopback-only bridge.py provides the same website locally and relays allowlisted vendor requests over validated TLS; no cloud relay, credential persistence or logging. Bridge not live-tested yet.
- New save only, tested Padel/padelDefault A28 position 103 only; unique name precheck, actual device-position check, explicit confirmation, one create call, readback comparison, no retry on uncertainty. Never edits/deletes/operates hardware. AI and live creation limited to verified context; other sports offline drafts. Root custom library only; other modes not yet verified.
- AI backend uses server-owned drill-specific prompt and strict Responses API JSON schema; validates 7 raw fields server/client, no vendor credentials sent to AI; generated output populates draft, never automatically saves. Endpoint refuses unconfigured or unauthenticated requests; configured by server environment variables OPENAI_API_KEY and STUDIO_ACCESS_TOKEN (>=32 chars), optional OPENAI_MODEL and STUDIO_ORIGIN. No API key embedded in Pages. Backend source ready but Vercel access blocked by 403/team consent and no user API key provisioned; actual paid response unverified. Do not embed GitHub Actions secrets in frontend assets.
- UI bounds are reverse-engineered raw numeric ranges; not a physical safety/trajectory guarantee. Spin direction, position labels, group interval and other modes not verified. Retrieve official parameter/default responses and map meanings before expanding support. Explicit review checkbox required before live save.

## Verification
Committed schema module and test file were executed in code mode: all four core test cases passed (JSON roundtrip/import, ID removal/create payload/count/readback, invalid bounds, AI mapping). An additional mocked DOM run against committed index.html/app.js/core.js passed initialization, offline add/undo, JSON import, AI draft application without vendor write, login, default non-persistence of token, review gate, one save/readback, duplicate rejection, logout. Backend syntax and two output validation assertions passed. Not a real-browser/physical-machine or live hosted AI test. Source read back from GitHub. Current implementation includes README setup.

## Next steps
1. Open Pages URL in user's browser, verify responsive UI and offline JSON roundtrip.
2. Connect to Pongbot, read existing source and clone and compare settings; if CORS blocked, follow README loopback instructions. Collect read-only parameter/default response and map raw codes. Test one explicitly reviewed save only when needed.
3. Deploy separate AI backend with root pongbot/ai (Vercel consent required if using connected integration). User adds own sensitive key and access token via provider settings, then endpoint/access token via editor AI settings; test generation and review. No API key in chat or repo.
4. Expand position/sport support, presets, native-valid trajectories only after evidence. Do not replace successful proven Termux workflow or expose account identifiers.
