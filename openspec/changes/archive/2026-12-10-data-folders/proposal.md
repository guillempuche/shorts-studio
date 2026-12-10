# The shorts-studio folder lives in the home folder

Builds on: nothing

## Why

By default, posts, settings and the spend ledger sit in the OS's application-data folder. On macOS that's `~/Library/Application Support`, hidden from Finder, so users can't find their drafts. On Windows it's `%APPDATA%`, which roams with domain profiles, gigabytes of video included. Yet the docs treat this folder as the user's own library, kept in a private git repository and shared between machines.

## What Changes

- **BREAKING:** without `SHORTS_DATA_DIR`, the data folder is `shorts-studio` in the user's home folder on every OS: `~/shorts-studio`, or `%USERPROFILE%\shorts-studio` on Windows. Posts stay in its `posts/`. Nothing is migrated: anyone using the old place moves it themselves (`mv ~/Library/Application\ Support/shorts-studio ~/shorts-studio` on macOS).
- An empty `SHORTS_*_DIR`, `XDG_CACHE_HOME` or `LOCALAPPDATA` counts as unset, so a folder is never relative.
- The worktree sandbox's guard against the user's real data follows the new default.
- getting-started holds one table of where everything lives.

## Out of scope

- Splitting the folder into config, data and state: it's one library, in one repository.
- The cache folder's location (it's already each OS's cache folder), and the install folder.
- A migration or a warning about the old folder (the user's decision).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: the default data and posts folders.

## Impact

- `packages/providers/src/node.ts`, `node.test.ts`, `scripts/dev-sandbox.sh`, `scripts/dev-sandbox.test.ts`, `docs/getting-started.md`, `docs/architecture.md`, `CHANGELOG.md`.
- The user's own data at the old path must be moved by them after the merge.
