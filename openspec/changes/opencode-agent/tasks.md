# Tasks

## 1. Settings

- [x] 1.1 Add `opencode.jsonc` with the permissions of `.claude/settings.json` and the MCP servers of `.mcp.json`; verify `opencode debug config` takes it, `opencode debug agent build` lists the rules in order and `opencode mcp list` connects shorts-studio from a worktree

## 2. Session hook

- [x] 2.1 Add `--opencode` to `scripts/worktree-hook.sh` with its own worktree line; verify a hook test
- [x] 2.2 Add the plugin and `scripts/opencode-plugin.ts`: run the hook once, add its lines before each turn, put its tools on the shell `PATH`; verify plugin tests and that OpenCode 1.17 loads it

## 3. Agent marker

- [x] 3.1 Add `OPENCODE` to the agent markers; verify a test that `script approve` refuses with it set

## 4. Docs

- [x] 4.1 Describe OpenCode in `docs/getting-started.md`, `docs/worktrees.md`, `AGENTS.md`, `README.md` and `CHANGELOG.md`; verify `pnpm check-links`
