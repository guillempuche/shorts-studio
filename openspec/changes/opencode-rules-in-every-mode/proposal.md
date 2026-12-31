# The repository's rules in every OpenCode mode

Builds on: nothing

## Why

`opencode.jsonc` refuses the user's decisions, asks before each paid step and keeps the key files closed. A client can undo all of it: T3 Code adds its own rules after the repository's, the last rule that matches wins, and its Full access allows everything. There, an agent could pay for an image without a question, and open a key file. The CLI still refuses the user's decisions by itself, but nothing else stops a paid step.

OpenCode 2.x has a setting no client can undo, `policies`, but 1.x refuses a whole config that has it, and this repository supports both.

OpenCode 2.x also doesn't load the repository's plugin, which has the form 1.x wants.

## What Changes

- **The plugin loads in both versions.** Its file exports one object, which 1.x starts through `server` and 2.x through `setup`.
- **On 2.x it puts the repository's rules back.** OpenCode asks it after all the rules. It reads `opencode.jsonc` again, so the rules stay in one place, and it only ever makes a decision stricter.
- **It reads a command by its words,** so a paid step written with two spaces, quotes, an option in between or the command in a variable asks too.
- **The lists were short.** `world sample` and `world offer` spend money and nothing asked, in any of the three agents; `world pick`, `carousel review` and `review passkey add` are the user's and only the CLI refused them. They are in the three lists now, and a test fails when a paid command is missing from OpenCode's or Claude Code's.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: the repository's refusals and questions hold in every mode of an OpenCode 2.x client, and cover every paid command.

## Impact

- New: `scripts/opencode-rules.ts` and its test.
- Changed: `.opencode/plugins/shorts-studio.ts`, `opencode.jsonc`, `.claude/settings.json`, `.codex/rules/decisions.rules`, `docs/getting-started.md`, `docs/worktrees.md`.

Not part of this change: the plugin's other work on 2.x (getting a worktree ready, the project's tools on the shell `PATH`), and OpenCode 1.x in a client that allows everything.
