# Pongbot Drill Studio

A mobile-friendly, independent HTML/JavaScript editor for the AURA A28. No Pongbot account is needed to design, import or export a drill. The app uses the vendor API only when the user connects and explicitly requests a read or save. It never operates the machine.

## Open the editor

GitHub Pages is enabled for this repository. The expected page is:

https://to-shreds.github.io/Misc/pongbot/

The source is pongbot/index.html, core.js and app.js. If the page is not available, check the repository Settings > Pages and deployment status. No build or external JavaScript libraries are needed.

## Design and JSON

Choose sport, ball type and machine position, name the drill, then add or copy shots. Use the sliders or exact numeric controls, move shots up/down, or shuffle the sequence. Each dot on the preview represents a raw drop-point value, not a calculated trajectory. The shot count and total repeat count are separate. Feed time is an estimate derived from the per-ball intervals. Undo is available.

Export JSON makes a portable pongbot-drill-studio/1 file without account identifiers or authentication. Import JSON accepts that format, a vendor drill detail record, a raw groupJsonStr/pointParam object, or a multi-drill export like the earlier Termux export. A raw vendor file does not always contain the full sport and ball-type context; select the correct context before loading and review it afterwards. Import never automatically saves to an account. Other sports can be designed and exported, but live creation and AI generation are limited to the tested Padel/padelDefault position 103 in this release. For other sports, enter a verified position code or connect and use the device position.

The numeric controls use recovered UI bounds rather than physical units. Spin codes and drop-point direction are deliberately not assigned unverified meanings. Templates are editable draft starting points, not certified trajectories. Check all settings in the official app and keep the ball machine off during API saves.

## Connect and save

1. Select Connect Pongbot. Enter your own email and password. The page sends them directly to the vendor API over HTTPS (or via your own loopback relay below). The password is discarded; the vendor token lives in memory. Optional Remember stores the token and selected device in sessionStorage for the tab. GitHub Pages projects under the same origin share origin-scoped storage; do not enable Remember on an untrusted origin. Use Disconnect to clear the local token. Disconnect does not revoke the vendor token.
2. Choose Use device position, then Refresh library. Load an existing top-level custom drill into the editor if desired.
3. Import your JSON or design a new drill. Use a unique name. Review the settings and check the review box. Select Save new drill to Pongbot, then confirm. The app verifies the device position and checks for a matching name before sending one creation request.
4. The app reads the newly created drill back and checks the shot settings, ignoring server-assigned IDs. If a request fails or a response is uncertain, it retains a pending-save warning and does not retry automatically. Check the official app before clearing that warning. Existing drills are never edited or deleted.

Only the root custom-drill library is currently browsable. Factory and nested-folder discovery, editing/deleting remote drills, and other positions/sports are not verified. The vendor's account-level sharing settings may affect new entries; the editor does not call any sharing endpoints.

## If the browser cannot reach Pongbot

The Android Termux API test proved the vendor accepts these requests, not that it allows cross-origin browser calls. The hosted editor attempts a direct request first. If CORS blocks it, run the optional Python loopback bridge on the same phone/computer as the browser. It forwards only the known endpoints, uses standard certificate verification, rejects redirects, binds to 127.0.0.1, requires same-origin browser requests and never saves or logs credentials. It serves the same editor locally. It is not a public proxy.

In Termux (Python and curl required):

```sh
mkdir -p ~/pongbot-studio
cd ~/pongbot-studio
for f in index.html core.js app.js bridge.py README.md; do
  curl -fLsS "https://raw.githubusercontent.com/to-shreds/Misc/main/pongbot/$f" -o "$f" || exit 1
done
python bridge.py
```

Open http://127.0.0.1:8765 in your phone's browser. Sign in there. The hosted and local pages have separate browser origins/storage; transfer a draft using JSON if needed. Ctrl+C stops the bridge. Never bind it to a LAN address or deploy the relay publicly.

## AI: describe a drill and populate the editor

The protected generator in ai/api/generate.mjs uses a compact server-owned Pongbot instruction set, strict structured output and explicit numeric validation. It validates the browser's sport/ball/position context and sends the description plus fixed instructions to the selected AI provider. The model returns seven-number shot arrays; the backend expands them into the existing named shot objects, creates a deterministic shot/ball count summary and appends the mandatory physical-review warning. It does not receive Pongbot account information. The browser converts the returned draft into editable shots; nothing is saved to Pongbot automatically.

