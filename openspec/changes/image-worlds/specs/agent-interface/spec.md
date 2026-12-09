## MODIFIED Requirements

### Requirement: Every shared operation SHALL be both a CLI command and an MCP tool

Each operation SHALL be defined once. It SHALL appear as `noun verb` on the CLI and as `noun_verb` over MCP, with the same parameters (kebab-case flags, camelCase tool fields). Operations that record the user's own decision SHALL be CLI-only.

#### Scenario: Listing tools

- **WHEN** an MCP client lists the server's tools
- **THEN** every shared operation is listed, with its parameters as the tool's inputs
- **AND** `script_approve` is not listed
- **AND** the `world_*` tools are listed

#### Scenario: A spending tool

- **WHEN** a tool that spends money is listed
- **THEN** it also takes `dryRun`
- **AND** it takes `yes` when the CLI command needs `--yes`

#### Scenario: Transcription

- **WHEN** `audio_transcribe` or `source_transcribe` is listed
- **THEN** it takes `dryRun` but not `yes`

## ADDED Requirements

### Requirement: A post SHALL use the world it was created with unless a beat names another

`post create` SHALL record `--world`, else the brand's `defaultWorld`, in `post.json`; every later command SHALL use it for beats that name none, whatever the brand's default becomes. A post whose world file is gone SHALL stop on every command that needs the world, while `post show` still works and says to restore it or set another with `beat set`.

#### Scenario: The brand's default changes later

- **WHEN** a post was created while the brand's `defaultWorld` was `daylight`, and it later becomes `dream`
- **THEN** the post's beats still use `daylight`

#### Scenario: A deleted world

- **WHEN** the post's world file is deleted
- **THEN** `image generate` stops with `not-found`, naming the world, and `post show` still works
