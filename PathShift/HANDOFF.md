# PathShift handoff

## Goal and authoritative state
PathShift is an offline native Android file finder, regex/path renamer, and guided batch organizer. Substantive source: `to-shreds/Misc/PathShift`. Readiness: `to-shreds/ProjectStatus/projects/pathshift/STATUS.md`. The application never reads, decodes, streams, or copies file contents; it scans filenames and filesystem metadata only.

## Version 0.3.0: sort files into category folders using regex $1
The new first preset is **Sort by regex group**. Choose a source folder and a separate destination parent (both on the same Android storage volume). The source scan is recursive by default. Enter a regex containing a capturing group, for example `__([A-Za-z]+)__`. For every matched file, `$1` is a single category-folder name directly under the chosen destination parent. Its existing filename is preserved and source subfolders are flattened by default. Optionally preserve the nested relative source path inside each category.

Existing destination subfolders are reused, ignoring capitalization by default (`mag` finds existing `Mag`); similarly spelled new categories converge on one folder. A toggle allows creating missing category folders, but never before Save. Unmatched files remain untouched; invalid/empty capture groups or invalid category folder names block preview. Source destinations inside the scanned source are prohibited to prevent reprocessing. Conflicting destination filenames block Save, and the existing Number duplicates / review conflicts controls remain available.

## Architecture and non-negotiables
- `PresetCore.java`: case-aware category discovery, metadata-only regex group matching, filtering, validation, preview planner; `PresetCommit.java`: same-volume, staged, best-effort rollback commit; `RenameCore.java`: existing regex rename and preview semantics; `MainActivity.java`: source/destination pickers, guided preset UI and preview.
- No writes before explicit **Save changes** and separate **Save now** confirmation. No overwrite, content copying, or cross-volume moves. Stale files and destination conflicts are rechecked at Save. Multi-file moves are **not atomic** under crashes/power loss; best-effort restoration does not guarantee rollback.
- Android 11+ All files access must be user granted; protected directories remain inaccessible. No internet permission, analytics, or third-party runtime dependencies.
- The `0.1.0` release had a different signing identity. Version `0.1.2` through `0.3.0` use the same certificate; preserve the signing backup privately and never add private keys to public GitHub.
- Existing Find, Rename, other eight presets, filename/path replacement tokens, and collision safeguards must continue working.

## Release and verification (November 28, 2026)
- The tested application code and release APK were built from `to-shreds/Misc` commit `d6e3b5977b86ec0cf892232e406434bc8dd03dbd`; subsequent main commit `cb2e763c8d596b8a30d73cdf32009f995ab84553` modifies only emulator permission setup, not app behavior.
- Pure JVM regression suite: **120 assertions passed** (49 original, 71 presets/templates, including category case matching, nested flattening, skipped files, unsafe captures, no-group patterns, conflicts, numbering, and existing/missing categories).
- Public Actions run `46114166561` **PASSED** APK build and Android 15 emulator smoke test. The emulator verified Find, Rename preview + confirmed Save, Move into a new folder, and the new recursive capture-group sorting preset: no changes on preview; after Save, original files moved to existing `Mag` and new `sun` category folders under a separate parent, with filenames unchanged.
- Another run `46114192027` failed before reaching the new preset because its simulated All files access permission was not recognized by Android. Test harness `tests/android_smoke.py` was improved to grant UID-scoped appops and wait for storage; source branch CI run `46114412117` should be checked for its final outcome. The successful earlier run validates the same runtime code.
- Private signing Actions run `46114342436` **PASSED**: `com.pathshift.app`, versionName `0.3.0`, versionCode `7`, APK signature v3 verified. Certificate SHA-256 `63093b28d3c664e20eff48788dc3ad4e923064fe530073d66fb108d6450e30e0`, matching v0.2.0.
- Final signed APK: SHA-256 `a5bc4944500e85773599a83cac979ad4c31319374b97d614b214c68d27108675`, 66,037 bytes. Verified user Library: `/PathShift/PathShift-0.3.0.apk`.
- Source ZIP: SHA-256 `8936e8468ebf3c0558fce1c2729c058a1d3db857d2dd630eb6d2dd14f6d65c1a`, user Library `/PathShift/PathShift-v0.3.0-source.zip` (includes editable source, excludes older handoff). APK and source are also archived privately under `to-shreds/ProjectStatus/projects/pathshift/artifacts/`. Signed release identity backup is private in `/PathShift/private-signing/`.

## Next action and risks
Next: install v0.3.0 over v0.2.0 and trial the new preset on a disposable deep folder tree on the physical phone, including existing category folders, unusual regex captures, collisions, and any SD-card/Android-provider restrictions. The new release passed Android emulator testing, but it has not been tested on the user's physical phone. Keep app mutations limited to selected source/destination folders; never assume cross-volume Files.move is safe. Update this handoff first, then ProjectStatus STATUS.md last whenever readiness changes.