Provider selection is fixed in the server code:

- First choice: OpenRouter `openrouter/free`, requiring structured-output support, max_tokens 2048, 22-second timeout. Skipped if its key is not configured. No paid OpenRouter model is requested; a reported positive cost stops generation.
- Next: 1min.AI Chat Completions, gpt-6.2-sol, reasoning_effort low, max_completion_tokens 2048.
- Fallback: direct OpenAI Responses, gpt-6-luna, reasoning effort medium, max_output_tokens 3072.
- At most one request to each configured provider per generation. Fallback is automatic on quota exhaustion, rate limits, provider authentication/model availability/network/server failures or incomplete/invalid structured output. Explicit safety refusals and other rejected requests do not trigger fallback. A failed or timed-out primary request may still incur credits; there is no repeated retry.
- The token caps include reasoning and are not the actual tokens necessarily consumed. Compact repeated-shot sequences use repeatNum rather than duplicate entries. The editor identifies which provider returned the draft. If the primary truncates, the existing one-attempt fallback applies; both calls may incur charges.

### One-time configuration

The generator is deployed to the Vercel project pongbot-drill-generator. The fixed endpoint is https://pongbot-drill-generator.vercel.app/api/generate, already built into app.js. Do not put API keys in the frontend or GitHub. The separate Stremio Vercel project's sensitive OpenRouter key is not automatically inherited here.

Open https://vercel.com/jonathanjablon-1717/pongbot-drill-generator/settings/environment-variables and add the following sensitive Production variables:

- OPENROUTER_API_KEY: your OpenRouter API key (optional to retain legacy behavior; required to enable free-first routing).
- ONEMIN_API_KEY: your 1min.AI API key.
- OPENAI_API_KEY: your direct OpenAI API key.
- STUDIO_ACCESS_TOKEN: a separate random secret at least 32 characters long (for example, generate with python -c "import secrets; print(secrets.token_urlsafe(32))").

No model or reasoning settings are needed. STUDIO_ORIGIN is optional and defaults to the GitHub Pages origin; the local loopback origin is also permitted. The three existing variables remain required; OpenRouter is skipped until OPENROUTER_API_KEY is set. Redeploy after setting them because environment changes do not apply retroactively to a deployed function. A GET request to the generator endpoint is a no-cost configuration check, not an AI request; configured:true indicates the three existing variables are present; openrouterConfigured:true additionally confirms the OpenRouter key is present. Neither field validates the provider keys.

In Drill Studio select AI settings and enter only the same STUDIO_ACCESS_TOKEN (not either API key). Optional Remember retains it in the tab's sessionStorage. Enter a drill description and select Generate draft. No backend URL, provider, model or reasoning entry is required.

The paid endpoint requires the access token, rejects unexpected origins, and limits description length and model output size. There is no distributed rate limiter; keep the token private and monitor provider credit usage. The 1min.AI adapter may reserve credits based on maximum output and bills actual reported tokens, including reasoning. Its compatible endpoint reports tokens, not billed credits or account balance. The AI usage section tracks provider attempts and reported input/output tokens in browser localStorage, including a charged/failed primary attempt when usage is returned and a successful fallback, even if you discard the draft. Missing usage is marked unknown. Optionally enter verified 1min.AI credit rates per 1,000 input/output tokens to estimate charges for reported usage; included usage, rounding and changed rates can make the estimate differ from billing. No rate is prefilled and no extra AI call is made. This tracker is not the actual team balance and does not cover usage from other browsers/apps.

## Verification and remaining limitations

The original Termux login, export and create-new-padel-drill workflow was confirmed by the user. The committed browser code was exercised with a mocked DOM and vendor/AI responses, including offline design, import, draft-only generation, login, token persistence default, review, one create, exact readback, duplicate guard and disconnect. Core serialization and bounds tests were run with synthetic records matching the live response format. Compact-v2 backend was tested in code mode with simulated provider responses (strict array decoding, bounds, fallback, refusal, incomplete responses, usage, auth and health); the browser usage helper was tested with mocked storage/DOM. The new production deployment reports READY, and its health endpoint returns compact-v2/configured:true. These are not live paid-provider or real-browser tests. Actual GitHub Pages delivery, browser CORS, loopback bridge and paid AI response have not yet been verified end-to-end. No live credentials or API key are in this repository. Physical shot validity must be checked in the official app.

Run the standalone schema tests with node pongbot/core.test.cjs from the repository root.
