# PathShift handoff

## Purpose and controlling sources
PathShift is a native, offline Android file-name finder, regex renamer, and guided batch organizer. The substantive source of truth is `to-shreds/Misc/PathShift`. Project readiness and artifact references live at `to-shreds/ProjectStatus/projects/pathshift/STATUS.md`.


## Release 0.4.0 on December 1, 2026

The optional AI setup fills a Java regex rename rule or a capture-group folder sorting preset. The gateway receives the typed instruction only. File contents, names, selected paths, and scan results stay on the device. The regular Preview, Save changes, and Save now controls govern each operation.

The source merged at `a4aef5cb17677c1368d31075cea1f748fa2b77f3`. [CI run 46597005617](https://github.com/to-shreds/Misc/actions/runs/46597005617) passed 138 JVM assertions and the Android 15 emulator tests for read-only Find, staged rename, and nested-destination sorting. The production-signed [PathShift-0.4.0.apk](https://chatgpt.com/library?file_id=libfile_fde3_f-a7fea12248e8819187226a90f806b142_99f1f14d4cf0819198ac44cebfa740fa&account_id=personal) uses version code 9 and the 0.3.1 signing certificate. Its SHA-256 is `f6e39f6acdb5de95e94d2831df73704b77c12aaaa9524bcb1c708b5840787a02`. Every non-signature entry matches the APK exercised by the Android 15 emulator. Both download copies were read back and verified.

The device regression suite exercises the local workflows. Individual live AI setup uses the shared gateway’s separate authentication and provider configuration. See [Shared AI handoff](https://github.com/to-shreds/Misc/blob/main/SharedAI/HANDOFF.md).

## Release 0.3.1: destination folder nested in source (November 28, 2026)
User-reported defect in v0.3.0: with source `/storage/emulated/0/IDMP/Pictures/Temp` and destination `/storage/emulated/0/IDMP/Pictures/Temp/FB`, **Sort by regex group** failed Preview with a blanket prohibition on destination-inside-source. This was overly restrictive.

Fixed in the current source commit `ed20799320a16c3b74f89511907029fb67b5f03c` and published on `main`:
- Allow the category destination parent to be a child of the source root, such as `Temp/FB`. Identical source and destination roots remain invalid.
- In `PresetCore.preview`, ignore every file whose normalized path starts with the chosen destination subtree **before applying the regex**. `Path.startsWith` uses path segments and correctly distinguishes `FB` from `FB2`; source files outside the destination remain eligible.
- Accept category target paths under the selected source as long as the destination is a separate excluded subtree. Keep existing destination-path collision detection, stale-snapshot rejection, same-volume checks, and staged, best-effort rollback.
- Explain in the UI that destinations inside source are supported; only files outside the destination are eligible. Clearly distinguish filename-only regex from relative-path mode, neither of which requires an absolute `/storage/emulated/0` prefix.
- In the preview, distinguish unmatched/out-of-scope files from files already inside the destination (ignored).
- VersionName `0.3.1`, versionCode `8` (same Android app/package and same release-signing certificate as v0.3.0).

## Verification
- Pure JVM regression suite: **138 assertions passed** (49 baseline Rename + 89 Presets), including nested source/destination `Temp/FB`, preserving already-sorted files, adding files to existing `Mag`, creating new `sun` only after Save, repeat preview without reprocessing, pre-existing filename collisions, same-root rejection, and not wrongly excluding sibling `FB2`.
- GitHub public Actions run `46119426399` **passed** both the APK build and Android 15 emulator smoke test. The emulator tested Find, Rename, existing external preset, and the new nested-destination scenario. It verified preview did not move files; after explicit Save, files moved into `FB/Mag` and `FB/sun`, while an already sorted file under `FB/Mag` remained untouched.
- Private signed release GitHub Actions run `46119493519` **passed**. Signed `com.pathshift.app`, versionName `0.3.1`, versionCode `8`, Android APK v3 verified. Signing certificate SHA-256 `63093b28d3c664e20eff48788dc3ad4e923064fe530073d66fb108d6450e30e0`, matching v0.3.0. 
- Verified final APK SHA-256 `cb18978f06ea4f9b8847b9cf71d36d2e98a93eeb3600f1709efaa22e9d6cfd72`, 70,133 bytes. Source ZIP SHA-256 `465a9cb2bb2a023105618713f083e71b694b6cdded984e763ddf323dfc722b7c`, 58,745 bytes.
- APK and source ZIP uploaded to and verified in ChatGPT File Library: `/PathShift/PathShift-0.3.1.apk` and `/PathShift/PathShift-v0.3.1-source.zip`; both archived in private `ProjectStatus/projects/pathshift/artifacts/`. Private signing backup: Library `/PathShift/private-signing/PathShift-0.3.1-signing-PRIVATE.zip`.

## Non-negotiable constraints
- No file-content reads, thumbnails, content copies, analytics, or third-party runtime dependencies. Local file workflows stay offline. The explicit AI action submits the typed instruction to the gateway. Scan names and metadata only.
- Find is read-only. Advanced Rename and all presets modify nothing until Preview, **Save changes**, and the separate **Save now** confirmation.
- No overwriting an existing destination, cross-volume content moves, unsafe paths, or silent merging. Existing collision groupings and Number duplicates remain.
- Saving uses same-volume temporary staging and best-effort restoration but is not truly atomic against power failure or device force-stop. Android All files access requires user consent; protected or provider-backed directories may remain inaccessible.
- Preserve existing v0.1.2+ private signing identity to install upgrades in place. Never store the keystore/password in a public GitHub repository.
- Preserve existing standalone Find, Rename, other presets, filename/path templates and working folder picker behavior.

## Next action
Physical-device acceptance remains: try v0.3.1 on a disposable nested folder tree that reproduces `Temp/FB`; confirm destination content is excluded, original filename preserved, no collision overwrite, matching files moved only after Save, and any new category folders created only after Save. Source code and tests establish the emulator behavior, but not all vendor-specific storage behavior or interruption recovery.

For future changes, read this handoff and ProjectStatus STATUS.md first; make the smallest source changes, rerun JVM and emulator tests, build/sign with retained private certificate, upload final deliverables to the File Library, and update this handoff before updating ProjectStatus STATUS.md as the final step.
