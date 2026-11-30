# AI Toolbox
A personal Android toolbox for 1min.AI. The application interface lives in web/index.html. The Android wrapper loads the latest trusted copy from this repository and keeps the API key in native encrypted storage.

## Installation
The verified v0.2.0 APK build is available under [GitHub Actions](https://github.com/to-shreds/Misc/actions/workflows/ai-toolbox-android.yml). Download the [successful v0.2.0 run](https://github.com/to-shreds/Misc/actions/runs/46538616669), extract the AIToolbox-Android artifact and install AIToolbox-0.2.0.apk. The first sideload build is debug-signed; later native upgrades require a consistent signing key or reinstallation. Android 10 or later is required.

In the app, open Settings, select Change API key, paste your own 1min.AI key, and refresh the model catalog. The key is not embedded in this repository or HTML. Outputs save to Download/AI Toolbox. Use History to recover asynchronous results rather than submit a duplicate.

## Scope
Chat, document/web chat, image generation/editing/upscale/background tools/face swap, voice cloning, speech generation/transcription, text/image-to-video, and Advanced API. Compatible chat model catalog is fetched live when possible; native media forms cover 44 tool/model combinations (including 26 image generation and nine speech generation models). A provider browser discovers documented request examples across 36 feature groups and generates editable forms; incomplete documentation may require Advanced API. Advanced API accepts documented native feature JSON. Provider capabilities and costs vary; no guaranteed credit estimates.

## Development
Build using JDK 17, Gradle 8.9 and Android SDK 35:
    gradle -p AIToolbox/android assembleRelease
The wrapper is versioned separately from the hosted interface. No API key required for build.
See HANDOFF.md for verified state, limitations and next steps.
