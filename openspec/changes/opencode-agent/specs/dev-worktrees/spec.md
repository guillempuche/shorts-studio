## MODIFIED Requirements

### Requirement: Opening a session SHALL get a worktree ready

When the session-start hook runs in a linked worktree whose packages are missing or older than its lockfile, it SHALL install them with the lockfile as it is, using the project's Node 26 when Nix is installed. Claude Code, Codex (from its setup script, or once its hooks are trusted) and OpenCode (through the project's plugin) run the hook. Two sessions opening the same worktree at once SHALL NOT install at the same time. A failed install SHALL NOT stop the session from opening.

#### Scenario: First session in a new worktree

- **WHEN** a session opens in a worktree with no `node_modules`
- **THEN** the packages get installed, and the first commit there runs the pre-commit checks

#### Scenario: The lockfile changed after a rebase

- **GIVEN** a worktree whose packages were installed, then rebased onto a commit that changed `pnpm-lock.yaml`
- **WHEN** a session opens there
- **THEN** the packages get installed again

#### Scenario: A Codex worktree outside the Nix shell

- **GIVEN** Node 24 first on `PATH`, Nix installed, and no `CLAUDE_ENV_FILE`
- **WHEN** Codex's setup runs the hook in a new worktree
- **THEN** the install runs on Node 26 and succeeds

#### Scenario: Two sessions open together

- **WHEN** two sessions open in the same new worktree at the same moment
- **THEN** one installs while the other waits, then finds the packages installed

#### Scenario: The install fails

- **WHEN** the install fails, for example with no network
- **THEN** the session still opens, and its first line names the log with the reason

#### Scenario: An OpenCode session in a new worktree

- **WHEN** OpenCode opens in a worktree with no `node_modules`
- **THEN** its plugin runs the hook there, and the packages get installed before the agent's first turn

### Requirement: Opening a session SHALL say where the agent works

When a session opens, and again after its context is compacted, the agent SHALL be told in one line whether it works in the main checkout (real posts) or a worktree (sandbox; MCP tools refused in Claude Code, and run from the worktree's own code in OpenCode). In a worktree whose branch names an open OpenSpec change, the line SHALL give that change's tasks done and the status of each change it builds on.

#### Scenario: A worktree for a known change

- **GIVEN** a worktree on a branch named after the open change `brand-look`, which builds on `renderer-text-layers`
- **WHEN** a session opens there
- **THEN** its first line names the sandbox, `brand-look` with its tasks done out of all, and whether `renderer-text-layers` is archived

#### Scenario: A branch that names no change

- **WHEN** a session opens in a worktree whose branch matches no open change
- **THEN** the line says so, and the session opens as usual

#### Scenario: A desktop session's branch

- **GIVEN** a worktree on branch `claude/brand-look-x7f2` and the open change `brand-look`
- **WHEN** a session opens there
- **THEN** the line names `brand-look`

#### Scenario: A branch from before the sandbox

- **GIVEN** a worktree whose branch doesn't have the sandbox yet
- **WHEN** a session opens there
- **THEN** the line says first that this worktree's `bin/shorts-studio` uses real posts until the branch is rebased on main

#### Scenario: A detached HEAD

- **WHEN** a session opens in a worktree on a detached HEAD
- **THEN** the line says so and gives the command that starts a branch named after a change

#### Scenario: After compaction

- **WHEN** a worktree session's context is compacted
- **THEN** the line is printed again, and nothing is installed

#### Scenario: A Codex session

- **WHEN** a Codex session opens in a worktree
- **THEN** the line doesn't say the MCP tools are refused, and says to check `bin/shorts-studio doctor`'s data folder before using them

#### Scenario: Outside a git checkout

- **WHEN** the session-start hook runs in a folder that isn't a git checkout
- **THEN** it prints nothing and succeeds

#### Scenario: An OpenCode session

- **WHEN** an OpenCode session opens in a worktree
- **THEN** before each turn the agent is told that `bin/shorts-studio` and the shorts-studio MCP tools run this worktree's code in the sandbox

### Requirement: Agent shell commands SHALL use the project's tools

When Nix is installed and the shell's Node isn't version 26, a Claude Code or OpenCode session SHALL put the project's Node 26, pnpm, ffmpeg-full and openspec first in its shell commands' `PATH`, and nothing else from the Nix shell. Without Nix, the session SHALL open unchanged.

#### Scenario: A session outside the Nix shell

- **GIVEN** Nix installed and Node 24 first on the user's `PATH`
- **WHEN** the agent runs `node --version` in its shell
- **THEN** it prints a version 26

#### Scenario: System tools stay the system's

- **WHEN** the agent runs `sed` or `xcrun` in such a session
- **THEN** they are the same programs the user's own `PATH` gives

#### Scenario: No Nix

- **WHEN** a session opens on a machine without Nix
- **THEN** it opens, and its shell commands use the user's own `PATH`
