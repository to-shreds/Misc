# Retro Gaming Center game library

Upload a game file to its console folder. The “Index Retro Gaming Center library” GitHub workflow rebuilds `library.json` automatically. Open Arcade → Retro Gaming Center and choose Refresh. No Arcade code edit is needed when adding a game.

Only upload files you have permission to share. This folder starts without bundled games or BIOS files. Files committed to this public repository are public.

| Folder | Console | Typical files |
| --- | --- | --- |
| N64 | Nintendo 64 | `.z64`, `.n64`, `.v64` |
| NES | Nintendo | `.nes` |
| SNES | Super Nintendo | `.sfc`, `.smc` |
| GameBoy | Game Boy | `.gb` |
| GameBoyColor | Game Boy Color | `.gbc` |
| GameBoyAdvance | Game Boy Advance | `.gba` |
| Genesis | Sega Genesis | `.md`, `.gen`, `.smd`, `.bin` |
| PlayStation | PlayStation | `.chd`, `.pbp`, `.iso`, `.img`, or a ZIP containing the CUE and all tracks |
| NintendoDS | Nintendo DS | `.nds` |
| PSP | PlayStation Portable | `.iso`, `.cso`, `.pbp` |
| Atari | Atari 2600 | `.a26`, `.bin` |
| Arcade | FinalBurn Neo / CPS | Compatible ROM-set ZIP |
| MAME | MAME 2003 | Compatible ROM-set ZIP |
| DOS | MS-DOS | Game-directory `.zip`, `.dosz`, `.iso` |

ZIP and 7z cartridges are supported by the selected emulator where appropriate. A different ZIP of the same game has a different file identity. Raw cartridge files make exact version matching simplest. PSP and DOS use experimental threaded cores that require a cross-origin isolated page; the normal GitHub Pages Arcade cannot run those cores. Nintendo DS and Game Boy link or wireless multiplayer are separate emulation features and are not provided by streamed controller ports.

## Optional game details

To override the title, core, or number of controller ports, put a small JSON file beside the game. Its name is the complete game filename plus `.json`, for example `Family_Game.z64.json`:

```json
{
  "title": "Family Game",
  "players": 4,
  "region": "USA",
  "revision": "1.0",
  "core": "mupen64plus_next",
  "cover": "_art/family-game.png",
  "cheats": "_cheats/family-game.json"
}
```

Cover, cheat, and BIOS paths are relative to this metadata file and must remain inside `ROMs`. HTTPS asset URLs are also accepted. Use `bios` and optional `biosSha256` for a required BIOS. Artwork, cheat lists, and BIOS files can go in folders beginning with `_`, which the ROM scanner skips. Console folders may contain ordinary subfolders.

If `players` is omitted, the index uses the console’s controller capacity, up to four ports. Individual games may support fewer players. Single-player handheld systems remain one-player; additional guests can watch.

The N64 core choices are `mupen64plus_next` and `parallel_n64`. Core names and supported formats are defined in Arcade’s `retro/systems.mjs`, pinned to EmulatorJS 4.2.3.

## Large game files

The Arcade does not impose an arbitrary ROM download size limit. Available memory, browser storage, and the emulator core still constrain what a device can play.

For games that exceed GitHub’s ordinary file limits, host the actual file at an HTTPS URL with browser CORS permission and add its record to `external-games.json`. This keeps the game in the same automatically generated library. Supply the exact SHA-256 checksum and byte length of the original file. The browser verifies both before launching.

```json
{
  "version": 1,
  "games": [
    {
      "system": "psx",
      "fileName": "Family_Game.chd",
      "title": "Family Game",
      "url": "https://example.com/Family_Game.chd",
      "sha256": "REPLACE_WITH_THE_ACTUAL_64_CHARACTER_SHA256_CHECKSUM",
      "size": 314572800,
      "players": 2
    }
  ]
}
```

This is a template, not a playable game record. A Git LFS pointer is not the ROM and is rejected. Standalone CUE and M3U files cannot supply their companion files to the browser; use a single-file disc image or a ZIP containing the complete disc set supported by the core.

## Exact-version cheat lists

A cheat file is tied to the exact game file checksum, so a region or revision with similar naming cannot silently receive another game’s codes. Cheats begin disabled. The game’s optional `cheats` metadata points at a JSON file:

```json
{
  "version": 1,
  "system": "n64",
  "sha256": "REPLACE_WITH_THE_ACTUAL_64_CHARACTER_SHA256_CHECKSUM",
  "core": "mupen64plus_next",
  "cheats": [
    {
      "id": "example-code",
      "name": "Your cheat name",
      "format": "GameShark",
      "code": "REPLACE WITH A VERIFIED CODE FOR THIS EXACT GAME"
    }
  ]
}
```

The `core` field is optional; include it when codes depend on a particular core. Code support depends on the selected emulator. The library does not translate arbitrary hardware codes. Custom codes can also be entered directly in Arcade.

## Saved progress and downloads

ROM identities use the console and the SHA-256 checksum of the exact file bytes. Renaming a raw ROM preserves its identity. Replacing it with different bytes creates a different game identity. Save-state slots also include the emulator core, so switching N64 engines cannot silently load an incompatible state.

Downloaded ROMs and saves are kept in the device’s browser storage, separately from ordinary Arcade updates. Deleting an offline game copy does not delete its save-state slots. Browser cleanup can remove local data, so export important progress. A ROM download alone is not enough for offline emulation: that device also needs the appropriate emulator runtime and core assets.

## Maintenance

The workflow checks out the maintained builder from `to-shreds/arcade/tools/build-retro-library.mjs`. It hashes the uploaded bytes, validates sidecars, deduplicates identical files within a console, and records URLs pinned to the source commit. Failed validation leaves the previous published index intact. Read the workflow error before correcting an invalid entry; do not hand-edit the generated index.
