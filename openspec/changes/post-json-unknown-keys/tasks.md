# Tasks

## 1. The shared walker

- [x] 1.1 Move `unexpectedKeys` from `packages/providers/src/node.ts` to `packages/domain/src/unknown-keys.ts`, with the union rule (first alternative whose only issues are unexpected keys) and an `UnknownKey` Schema; `node.ts` imports it. Verify: domain tests for nested objects, arrays, records and the word-edit union (`drop` not named on a drop edit, `dorp` named, `drop` named beside `text`); the existing settings tests still pass.

## 2. Reading and refusing

- [x] 2.1 `readPost` decodes strictly first, leniently on failure, and records unknown keys for `unknownKeysOf`. Verify: post-store tests — a clean post reads as before, a typo'd key is named with path and closest, an invalid post fails as before.
- [x] 2.2 `refuseUnknownKeys` (`failed`, user step), called by `refuseArchived` after its archived check; `beat set` calls `refuseArchived` on every post; `post archive` calls `refuseUnknownKeys`. Verify: tests that `copy set`, `beat set`, `post archive` and `image generate --yes` refuse and leave `post.json` and the ledger unchanged, that an archived post with a typo fails as archived, that archiving twice still works, and that a save after the check still writes.

## 3. Showing them

- [x] 3.1 `post show` adds `unknownKeys`, a warning line each and the user's `next`; `post list` adds `unknownKeys` per post. Verify: operation tests, and the CLI/MCP parity test.
- [x] 3.2 `config check`/`config show` add a `post keys` row that warns. Verify: config tests (warn with one post, ok with none; doctor still passes).
- [x] 3.3 Document it in `docs/architecture.md` next to the settings paragraph. Verify: `pnpm check-links`.

## 4. Integration

- [x] 4.1 `pnpm check && pnpm check-types && pnpm test && pnpm check-links` and `openspec validate --all --strict` pass inside `nix develop`.
- [x] 4.2 The `verify` skill in the sandbox: `post show`, `post list`, `doctor` and a refused write on a post with a typo'd key, CLI and MCP.

## Workflow follow-up

- Archive the change once the PR merges.
