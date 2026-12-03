# PathShift v0.6.0

## Default screen: full-path regex

Enter Find and Replace with as complete absolute paths. The regex must match the entire original file path, and the replacement produces the entire new path. The app automatically searches the literal leading directory and its subfolders. Insert folder path is optional. Case sensitive defaults off; Create new folders if needed defaults on. No filename/relative-path mode or separate source/destination setting.

Example: Find `/storage/emulated/0/Download/photos/([^/]*__([^/]+)__[^/]*\\.jpg)` and replace with `/storage/emulated/0/Download/photos/$2/$1` to keep each matching filename and move it into a folder named by its second capture group. Use `(?:[^/]+/)*` before the filename capture if the matching files can be in nested folders. Use actual directory spelling (e.g. Download vs Downloads). A leading slash is added to paths starting with storage/. A literal directory prefix is required; group alternatives after the common path.

Preview retains editable old/new full paths, selection, duplicate numbering, collision and invalid-path warnings, and the separate Save now confirmation. There are no changes to shared storage before confirmation. Same-volume file moves only; existing destinations are protected.

## Operation History

History records every confirmed operation in the simple editor, including the expressions, selection, original and destination paths, metadata, newly created directories, failed or skipped changes, recovery, and undo records. Tap an entry to inspect it, reuse its expressions, or preview undo through that entry. Undo proceeds newest first and preflights the entire sequence before executing; each reversal is checked again. Empty folders created by the original batch are removed where safe. Interrupted batches have a recovery preview and confirmation. Export history as JSON.

History persists in app-private storage across ordinary app restarts/upgrades, with no programmed retention cap. It cannot recreate files deleted or externally altered, and it is not a file backup. Clearing app data/uninstalling removes the local history. Older app versions and legacy tools under More are not recorded by this new journal. JSON is an export, not an import. Power loss or changes by other apps may require manual recovery; do not remove nonempty staging directories.

## Retained legacy tools

Native, offline Android 11+ file finder and batch renamer. The app only scans file/folder names and metadata, never file contents. It has no analytics or third-party runtime dependencies. Only the optional legacy AI feature uses network access; local operations do not transmit file information. Android's user-granted All files access is required for selected locations.

## Screens

**Find:** Search file/folder names or complete relative paths, with literal or Java regex matches. Filter results on-screen, copy their full paths, or switch the selected working folder. Find has no Save control.

**Rename:** Enter a Java regex and replacement, choose filename or full relative path, and choose whether the replacement changes *only the matched text* or sets the *complete resulting destination*. Replacement helpers insert `${filename}` (entire original filename, including extension), `${basename}` (original filename without the final extension), `${ext}` (extension without the dot), `${folder}` (original parent path relative to the selected working folder) and `${path}` (original path relative to the selected working folder). Standard Java replacement references `$0` (entire regex match), `$1`, `$2`, etc. still work. When matching filenames, the new path is relative to each file's current parent. When matching full relative paths, the new destination is relative to the selected working folder. For example, searching `mag` in Filename mode, choosing **Set complete resulting destination**, and specifying `Mag/${filename}` will move `Images/photo_mag_005.jpg` to `Images/Mag/photo_mag_005.jpg` even though `mag` is only a partial match. Leaving the default **Replace matched text** mode preserves traditional Java regex substitution semantics.

**Presets:** Nine guided actions, all preview-first:
1. **Move into a new folder**: choose the destination *parent folder* using the in-app folder browser, enter a new folder name, optionally filter filenames (literal or regex), include subfolders and preserve their relative layout.
2. **Sort by regex group**: Choose a source folder (including its nested subfolders), a separate destination parent folder, and a Java regex containing a capture group, such as `__([A-Za-z]+)__`. The first capture group `$1` becomes the category folder name directly under the destination parent, and the original filename is preserved. For example, `Folder A/2025/deep/photo__mag__001.jpg` goes to `Folder B/Mag/photo__mag__001.jpg` when `Mag` already exists. The app can create missing category folders on Save, reuses existing category folders regardless of case by default, and leaves unmatched files alone. The destination parent can be a subfolder INSIDE the source root (for example source `Temp`, destination `Temp/FB`); the entire destination subtree is excluded from sorting so already organized files are not moved again. The source and destination cannot be exactly the same folder. By default the regex checks only the filename; full-relative-path mode starts *inside* the selected source, not at `/storage/emulated/0`. For a filename such as `image__mag__123.jpg`, use `__([^_]+)__` without typing an absolute folder path. By default, the original nested folder structure is flattened; this can be switched off. Invalid group values and duplicates are blocked in Preview.
3. **Sort by file extension**: choose the destination parent and new container folder; files are grouped into JPG, PNG, PDF and similar subfolders. No extension is grouped under `No extension`.
4. **Add prefix** to filenames.
5. **Add suffix** before the extension.
6. **Number filenames** using a configurable starting number and padding width.
7. **Find and replace plain text** in filenames, no regex required.
8. **Lowercase filenames**.
9. **Convert spaces to underscores**.

Presets operate on files, not complete directory trees; the advanced Rename mode still supports folder renaming. Move/Sort presets can target a location *outside the scanned working folder* as long as Android permits both locations and they are on the **same storage volume**. Content copying, cross-volume moves, and bypassing Android's restricted system directories are deliberately unsupported. The original **Move into a new folder** preset still requires its new folder to be absent, while **Sort by regex group** deliberately reuses existing category folders. Neither mode overwrites an existing file. With recursive processing, choose whether to preserve original subfolders. If flattening would produce duplicate names, the preview blocks Save and offers **Number duplicates**.

## Safety and review

Nothing on disk changes during choosing a preset, searching, editing proposed names, changing selection, or previewing. Every change is staged and listed before **Save changes** and the separate **Save now** confirmation. Preset previews show original and absolute target paths. Both advanced Rename and Preset previews group duplicate destinations, disallow overwriting existing files, and offer numbering for conflicting filenames. Invalid destinations, paths outside the allowed working scope (except explicitly chosen preset output folders), and stale metadata block Save. A same-volume temporary staging directory is created *only after Save*; failures trigger best-effort rollback. A multi-file operation is not a true atomic transaction across a power failure or device restart. Test with disposable files before moving important data, and avoid force-closing while a batch is saving. Empty source folders can remain after moving their files.

## Build & validation

Run `bash tests/run-tests.sh` for JVM rename and preset regression checks. With Android SDK API 35 and build tools 35.0.0 and JDK 17 installed, run `bash build.sh`. The public GitHub workflow builds and tests with an ephemeral key that is **not uploaded**; private release signing is managed in `to-shreds/ProjectStatus`, using the existing v0.1.4 keystore to preserve upgrade compatibility. Do not put private signing keys or passwords in a public repository.

GitHub Actions builds a separate APK and runs the emulator UI smoke test, which checks Find, Preview/Save of a regex change, a move-to-new-folder preset selecting an external destination, and recursive capture-group sorting into existing and new destination categories. Actual test results, not test existence, determine whether an APK is ready. Real-phone testing is recommended for manufacturer-specific file permissions and SD cards.
