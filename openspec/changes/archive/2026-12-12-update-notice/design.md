# Design

## Context

The CLI's version comes from `apps/cli/package.json` (`apps/cli/src/main.ts`). Released binaries are compiled with Bun (`scripts/build-binary.ts`); Nix and source runs use Node. The installers find the latest tag from GitHub's `releases/latest` redirect, so the same lookup has no API rate limit. Versions are calendar versions `YYYY.MM.DD-N` (`scripts/release-calver.ts`). `doctor` already has warning checks that don't fail it (stale prices, `config.ts`). The cache folder comes from `makeContext` (`SHORTS_CACHE_DIR`, else the OS cache folder) and is removed by the uninstallers.

## Goals / Non-Goals

**Goals:** zero added latency on every run, online or off; one request a day at most; the notice where a person reads it and nowhere a program parses.

**Non-Goals:** self-replacing upgrades; telling an MCP client unprompted; checking a channel other than the latest release.

## Decisions

### 1. Read a cache at start, refresh it in a detached child

At start the CLI reads `<cache>/update-check.json` (`{ checkedAt, latest, notifiedAt, notifiedVersion }`) synchronously: one small file, well under a millisecond. When `checkedAt` is missing or older than 24 hours, it first writes `checkedAt = now` (so parallel runs don't all check), then spawns its own executable detached, `stdio: "ignore"`, `windowsHide`, `unref()`, with `SHORTS_UPDATE_CHECK_CHILD=1`. `main.ts` handles that variable before it builds any command: it asks for the redirect with `fetch(..., { redirect: "manual", signal: AbortSignal.timeout(5000) })`, reads the tag from `Location`, writes the file atomically (temp file and rename), and exits.

Alternatives: fetching in the same process and using the answer only if it lands before exit means short commands never see it, and an open socket can hold the process open; a hidden subcommand would show in `--help`, `schema show` and the CLI/MCP parity test.

### 2. Show it at teardown

The existing `teardown` in `main.ts` already sees the exit. On a success exit with every condition of the spec met (TTY stderr, no `--json`, not `mcp serve`, no `CI`, newer version, not notified in 24 hours), it writes the notice to stderr and records `notifiedAt` / `notifiedVersion`. The end is the best moment: the user's output is complete, nothing is interleaved with progress, and a failure's error stays the last line. A newer version than the last one notified about is shown even within 24 hours.

Message:

```
shorts-studio 2026.12.20-0 is out (you have 2026.12.11-0).
Update: curl -fsSL https://github.com/guillempuche/shorts-studio/releases/latest/download/install.sh | sh
```

On Windows the second line is the `irm … | iex` form from `docs/getting-started.md`. Wording matches whatever that doc names as the install command, so there is one place for it.

### 3. Who checks

Only the compiled binary, which `scripts/build-binary.ts` already marks with a global (`isCompiledBinary`), and never when `CI` is set. Node runs, which are source, `pnpm cli`, the dev sandbox and Nix, never check. `SHORTS_NO_UPDATE_CHECK=1` also turns it off; `scripts/dev-sandbox.sh` sets it as a second guard for smoke tests of a built binary.

### 4. doctor reads the same cache

`config check` gets a `update` check: `warn` with the install command as `fix` when the cache holds a newer version, else `ok`. It never touches the network, so `doctor` stays offline-safe; on a source or Nix run the check is left out.

### 5. A server that runs for days

Before `Layer.launch`, `mcp serve` starts a re-check every hour of the same stale test, so the server never waits for the network either. It's a plain `setInterval`, `unref`'d and cleared when the command's scope closes (`Effect.acquireRelease`), not `Effect.repeat(Schedule.spaced(…))`: an Effect sleep is a pending timer that would keep the process alive. And it runs as an effect in the command, not as a layer merged with the server's: the stdio server stops on end of input by interrupting the fiber that built it (`RpcServer.makeProtocolStdio`), and `Layer.merge` builds each layer on a fiber of its own, so a merged server never stopped.

### 6. Comparing versions

A small domain function parses `YYYY.MM.DD-N` into numbers and compares them with `Order.Array(Order.Number)`. Anything that doesn't parse counts as not newer, so a strange tag never produces a notice.

## Risks / Trade-offs

- [A detached child per day on locked-down machines] → it has no output, a 5 s cap, and failures are recorded as checked, so it retries only next day.
- [Cache folder not writable] → reading and writing errors are swallowed; no notice, no failure.
- [The redirect format changes] → no `Location` tag means "unknown", never a wrong notice.
- [Bun's `spawn` detach on Windows] → covered by a smoke test on the Windows release runner.
