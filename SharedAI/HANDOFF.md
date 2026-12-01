# Shared AI gateway and application integrations

## Gateway

Production deployment `dpl_85f3v6QdZXuM776Y9Eu8BfQXnnbK` serves `Misc/SharedAI` commit `1dbe0bc8a066475d54607271417136c4f8410258`. The gateway tries `openrouter/free` first and falls back once to 1min.AI. OpenRouter’s key endpoint returned HTTP 401 in isolated diagnostics, including after a fresh deployment. The existing Vercel team variable is linked to production, and the project has no same-name override. A build-only check found no recoverable raw key after checking common quoting and encoding formats. Health confirmed the variables are present. Provider credentials stayed server-side. [Health endpoint](https://jon-apps-ai.vercel.app/api/health)

Live 1min.AI requests passed for all six applications. The responses produced GIF settings, a capture-group folder sort, the requested two-step Utility Hub recipe, HTML extraction, exact quotation from synthetic Word XML, and the requested Memory teams, start order, 5×9 board, and turn rule. Seven requests, including the Memory retest, reported 4,989 model tokens in total. Six gateway tests passed. The isolated diagnostic builds stopped before promotion.

## Applications

| Application | Release and verification |
| --- | --- |
| PathShift | Version 0.4.0, package `com.pathshift.app`, merged at `a4aef5cb17677c1368d31075cea1f748fa2b77f3`. Natural-language regex rename and folder sorting fill the editor. Preview and Save remain separate. The 138 JVM checks and Android 15 Find, Preview/Save, and nested sort checks passed. The release APK contains the exact Android-tested payload and uses the 0.3.1 signing certificate. [CI](https://github.com/to-shreds/Misc/actions/runs/46597005617) |
| Utility Hub | Version 1.2.0 AI Preview is signed as the separate package `com.jon.utilityhub.suitepreview`. The approved recipe runs locally after explicit confirmation. The 130 JVM and 104 source checks passed. An Android API 29 emulator ran a two-step conversion, rejected an incompatible stage, and confirmed the input stayed intact. An in-place release requires the 1.0.1 signing identity. The private source archive includes the native test and app handoff. |
| Media Tools | Production commit `4c7a1a560f554350f7ccbd44b448edb867200d66`. AI fills the video and audio controls, and Run authorizes local conversion. Chromium on the production page, with a simulated AI reply, produced trimmed AAC and resized H.264 MP4 using the live pinned FFmpeg engine. The deployed HTML and worker files also matched the tested source. [Production](https://to-shreds.github.io/media-tools/) |
| HTMLTools | Production HTML Toolbox v25, with v24 retained. Chromium on the production page, with simulated AI replies, verified consent, extraction, regex review, local preview, explicit replacement, and download. Production HTML matched the tested source. [Production](https://to-shreds.github.io/Misc/HTMLTools/html_toolbox_v25_ai.html) |
| Comment Master | Production merge `89d6915a165752116b0e179dd36a7454d59f8443`. The separate workspace warns against PHI, confidential material, and privileged information. It extracts chosen Word XML locally, displays the exact payload, and requires fresh consent after edits. Sixty-six Chromium regressions passed. The live site’s More menu, XML extraction, exact payload, consent, and clear controls passed with a simulated AI reply. The deployed workspace matched the tested source. [Production](https://to-shreds.github.io/Comment-extractor/ai.html) |
| Arcade | Production merge `61de1752509ff835d8127f34674c775994a1dfd2`, offline snapshot `2.14.4-ai.3`. Eleven adapters passed hosted browser checks with simulated AI replies. Memory passed the exact family setup, 5×9 board, start order, turn rotation after matches and misses, and old-save behavior. Adult consent, save replacement, and offline and Nearby gates passed. The production files matched the tested checkout. The corrected test fixtures passed 44 online and 110 stress cases. The native Arcade wrapper uses the same hosted game refresh. [Live Arcade](https://to-shreds.github.io/arcade/) · [Pages deployment](https://github.com/to-shreds/arcade/actions/runs/46757548980) |

The password-protected launcher’s Vercel deployment `dpl_FkgEpDdPyXoghmHQjg7bYPrQxnbT` passed anonymous and signed-in checks. The signed-in page links to HTML Toolbox v25, Media Tools, Comment Master, and Arcade. The public index redirects to the gate. The scheduled GitHub Pages check at `to-shreds/all` commit `89da6625266d68cbfcaf88fd3619733d1021617b` verifies the redirect without regenerating a public directory. [Private launcher](https://jon-apps-index.vercel.app/all)

## Release artifacts

| Verified download | SHA-256 |
| --- | --- |
| [PathShift-0.4.0.apk](https://chatgpt.com/library?file_id=libfile_fde3_f-a7fea12248e8819187226a90f806b142_99f1f14d4cf0819198ac44cebfa740fa&account_id=personal) | `f6e39f6acdb5de95e94d2831df73704b77c12aaaa9524bcb1c708b5840787a02` |
| [UtilityHub-1.2.0-AI-Preview.apk](https://chatgpt.com/library?file_id=libfile_fde3_f-7a99b97623a08191a5cc526289ff9137_99f1f14d4cf0819198ac44cebfa740fa&account_id=personal) | `a6feccf63f623cb56bb91178035a8c102d722c68bcdc1c208185fe96dfc1b53f` |
| [UtilityHub-1.2.0-AI-Source.zip](https://chatgpt.com/library?file_id=libfile_fde3_f-230193fef3208191bcb0743429a5daed_99f1f14d4cf0819198ac44cebfa740fa&account_id=personal) | `6b83ea0f943a0ed96c3193999e11152e47023edd71daeafa6657e512d15e2e91` |

Each download was read back and matched the original. PathShift is also archived in ProjectStatus at `projects/shared-ai-integrations/artifacts/PathShift-0.4.0.apk`. Utility Hub’s package and source use its private distribution channel.

## Remaining gates and constraints

1. A valid raw OpenRouter key must be saved in the existing production-linked `OPENROUTER_API_KEY` team variable. Redeploy `jon-apps-ai` and verify the authenticated key endpoint and one free-only synthetic completion. Successful AI requests currently use 1min.AI fallback.
2. An in-place Utility Hub release requires the original 1.0.1 signing identity. Compare the certificate with SHA-256 `74ab8b97521958ec37d567fd671cab42aa01276b338dbde9348c7dd33737299c`, then build the original application ID and verify install-over before release.
3. Live gateway tests used synthetic application payloads from an isolated Vercel build. Browser controls used simulated AI replies, and the Android device checks exercised local operations.

Keep the shared Vercel variables and provider credentials server-side. Preserve explicit preview and write confirmations, the local-only document workspace, the private launcher, adult Arcade authorization, and offline and Nearby protections. Keep prompts, files, and secrets out of logs.
