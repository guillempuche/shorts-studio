# Tasks

## 1. Versions and the cache file

- [x] 1.1 Add a calendar-version parser and `isNewer` in `packages/domain`, with tests: newer day, newer `-N`, equal, older, and a tag that doesn't parse counts as not newer
- [x] 1.2 Add the update-check cache module (read, atomic write, 24-hour staleness, swallow I/O errors) with tests against a temp folder, including an unreadable file and a corrupt one

## 2. Background check

- [x] 2.1 Handle `SHORTS_UPDATE_CHECK_CHILD=1` at the top of `apps/cli/src/main.ts`: ask the `releases/latest` redirect with a 5 s timeout and record the tag, or the failure; test it against a local fake server answering a redirect, a 500 and silence
- [x] 2.2 At start, for a Bun-compiled binary without `SHORTS_NO_UPDATE_CHECK`, mark the check started and spawn the detached child when the answer is stale; test that a fresh answer spawns nothing and that a stale one spawns once with no wait (fake spawn)

## 3. The notice

- [x] 3.1 Print the notice in `teardown` under the spec's conditions and record when; tests for each condition (`--json`, non-TTY, `mcp serve`, `CI`, failure, notified today, newer than the last notified) and that stdout is unchanged
- [x] 3.2 Add the `update` check to `config check`; test warn with fix, ok, and absent on a Node run; check `config_check` over MCP returns it

## 4. Guards and docs

- [x] 4.1 Set `SHORTS_NO_UPDATE_CHECK=1` in `scripts/dev-sandbox.sh`, add it to `.env.example` and the known variables in `packages/providers/src/node.ts`; `scripts/dev-sandbox.test.ts` checks it
- [x] 4.2 Measure startup: a timing loop of `shorts-studio --version` on a built binary with a stale cache, offline, shows no difference from a fresh cache (record the numbers in the PR)
- [x] 4.3 Extend `scripts/smoke-binary.ts` so each release runner, Windows included, runs the binary with a stale cache and checks it exits at once and the cache gets written
- [x] 4.4 Document updating and turning it off in `docs/getting-started.md`; add a CHANGELOG line; `pnpm check-links` passes

## Workflow follow-up

- Verify with the `verify` skill, open the PR, then archive the change on `main`.
