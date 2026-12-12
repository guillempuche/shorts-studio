# Telling users a new release is out

Builds on: nothing

## Why

Releases now ship often (calendar versions, several a week), but nothing tells someone running the installed binary that one is out: they keep old bugs and old prices until they happen to rerun the installer. The notice must cost nothing at launch: a command starts as fast as it does today, with or without a network.

## What Changes

- **No network on the way in.** A run reads one small cached file to learn the latest release. It never waits for GitHub.
- **Checked in the background, once a day.** When the cached answer is older than 24 hours, the run starts a detached check that outlives it and writes the answer for the next run. It uses the same `releases/latest` redirect as the installers, not the GitHub API.
- **Shown at the end, to a person.** After a command succeeds, one or two lines on stderr name the new version and the install command for this OS. Only when stderr is a terminal, without `--json`, never under `mcp serve`, never in CI, and at most once a day.
- **`doctor` always says so.** `config check` / `doctor` (and `config_check` over MCP) warn, without failing, when a newer release is cached, so agents learn it on the step they already take.
- **Only for the installed binary.** Runs from source, from Nix, in the dev sandbox and in CI neither check nor show.
- **Off switch.** `SHORTS_NO_UPDATE_CHECK=1` turns both the check and the notice off.

Out of scope: a `shorts-studio upgrade` command that replaces itself, downloading anything, telling the MCP client unprompted, and notices for Nix users (their flake pins the version).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `distribution`: the installed binary learns of newer releases in the background and tells the user at the end of a command and in `doctor`.

## Impact

- `apps/cli/src/main.ts` (read cache at start, print notice at teardown, start the background check), a new module for the check and the version comparison (calendar versions, as in `scripts/release-calver.ts`).
- `config check` in `packages/usecases/src/operations/config.ts` gains a warning check.
- `packages/providers/src/node.ts`: the cache folder is reused; `SHORTS_NO_UPDATE_CHECK` joins the known variables.
- `scripts/dev-sandbox.sh` sets `SHORTS_NO_UPDATE_CHECK=1`.
- Docs: `docs/getting-started.md` (updating, turning it off), `.env.example`.
