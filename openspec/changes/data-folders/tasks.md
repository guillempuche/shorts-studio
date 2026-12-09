# Tasks

## 1. Folders

- [x] 1.1 In `packages/providers/src/node.ts`, default the data folder to `<home>/shorts-studio`, delete `appDataDir`, read every folder variable with `||`, and give `resolvePaths` `home` and `platform` parameters; verify with new `node.test.ts` cases (macOS, Linux, win32 defaults, overrides, empty variables, an empty `LOCALAPPDATA`) that fail before and pass after
- [x] 1.2 Point `scripts/dev-sandbox.sh`'s real-data guard at `${SHORTS_DATA_DIR:-$HOME/shorts-studio}` and update `scripts/dev-sandbox.test.ts`; verify that test passes

## 2. Docs

- [x] 2.1 Add the where-things-live table to `docs/getting-started.md`, update `docs/architecture.md:27`, and add the CHANGELOG `### Changed` line with the move command; verify `pnpm check-links`

## 3. Checks

- [x] 3.1 Run `pnpm check && pnpm check-types && pnpm test && pnpm check-links` and `openspec validate --all --strict`, then the verify skill (`doctor` and `config show` in the sandbox); verify all pass

## Workflow follow-up

- After the merge, the user moves their own folder: `mv ~/Library/Application\ Support/shorts-studio ~/shorts-studio`, with no agent running, then restarts any MCP server.
- Archive the change on `main`.
