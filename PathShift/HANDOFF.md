# PathShift handoff

## December 3, 2026: 0.6.2 partial-save release candidate

User reported 0.6.0 Save Changes appeared to do nothing and clarified that individual errors must not disable the entire batch. Latest source is on `pathshift-v0.6.2-skip-errors` at `700c3cbe9e5a7bd3e5666fd393f152254cfaba86` ([PR #10](https://github.com/to-shreds/Misc/pull/10)). Includes 0.6.1 save feedback and retries; PR #9 is superseded. 0.6.2 has versionCode 13. The signed APK and source archive are uploaded, listed, and byte-verified in the File Library.

- Preview keeps valid selected rows available, labels blocked rows with reasons, and reports ready/problem/not-selected counts. Save freezes the approved valid subset; blocked/deselected rows cannot be silently reintroduced. At save, revalidate individual source identity and destinations; skip new conflicts or changed sources instead of rejecting the entire snapshot. Collision groups and dependent moves are excluded together where necessary. During execution, independent dependency components can succeed while a failed component is safely restored and skipped. Any uncertain recovery or journal failure stops the operation rather than risking data loss. Undo remains conservative and reverses successful moves only.
- Preserve full-path regex, two default toggles, preview before any mutation, explicit Save now, no overwrite, no file-content reads, same-volume restrictions, persistent operation history and recovery. Journal reads old format and stores skip reasons for preview and runtime failures. Never disable valid saves because other rows have errors.
- 252 JVM assertions passed, including 40 partial-save assertions; tested a 1,000-row plan with one conflict and 999 eligible rows, linked rollback with independent continuation, late conflicts, changed files, skip persistence, undo, and interrupted-save recovery. [Public CI 47225037174](https://github.com/to-shreds/Misc/actions/runs/47225037174) passed build/JVM checks; latest Android emulator job still running at last check. Earlier 0.6.1 Android CI 47223390719 passed. [Private release 47225274146](https://github.com/to-shreds/ProjectStatus/actions/runs/47225274146) passed, APK v3 signing certificate unchanged (63093b28d3c664e20eff48788dc3ad4e923064fe530073d66fb108d6450e30e0). Public/private APK payloads are byte-identical.
- [PathShift-0.6.2.apk](https://chatgpt.com/library?file_id=libfile_fde3_f-e1c63e2c403881918e25a9aeb28d5938_99f1f14d4cf0819198ac44cebfa740fa&account_id=personal), 111093 bytes, SHA-256 `65cd6474d2555307fce61b55b53a58d803f7714b33a7b2d1626ad9070e17ae28`; [source ZIP](https://chatgpt.com/library?file_id=libfile_fde3_f-fc5f2f05057c8191ae660e191688d676_99f1f14d4cf0819198ac44cebfa740fa&account_id=personal), 104543 bytes, SHA-256 `92c777ff0e6104b1e70f197ca9fbc5d5cf2c9723877f141fa90b0305f916bc0c`. Exact bytes verified by materializing Library copies. Private repository artifact archive workflow 47225602426 initiated; completion not yet verified. Never publish signer material.
- Next: check latest emulator run and private archive completion; if emulator passes merge PR #10 (which includes #9 changes), close superseded #9 if open, update README/HANDOFF and ProjectStatus. Test in-place upgrade and a disposable batch on the user's physical phone. If any failure, inspect actual logs rather than assuming success. Do not uninstall or clear app data: that deletes undo history.

## Previously merged release
## Latest release: 0.6.0 (December 3, 2026)

Source authority: `to-shreds/Misc/PathShift`; reviewed source `7ec550e70e301c50013c4f2ffc0b8d1a19965416`, merged to main via PR #8 at `e5e8a66432430b9b3270eaacf00eb712b6f4e408`. Application ID com.pathshift.app, versionName 0.6.0, versionCode 11. The release preserves the existing signing certificate.

### Current workflow and fixed decisions
- The primary editor has precisely two options: Case sensitive (off by default) and Create new folders if needed (on by default). Find matches the entire absolute file path (Java Matcher.matches); Replace with expands that exact match to the entire new path. The literal leading directory prefix determines the recursive scan root; no separately selected working directory or relative-path mode. Insert folder path is an optional shortcut. Paths starting with storage/ are accepted with the missing leading slash supplied. Alternatives must be grouped after a common literal storage prefix.
- `AbsolutePathCore` is the primary full-match engine. The earlier `SimpleRenameCore` partial-match API remains for existing tests/legacy use. Preserve the detailed editable original/destination preview, selection, per-row conflicts, duplicate numbering, and separate Save now confirmation. Preview and undo preview do not mutate shared storage.
- `OperationHistory` records confirmed simple-editor operations in private app storage with no programmed history expiration: expressions, toggles, full original/destination paths, per-file selection and metadata, created directories, durable per-move write-ahead intent/completion records, rollback/recovery notes, and undo transactions. History supports inspection, reusing expressions, newest-first undo through a selected earlier operation, full-sequence virtual path preflight, individual transaction revalidation, and JSON export. Undo only cleans empty directories created by the original operation, and checks folder identity where available. No overwrite, no cross-volume copying, and no file-content reads.
- Interrupted journaled operations block further simple-editor saves; History offers an explicit read-only recovery preview and confirmed restoration. Preflight/identity checks refuse ambiguous, missing, or externally changed files. Logs begin with 0.6.0's simple editor; previous versions and More/legacy tools are not retroactively logged or undoable. History is app-private; uninstalling or clearing app data deletes it. JSON is an audit export, not an import or file backup.
- A multi-batch undo is a series of separately journaled reversals, not one atomic transaction. If external changes occur after preview, earlier successful reversals remain recorded and later ones stop. Device power loss, filesystem identity behavior, and external modifications can require manual recovery. A rare interruption after final COMMIT but before deletion of an empty staging directory can block preview at that root until the empty staging folder is cleaned; the underlying completed moves remain logged. Do not delete a nonempty staging directory. Real-device acceptance is still recommended.

### Verification and release artifacts
- 212 passing JVM assertions (49 baseline, 89 presets/templates, 31 prior full-path tests, 43 new full-match/history tests). New tests verify automatic prefix inference, exact full-match replacement (including shorter regex alternatives), case sensitivity, folder creation off/on, no writes during previews, selected/skipped history, multiple linked reversals, conflicts including older batches, external modification refusal, failed-operation restoration and durable restart recovery. Independently ran source archive tests locally; three supplemental write-ahead tests covered interruption before and after a physical move, and a truncated final completion record.
- [Public CI run 47159504473](https://github.com/to-shreds/Misc/actions/runs/47159504473) passed build and Android 15 emulator smoke test. Emulator verified both toggle defaults, no-match case sensitivity, disabled folder creation, read-only full-path preview, explicit Save, history persistence after force-stop/relaunch, undo preview, restoration, and empty-created-folder cleanup, as well as older Find/Rename/Presets flows.
- [Private release run 47159796539](https://github.com/to-shreds/ProjectStatus/actions/runs/47159796539) passed JVM tests, production build and APK v3 verification. Certificate SHA-256 `63093b28d3c664e20eff48788dc3ad4e923064fe530073d66fb108d6450e30e0` matches 0.5.0. All four non-signature APK entries match public CI APK byte for byte.
- Verified File Library APK [PathShift-0.6.0.apk](https://chatgpt.com/library?file_id=libfile_fde3_f-ef81e5ed8cdc8191883a15e26482de05_99f1f14d4cf0819198ac44cebfa740fa&account_id=personal), 102901 bytes, SHA-256 `ac2832a16f3af3c4dbdc4b52edfe5451590569afea315294799740faba80159e`.
- Verified File Library source [PathShift-v0.6.0-source.zip](https://chatgpt.com/library?file_id=libfile_fde3_f-217cb0d924a48191a8a4f8c30e827f3a_99f1f14d4cf0819198ac44cebfa740fa&account_id=personal), 93412 bytes, SHA-256 `b0b7e1bf2ee7f8170e307616e701d54808b7b3b533886dde217a4fb44202cf78`. Both Library files were materialized again and their bytes matched the original signed build artifacts. The source archive is the exact code used for the release; its embedded handoff predates this documentation-only update.
- Private signing material remains restricted; latest signer backup is private release artifact 15752332587, with earlier verified Library backup retained. Never publish keys or passwords.

### Next action
Install 0.6.0 over the previous version. Test a small disposable nested folder with a full absolute path regex, preview, save, and undo before using large photo collections. Real-phone storage permissions, SD cards, extreme batch sizes and actual device power interruption remain untested. Keep future changes narrow, rerun JVM/emulator checks, retain the same signer, upload verified release artifacts to Library, then update this handoff and ProjectStatus.

## Previous release notes
## Latest release: 0.5.0 (December 1, 2026)

The user's priority is simplicity. **The default app launch is now Simple Rename**, a single screen implemented by `SimpleRenameActivity.java`. It has only a search-folder picker, **Find · regex**, **Replace with**, and an **Ignore case** switch (ON by default), plus Preview and File access. No filename/full-relative-path switch, destination-template mode, subfolder toggle, or presets on the main screen. `SimpleRenameCore.java` always applies the Java regex to each eligible file's **complete absolute path**, including every folder segment. Java `$0`, `$1`, `$2`, etc. replacement references work normally; partial matches replace only matching text. Full path replacements may move files to a new folder on the same volume. This operates on **files** and may leave old empty folders.

The new Preview shows full original and destination paths, selection checkboxes, individual destination edits, collision errors, optional duplicate numbering, and Save only when all selected paths pass validation. Files are never opened for content, copied, or modified before **Save changes** and the separate **Save now** confirmation. Existing `PresetCommit` handles stale-snapshot checks, same-volume staging, moves, and best-effort rollback. Multi-file saves are not truly atomic against power failures.

To avoid losing completed functionality, the prior `MainActivity` is preserved under a small **More** menu (Find, Presets, Advanced Rename, and optional typed-instruction AI setup). It is no longer the launcher Activity. The AI feature is optional and not invoked by local Rename. Existing MainActivity source remains unchanged. The Android manifest retains Internet permission for the optional AI tool, though the new Simple Rename workflow is entirely local.

Authoritative source: `to-shreds/Misc/PathShift`, release commit `dc340302f6a342fe58506bf3870c568e5aa0e264` (app code first committed at `2881dfddc7b708405d09cc3453e804fafb380af1`, with a later emulator text-entry test correction). Application `com.pathshift.app`, versionName `0.5.0`, versionCode `10`.

### Verified tests and delivery

- **169 JVM assertions passed**: 49 original Rename, 89 legacy Presets/templates, 31 new full-absolute-path regex tests. New tests cover case sensitivity, capture groups, extension changes, nested path moves, collision refusal, invalid output paths, same-volume restriction, and stale-preview rejection.
- Public GitHub Actions run `46814736085` **PASSED** both build and Android 15 emulator. It exercised existing Find/Presets/Rename behavior and the new Simple Rename screen, verified case-insensitive ON by default and toggling OFF, checked Preview made no changes, then moved a file by matching and replacing a folder segment of its full absolute path only after Save. Screenshot evidence includes `15-simple-fullpath-preview.png` and `16-simple-saved.png`.
- Private signing run `46815458926` **PASSED**, with APK v3 signature, certificate SHA-256 `63093b28d3c664e20eff48788dc3ad4e923064fe530073d66fb108d6450e30e0` matching v0.4.0 and earlier, allowing an in-place Android upgrade. Non-signature entries of the production-signed APK were byte-identical to the emulator-tested CI APK.
- Signed APK SHA-256 `e1cd05dd41e06ce1635e463511fe59b61e822d92e5ab9725178749adfedd326e`, 86,517 bytes. Source ZIP SHA-256 `4117fa7e635abfa71d6d2cb0b721fbf3b20fb2ad16cfd66355df7a1917dd4966`, 75,402 bytes.
- Verified in user's ChatGPT File Library: `/PathShift/PathShift-0.5.0.apk`, `/PathShift/PathShift-v0.5.0-source.zip`, and private signer backup `/PathShift/private-signing/PathShift-0.5.0-signing-PRIVATE.zip`. APK and source also archived at `to-shreds/ProjectStatus/projects/pathshift/artifacts/`. Never place signer/password in public GitHub.

### Outstanding and next action

The new home screen was emulator-tested but has not yet been verified on the user's physical phone. Android vendor storage permissions, removable SD cards, very large batches and crash/power-loss recovery require cautious testing with disposable files. Any future release must preserve the existing signing certificate and avoid replacing other completed functionality. Read this HANDOFF and `to-shreds/ProjectStatus/projects/pathshift/STATUS.md` first; investigate actual device behavior, apply narrow fixes, rerun JVM and emulator suites, upload signed artifacts to Library, and update ProjectStatus STATUS.md last.

## Prior releases and retained functionality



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
