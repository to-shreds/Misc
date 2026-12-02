# Retro game library

This directory is the game-content source for the Arcade Retro Gaming Center. The Arcade repository controls the player, supported systems, metadata validator, and index generator. `library.json` is generated from the console folders and `external-games.json` by `.github/workflows/retro-library.yml`.

The initial scaffold is intentionally empty. No games or BIOS files are bundled. Uploading a permitted ROM to a console folder triggers indexing. Optional metadata uses the complete ROM filename followed by `.json`. Assets in underscore-prefixed directories are not scanned as games.

Preserve exact ROM SHA-256 identities, atomic index replacement, source-commit-pinned download URLs, and the separation between game files and device-local saves. Do not substitute Git LFS pointers for game bytes. Keep this workflow independent of the other Misc applications.

Run the Arcade test `node tools/test-retro-library.mjs` when changing the indexer. Run the GitHub indexing workflow after uploads and verify that the expected games appear in `library.json`. Physical game compatibility remains a per-game and per-device check.
