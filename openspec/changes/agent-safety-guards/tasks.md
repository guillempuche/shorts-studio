# Tasks

## 1. Batches

- [x] 1.1 `Operation.perPost` and the CLI refusal after deduplicating `--post`, before reading posts; verify CLI tests for `script set --day today --text`, `--post a,b`, `--post a,a`, and `post review --day today --note`
- [x] 1.2 Declare `perPost` on every operation in the design's table; verify a registry test that every batchable, non-read-only operation splits its parameters into per-post and shared, and that `cover render --day today --platform tiktok`, `image generate --day today --dry-run` and `post review --day today --decision approve` still run on several posts

## 2. Spending over MCP

- [x] 2.1 Move the CLI's dry-run-then-confirm rule into `packages/usecases/src/confirm.ts`, with the estimate and next steps in its errors; verify the CLI tests
- [x] 2.2 Spending tools that need `--yes` take `yes` over MCP and follow the same rule; verify MCP tests: no `yes` spends nothing, `yes` spends, over a cap, $0, `dryRun` with `yes`, transcription
- [x] 2.3 A dry run's real-run step carries `yes: true` in its arguments and `--yes` in its command; verify next-step tests and the loop test

## 3. The user's decisions

- [x] 3.1 Codex's sandbox variables are agent markers; verify a test of each
- [x] 3.2 Decisions ask the person: a dialog on a Mac at its screen, else a typed `yes`; once per batch; declined records nothing; verify use case and CLI tests, and that the dialog's text goes in AppleScript's arguments

## 4. Docs

- [x] 4.1 `docs/architecture.md`, the make-shorts skill, MCP server instructions, code comments and `CHANGELOG.md`; verify `pnpm check-links` and `pnpm skills:sync`
