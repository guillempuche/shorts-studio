## ADDED Requirements

### Requirement: The repository's rules SHALL hold in every OpenCode mode

In OpenCode 2.x, the repository's plugin SHALL apply the refusals and the questions of `opencode.jsonc` after the client's own rules. It SHALL only make a decision stricter. When it can't read them, it SHALL fail to load, which OpenCode reports.

#### Scenario: A paid step in a mode that allows everything

- **WHEN** an agent runs `shorts-studio image generate` in T3 Code's Full access
- **THEN** the user is asked before it runs

#### Scenario: The same step written another way

- **WHEN** the agent runs `shorts-studio --json image  'generate'`, or `shorts-studio image $step`
- **THEN** the user is asked before it runs

#### Scenario: One of the user's decisions

- **WHEN** an agent runs `shorts-studio script approve` in T3 Code's Full access
- **THEN** OpenCode refuses the call, and nobody is asked

#### Scenario: A free command

- **WHEN** an agent runs `shorts-studio post list`
- **THEN** the client's own decision stands

### Requirement: Every paid command SHALL ask in the agents' settings

Claude Code's and OpenCode's settings in this repository SHALL ask before every command that spends, over the shell and over MCP, and SHALL refuse every command that records a decision of the user's.

#### Scenario: A new paid command

- **WHEN** a command that spends is added and isn't in one of the lists
- **THEN** `pnpm test` fails and names it
