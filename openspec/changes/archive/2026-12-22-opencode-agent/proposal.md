# OpenCode in this repository

Builds on: nothing

## Why

Claude Code and Codex each get the repository's rules from their own files: which files never to read, which commands ask first or are refused, the MCP servers, and a session hook that gets a worktree ready and tells the agent where it works. OpenCode reads `AGENTS.md` and the skills, but none of the rest, so an OpenCode session in a worktree starts without its packages, without the project's Node 26, and without being told it's in the sandbox. Its shells also carry no marker the CLI knows, so the user's decisions rely only on the missing terminal.

## What Changes

- **`opencode.jsonc`.** The same permissions as `.claude/settings.json` (key files never read; approvals refused; paid steps and releases ask, on the CLI and over MCP), and the MCP servers of `.mcp.json`. The shorts-studio server starts from the folder OpenCode opened, so in a worktree it is that worktree's `bin/shorts-studio`, in its sandbox, rather than refused.
- **A plugin, `.opencode/plugins/shorts-studio.ts`.** OpenCode has no session hooks, so the plugin runs `scripts/worktree-hook.sh session-start --opencode` once for its folder, tells the agent the lines before each turn, and puts the Nix shell's tools first on its shell `PATH`.
- **`worktree-hook.sh --opencode`** words the worktree line for OpenCode: the MCP tools run the worktree's code in the sandbox.
- **`OPENCODE` is an agent marker.** OpenCode sets it in every shell and server it starts; the user's decisions refuse when it is set, as they do for `CLAUDECODE`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `dev-worktrees`: OpenCode runs the session-start hook through its plugin, gets its own worktree line, and the project's tools on its shell `PATH`.
- `agent-interface`: `OPENCODE` joins the agent markers that keep the user's decisions from running.

## Impact

- New: `opencode.jsonc`, `.opencode/plugins/shorts-studio.ts`, `scripts/opencode-plugin.ts` and its test.
- Changed: `scripts/worktree-hook.sh` and its test, `packages/providers/src/node.ts` (the markers), `docs/getting-started.md`, `docs/worktrees.md`, `AGENTS.md`, `README.md`, `.codex/config.toml`'s comment, `CHANGELOG.md`.

Not part of this change: OpenCode 2.x's new plugin API (`@opencode/plugin`); this is written for 1.x, whose config 2.x still reads.
