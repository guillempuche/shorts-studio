# Working in worktrees

Several changes can be built at once, each in its own git worktree with its own agent session. The main checkout stays for daily use (making posts with your real keys), merging and archiving changes, and releases. Code is written in worktrees.

## Starting one

One worktree per OpenSpec change. Name its branch, or its desktop session, after the change: the session's first lines then show that change's tasks done and whether the changes it builds on (the `Builds on:` line of its proposal) are archived yet.

Push `main` before you start one: new worktrees branch from the remote's `main`, not from commits you haven't pushed. In a new worktree, `git log -1` shows which commit it starts from.

- **Claude Code desktop app:** start a session in a worktree and name it after the change. Its branch is `claude/<name>-<suffix>`, which still finds the change.
- **Claude Code CLI:** `claude --worktree <change>` makes `.claude/worktrees/<change>/` on branch `worktree-<change>`.
- **Codex:** the app makes the worktree and runs the setup in `.codex/environments/environment.toml`. Its `SessionStart` hook (`.codex/hooks.json`) runs only once Codex trusts the project's hooks ([getting started](getting-started.md#codex)).
- **OpenCode:** make the worktree by hand (below), then open OpenCode in it. On OpenCode 1.x its plugin gets the worktree ready before the agent's first turn; on 2.x, run `sh scripts/worktree-hook.sh session-start` in it first.
- **The `plan-ship` skill:** makes the worktree and installs its packages with the `worktrees` commands in [.claude/git-workflow.md](../.claude/git-workflow.md).
- **By hand:** `git worktree add .claude/worktrees/<change> -b <change> origin/main`, then open a session there, or run `sh scripts/worktree-hook.sh session-start` in it.

## What happens when a session opens

`scripts/worktree-hook.sh` runs by itself (Claude Code's `SessionStart` hook in `.claude/settings.json`, Codex's setup and hook, and OpenCode's plugin in `.opencode/plugins/`). Its header says what it does in detail. In short:

- in a worktree, it installs the packages, and installs them again after `pnpm-lock.yaml` changes, for example after a rebase. The log is `shorts-worktree-install.log` in the worktree's git folder;
- when your shell's Node isn't 26 and Nix is installed, it puts the project's Node 26, pnpm, ffmpeg-full, aubio and openspec first in Claude Code's and OpenCode's shell commands, and nothing else from the Nix shell;
- it prints a few lines for the agent: main checkout or worktree, the change, its tasks done, and what it builds on. After `/compact`, the lines come back.

## The sandbox

In a worktree, `bin/shorts-studio` and `pnpm cli` run in a sandbox, so code that isn't finished can't touch your posts, keys or money (`scripts/dev-sandbox.sh`):

- posts, data and the notes folder (`note export`) live in the worktree's `.sandbox/`, which git ignores and which goes when the worktree goes;
- so does the cache folder with the render and request slots: a worktree's renders don't wait for, or count against, the ones you run from the main checkout;
- every paid provider points at a local port that refuses connections, every key is fake, and Keychain lookups ask for an account that doesn't exist. The one exception is a local fake the verify skill started for the run: its `fakes/<id>.url` in the sandbox folder names its `127.0.0.1` address and a token, and the provider goes there only while the fake answers that token, so a stopped fake, or anything else listening on its port, gets the refusing port. The script finds the providers by reading every package's source, and when it can't be sure it found them all (a file it can't read, a declaration it can't parse), no command runs: its message says what to fix;
- `bin/shorts-studio doctor` shows the sandbox's folders and one `127.0.0.1:9` line per provider.

Don't run `node apps/cli/src/main.ts` in a worktree: it skips the sandbox. `SHORTS_SANDBOX=0` turns the sandbox off for one command, only from your own terminal: an agent's shell gets a refusal. `SHORTS_SANDBOX=1` turns it on in the main checkout. `SHORTS_SANDBOX_DIR=<absolute path>` puts it somewhere else, as the verify skill does, but never on your real data folder.

A worktree whose branch predates the sandbox has none: its session says so first. Rebase it on main (`git fetch origin && git rebase origin/main`) before running `bin/shorts-studio`.

## MCP tools in a worktree

In a Claude Code worktree session, the `shorts-studio` MCP tools are refused. Claude Code starts that server from the main checkout, so it would run the main checkout's code on your real posts, not the branch's. To try the branch's code over MCP, start `bin/shorts-studio mcp serve` in the worktree and send it JSON-RPC, as the [verify skill](../.agents/skills/verify/SKILL.md) does: it runs in the sandbox.

In OpenCode they aren't refused, and don't need to be: `opencode.jsonc` starts the server from the folder OpenCode opened, so in a worktree it is that worktree's `bin/shorts-studio`, in its sandbox.

Nothing refuses them in Codex. Before using them in a Codex worktree, check that `bin/shorts-studio doctor` shows a data folder under `.sandbox/`.

## Several sessions at once

You can run several agent sessions at the same time, one for each change, with one session in charge of the others. Then:

- **Only the session in charge asks the user for approval.** The others give it their plan or their finished work. It shows the user the plan or the commit, then commits and opens the pull request. This matters because a session can't accept a "yes" that another session passes on. If it asks in its own window, it waits until the user opens that window. Once, that cost half a day.
- **Check before you say that two changes don't touch the same files.** Run `git diff --name-only` in each worktree. Plans often leave some files out, such as the helpers that many tests share.
- **Check before you say that a session has started or finished.** Look at its worktree or its last message. Having sent it the task isn't enough.

## Files every branch touches

Most of the planned changes edit these files, so rebasing one lane onto another often meets them. How to settle each:

| File                                                                          | On a conflict                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/usecases/src/operations/index.ts`                                   | keep both sides' lines, in `--help` order                                                                                                                                                                                                                        |
| `packages/manifest/src/domain/post.ts`, `packages/usecases/src/test/fakes.ts` | keep both sides. A new part of the post, or a new port's fake, goes in a file of its own, with one line added here                                                                                                                                               |
| `schemas/*.json`                                                              | take either side, then regenerate them ([AGENTS.md, checks before pushing](../AGENTS.md#how-to-work))                                                                                                                                                            |
| `.claude/skills/**`                                                           | settle `.agents/skills/**`, then sync the copy ([AGENTS.md, Skills](../AGENTS.md#skills))                                                                                                                                                                        |
| `pnpm-lock.yaml`, the `pnpmDeps` hash in `flake.nix`                          | take `main`'s, run `pnpm install`, then update the hash ([AGENTS.md, checks before pushing](../AGENTS.md#how-to-work)). Add a dependency in its own small commit on `main` before the lanes that need it                                                         |
| `CHANGELOG.md`                                                                | don't edit it: an entry is its own file in [changelog/](../changelog/README.md). An older branch's line under `[Unreleased]` still works, but if a release was cut meanwhile, move it from the released section to a file there, or the next release stops on it |
| `changelog/*.md`                                                              | when a release deleted the file, keep only what it didn't publish. `pnpm check` names an entry that's already out                                                                                                                                                |
| `openspec/specs/*`                                                            | only changes when a change is archived, on `main`, one change at a time                                                                                                                                                                                          |

## Finishing

Bring the branch up to date with `git rebase origin/main`. Once its pull request is merged, remove the worktree:

- **Claude Code CLI:** exiting the session offers to remove it;
- **desktop app:** archive the session;
- **by hand:** `git worktree remove .claude/worktrees/<change>`, then `git branch -D <change>`.

Archive the OpenSpec change from the main checkout.
