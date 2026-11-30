# AI Toolbox handoff

## Current state
Initial Android wrapper and hosted single-file UI implemented on main. **IN PROGRESS**, not yet confirmed installable. Source: AIToolbox/android and AIToolbox/web/index.html. Status authority: to-shreds/ProjectStatus/projects/ai-toolbox/STATUS.md.

## Architecture
Android Java WebView wrapper (min SDK 29) loads a fixed GitHub raw HTML URL, caches it, and includes a bundled offline UI fallback. Native encrypted API-key storage, origin-scoped WebMessageListener, fixed 1min.AI endpoints, SAF file picker and multipart uploads, Android Share receiver, MediaStore downloads, result URL allowlisting. Never publish or expose credentials to HTML, GitHub, build logs or source. Do not auto-retry charged POST requests. Preserve job UUIDs, explain unknown outcomes, poll GET results.

Hosted HTML supplies tools, model settings, live compatible model catalog with 72-ID fallback, chat, native multimodal chat, selected image/audio/video workflows, raw Advanced API, presets, favorites, history, output previews and downloads. Model-specific options may vary by provider; verify against official docs and actual API before claiming exhaustive support. Native media model catalog is not exhaustive in dedicated forms.

## Verification
Fetched committed HTML; JavaScript syntax passed. Six isolated JS checks passed: 72 unique fallback IDs, reasoning payload, non-reasoning sampling payload, GPT-6.2 effort excludes none, includes xhigh, and fallback selection. No live requests or credit expenditures. No Android compilation, emulator, or device verification available yet. Workflow .github/workflows/ai-toolbox-android.yml committed at 13045bff625597b8e1dda429e979c0fe82dd21ab; configured to build and verify release APK and upload Actions artifact. Initial CI uses debug signing; persistent signing is needed before distributing update-compatible builds.

## Next action
Check GitHub Actions run for actual build result; fix errors, retrieve APK and verify installation and basic UI, set key on device, test a low-cost chat and each supported media response shape with explicit user authorization for paid generation. Expand per-feature native model catalog, parameter metadata and reasoning capability table from provider docs. Test binary and multi-file result responses, share intents, downloads, cold-start/cache, and job recovery. Publish verified APK and upload to File Library. Update project status last.

## Official API references
https://docs.1min.ai/docs/api/openai-compatible
https://docs.1min.ai/docs/api/ai-feature-api
https://docs.1min.ai/docs/api/asset-api
https://docs.1min.ai/docs/api/result-api
