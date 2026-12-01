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

The protected generator is in ai/api/generate.mjs. It uses OpenAI's Responses API, a server-owned domain-specific instruction set, strict structured output, explicit numeric validation and a fixed padel context. The response contains name, summary, warnings and a sequence of seven raw shot parameters. The browser converts that into a drill and validates it again; the user reviews/edits it before exporting or saving.

The frontend must not contain an OpenAI API key. GitHub Actions secrets are available to workflows, not to static GitHub Pages JavaScript. Set the API key on the backend, e.g. Vercel environment variables. No secrets belong in commits, published HTML, or the deployed frontend.

### Deploy the generator on Vercel

Import to-shreds/Misc as a new Vercel project. Set Root Directory to pongbot/ai, Framework Preset to Other, Node.js 22, and leave the build command unset (no dependencies or build needed). Add these environment variables in the Vercel dashboard, scoped to production:

- OPENAI_API_KEY: your project API key. Mark sensitive; never send it in chat.
- STUDIO_ACCESS_TOKEN: a long random secret (at least 32 characters; generate with python -c "import secrets; print(secrets.token_urlsafe(32))"). This is different from your OpenAI key and prevents an open paid endpoint.
- OPENAI_MODEL: optional; defaults to gpt-5-mini, or choose a Responses/Structured Outputs compatible model available to your API project.
- STUDIO_ORIGIN: optional; defaults to https://to-shreds.github.io. The exact loopback origin http://127.0.0.1:8765 is also supported.

Deploy the backend. The endpoint is https://YOUR-VERCEL-DOMAIN/api/generate (use the actual assigned domain). It refuses requests until both secrets are configured and rejects missing or wrong access tokens. Configure your OpenAI project budget and monitor usage; a shared access token allows whoever has it to generate paid requests. No distributed rate limit is implemented in this version, so do not publish or share that token.

In the editor select AI settings, enter that endpoint and the separate STUDIO_ACCESS_TOKEN. Optional Remember keeps only that access token and URL in sessionStorage for this tab. Enter a drill description and click Generate draft. The generator sees only description and sport/ball/position context, not your Pongbot credentials or device serial. Review the generated draft; it never sends anything to Pongbot by itself.

## Verification and remaining limitations

The original Termux login, export and create-new-padel-drill workflow was confirmed by the user. The committed browser code was exercised with a mocked DOM and vendor/AI responses, including offline design, import, draft-only generation, login, token persistence default, review, one create, exact readback, duplicate guard and disconnect. Core serialization and bounds tests were run with synthetic records matching the live response format. The backend output validator was tested locally in code mode. Actual GitHub Pages delivery, browser CORS, loopback bridge and paid AI response have not yet been verified end-to-end. No live credentials or API key are in this repository. Physical shot validity must be checked in the official app.

Run the standalone schema tests with node pongbot/core.test.cjs from the repository root.
