## ADDED Requirements

### Requirement: Forks and offers SHALL be on both surfaces

`post fork` and `world offer` SHALL be CLI commands and MCP tools (`post_fork`, `world_offer`) with the same parameters, and `post create` and `post_create` SHALL take `mode`. The parity test SHALL cover them.

#### Scenario: An agent offers looks

- **WHEN** an MCP client calls `world_offer` with `dryRun: true`
- **THEN** it gets the same estimate as `world offer --dry-run` on the CLI, and spends nothing

### Requirement: Picking a look SHALL stay off MCP

`world pick` SHALL be CLI-only and refuse with code `needs-approval` when stdin isn't an interactive terminal or an agent's marker is set, like the other decisions. `tools/list` SHALL list no tool that picks a look.

#### Scenario: Listing the tools

- **WHEN** an MCP client calls `tools/list`
- **THEN** `world_offer` is listed and no `world_pick` is

### Requirement: post show SHALL report the post's mode

`post show` SHALL include the post's `mode` in its output and its `--json`, and a fork's source slug when it has one.

#### Scenario: Showing a fork

- **WHEN** `post show --json` runs on a storyteller post forked from `grandma`
- **THEN** the output has `"mode": "storyteller"` and `"forkedFrom": "grandma"`
