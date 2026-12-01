# AI Toolbox

Browser-first personal toolbox for 1min.AI, with the existing Android wrapper retained as an optional backup.

## Open
https://to-shreds.github.io/Misc/AIToolbox/web/

1. Select Unlock AI Toolbox.
2. Enter your dedicated AI Toolbox access code, not a third-party account login or the 1min.AI API key.
3. Optionally remember the token on a trusted browser. Otherwise it is retained for the current tab. The older shared access token is no longer accepted.
4. Choose a tool or use Settings to refresh the live chat model list.

The shared Vercel project keeps the existing ONEMIN_API_KEY and dedicated TOOLBOX_ACCESS_TOKEN private. Toolbox uses only 1min.AI. It does not fall back to OpenAI or alter the existing Pongbot generator. The browser sends prompts/files to the authenticated backend, which calls the fixed 1min.AI endpoints. API keys are never embedded in the site.

## Tools
Chat, document/web chat, image generation/editing/upscale/background tools/face swap, voice cloning, speech generation/transcription, text/image-to-video, official model catalog browser, and Advanced API. The compatible chat model list refreshes live; 72-ID fallback, 44 dedicated tool/model combinations, and 36 feature groups for documentation-driven requests are available. Individual model capabilities and documentation may change. History can retrieve an asynchronous record without resubmitting a paid request.

Browser file uploads are limited to 3 MiB per file to account for base64 overhead under Vercel's standard request limit. Supported images may be resized into a separate copy with explicit confirmation. Larger assets already uploaded to 1min.AI can be referenced by their asset keys; the optional Android wrapper also provides its native upload path. Results can be previewed, downloaded through the browser, or opened using the provider's temporary result link. The browser proxy and in-memory file buffer have a 100 MiB output limit; provider links may expire.

Use the browser menu to add the site to the home screen if desired. No installation or separate backend project is required.

## Optional Android backup
The previously built v0.2.0 APK remains available from the [successful build](https://github.com/to-shreds/Misc/actions/runs/46538616669) and ChatGPT File Library. Its native bridge still uses the locally configured 1min.AI key rather than the Vercel access token. Later HTML updates work with both modes. Debug-signed native upgrades may require reinstalling.

## Development
Canonical UI: web/index.html. Backend: ../pongbot/ai/api/toolbox.mjs in the shared Pongbot Vercel project. Read HANDOFF.md before continuing. Browser and proxy tests: tests/web.test.mjs and tests/browser-web.mjs. Never commit credentials or auto-retry paid requests.
