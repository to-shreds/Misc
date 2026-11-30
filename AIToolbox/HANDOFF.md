# AI Toolbox handoff

## Current state
v0.2.0 installable APK built, signature and checksum verified, and uploaded to ChatGPT File Library as /AIToolbox-0.2.0.apk. Source: AIToolbox/android and AIToolbox/web/index.html on main. Status authority: to-shreds/ProjectStatus/projects/ai-toolbox/STATUS.md.

## Architecture
Java WebView wrapper (min SDK 29) loads fixed GitHub raw HTML URL with cached and bundled fallback. Native encrypted key storage, origin-scoped message bridge, fixed API endpoints, SAF picker, multipart upload, Android Share, MediaStore downloads and open-output action. Production and staging signed-result URL allowlist; native direct binary output handling. Official docs fetch is bounded and restricted to docs.1min.ai. Never expose credentials in HTML, repository, logs or source. No automatic retry of charged POST requests; preserve UUIDs and poll GET results.

Hosted UI supports 72 documented chat model IDs as fallback and live refresh, 44 dedicated tool/model schemas (26 image generation, nine speech generation), 36 provider catalog feature groups, generated request forms from official examples/tables, raw Advanced API, presets, favorites, history, and output previews/downloads. Docs-generated forms may need correction when docs are incomplete or change.

## Verification
Successful workflow: https://github.com/to-shreds/Misc/actions/runs/46538616669 (commit c9f92d5ac4790b9796c8ef45e62cfa5ed24b0306). Artifact 15434962717. APK 2,744,544 bytes; SHA-256 f664b5cbf67f16ec4798edb6dd8da7d097bcb76000eb6cf4af6f1ad988f0b73a. Signature verified in CI; downloaded APK checksum matched, bundled HTML/manifest/DEX confirmed. JavaScript syntax and 12 isolated functional checks passed; all 44 dedicated model schemas instantiated. Chromium smoke test rendered all 15 tool screens and Settings using a mocked native bridge with no JS errors. No Android-device installation or live 1min.AI requests tested, no credits consumed. File Library listing confirmed current APK. Initial APK uses CI debug signing; future native upgrades require persistent signing identity or reinstall. HTML updates do not require APK replacement.

## Next action
Install v0.2.0 on device; enter key, refresh live catalog, run desired low-cost test and validate actual native media downloads/share behavior. If native update required, establish persistent signing before subsequent release. Only add verified missing model-specific capabilities; do not claim exhaustive coverage of every native provider field.

## Official API references
https://docs.1min.ai/docs/api/openai-compatible
https://docs.1min.ai/docs/api/ai-feature-api
https://docs.1min.ai/docs/api/asset-api
https://docs.1min.ai/docs/api/result-api
