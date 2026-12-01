# Shared AI gateway and application integration handoff

## Current benchmark (2026-12-01)
The separate Vercel project `jon-apps-ai` uses linked team environment variables, not duplicated provider keys. The canonical source is `Misc/SharedAI`. Production deployment `dpl_Bj7vBiCyp19Z1ar9utYNnxobrT4V` is READY, with HTTP 200 from https://jon-apps-ai.vercel.app/api/health and all three credential-presence checks true. Health is a configuration check, not authentication verification.
- A Vercel build-only synthetic media test returned a valid GIF setting from 1min.AI (gpt-4.1-mini, 210 total tokens). Four automated gateway tests passed. The smoke-test deployment itself did not publish because the static output directory was absent; the provider result was obtained before that unrelated packaging failure.
- A separate free-only synthetic request returned HTTP 401 from OpenRouter. No additional paid fallback was invoked in that test.
- A clean production redeployment removed temporary build-only smoke commands and was verified healthy. No existing Pongbot or Stremio deployments were changed.
- Next: correct the shared OPENROUTER_API_KEY value in Vercel; redeploy and reverify free-only routing. Do not ask for or log secrets.

## Rotated-key retest (2026-12-01)
The user rotated the shared OpenRouter key. A fresh production build ran four gateway tests successfully, but the isolated OpenRouter-only synthetic request again returned HTTP 401 (gateway HTTP 502); it did not call 1min.AI. A separate diagnostic verified only nonsecret properties: the injected value is nonempty, does not start with the usual sk-or-v1- prefix, and contains no whitespace. OpenRouter's authenticated /api/v1/key endpoint also returned HTTP 401. No key value was logged or exposed. Diagnostic deployments were followed by clean production deployment dpl_N15UmZQoTVnmwGivmGnMAYaxtFCR, READY; public health returned HTTP 200 with all configuration-presence flags true. Next: verify that the correct raw OpenRouter key is stored in the production-linked shared OPENROUTER_API_KEY variable and that no incorrect override or mapping exists. Then redeploy and retest OpenRouter only.

## Application changes and release gates
- Media Tools: AI setup source committed to main in to-shreds/media-tools; production browser acceptance remains outstanding.
- HTMLTools: Misc/HTMLTools/html_toolbox_v25_ai.html committed; v24 retained. Verify intended launch/index entry and browser behavior.
- PathShift: to-shreds/Misc PR #6, feature/pathshift-ai. Native build, signing, APK distribution and device acceptance outstanding. PR metadata reported nonmergeable; main comparison showed only a separate SharedAI health-file commit since branch base, so recheck mergeability before any merge.
- Utility Hub: updated source preview in ChatGPT File Library (UtilityHub-1.2-AI-SOURCE-PREVIEW.zip); 130 core tests and 103 structure checks reported passed in initial implementation. Native build/release and full workflow execution not verified.
- Arcade: to-shreds/arcade PR #17, feature/shared-ai-setup, head 03021d2a14f0296c6da383eb96fa25aad9405db8. The new Memory turn-rule and AI configuration require targeted browser testing. CI run 46584980190 failed in a direct Silly Face Lab small-screen test (320x568, Space-key size increase expected 1.75, got 1.5). Other reported workflows passed; subsequent steps in the failing run were skipped. Do not merge solely on partial success. Reproduce and determine whether existing/flaky or regression; rerun and verify. Generic adapter covers recognized settings, not every activity or a universal chatbot.
- Comment Master: to-shreds/Comment-extractor PR #8, feature/ai-workspace. Isolated opt-in XML workspace; no PHI or confidential information; explicit preview and consent; ordinary local processing unchanged. Browser/build acceptance outstanding.

## Do not break
OpenRouter free first, one 1min.AI fallback, no provider key in client code, preserve existing deterministic workflows, no automatic destructive file actions, no automatic edits to source Word documents, parent-controlled Arcade access, no content logging. Release only after targeted and regression tests. A healthy gateway does not mean all applications have been released.
