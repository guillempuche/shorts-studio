## ADDED Requirements

### Requirement: The top-level help SHALL say where to start

`shorts-studio` with no command, and `shorts-studio --help` with or without `--json`, SHALL end their help with a `START HERE` block naming `doctor` until it ends with `Ready.`, `post create`, `post show` for a post's next step, `mcp serve` or the make-shorts skill for agents, and the getting-started doc's address. A command's own help and a usage error SHALL NOT show it.

#### Scenario: No command

- **WHEN** `shorts-studio` runs with no arguments
- **THEN** its help ends with the `START HERE` block
- **AND** it exits 0

#### Scenario: Help asked for with --json

- **WHEN** `shorts-studio --help --json` runs
- **THEN** its text help ends with the `START HERE` block

#### Scenario: A command's own help

- **WHEN** `shorts-studio post --help` runs
- **THEN** its help has no `START HERE` block

#### Scenario: No command with --json

- **WHEN** `shorts-studio --json` runs
- **THEN** stdout holds one JSON object whose `error.code` is `usage`
- **AND** it exits 2
