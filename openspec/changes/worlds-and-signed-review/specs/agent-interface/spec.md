## RENAMED Requirements

- FROM: `### Requirement: The user's decisions SHALL need an interactive terminal`
- TO: `### Requirement: The user's decisions SHALL need a terminal or a passkey`

## MODIFIED Requirements

### Requirement: Every shared operation SHALL be both a CLI command and an MCP tool

Each operation SHALL be defined once. It SHALL appear as `noun verb` on the CLI and as `noun_verb` over MCP, with the same parameters (kebab-case flags, camelCase tool fields). Operations that record the user's own decision SHALL be CLI-only, and the review page SHALL be the only other way to record one.

#### Scenario: Listing tools

- **WHEN** an MCP client lists the server's tools
- **THEN** every shared operation is listed, with its parameters as the tool's inputs
- **AND** `script_approve` is not listed
- **AND** `review_serve`, `review_wait` and the `world_*` tools are listed

#### Scenario: A spending tool

- **WHEN** a tool that spends money is listed
- **THEN** it also takes `dryRun`
- **AND** it takes `yes` when the CLI command needs `--yes`

#### Scenario: Transcription

- **WHEN** `audio_transcribe` or `source_transcribe` is listed
- **THEN** it takes `dryRun` but not `yes`

### Requirement: The evening check SHALL be the user's

`post review` SHALL be CLI-only. A draft review SHALL be recorded only by `post review` or by a signed submission on the review page. It SHALL record in `post.json` the decision (approve, fix, reject), the user's notes, the beats chosen for animation, the hash of the draft that was reviewed, and where the decision came from.

#### Scenario: An agent's tools

- **WHEN** an MCP client lists the tools
- **THEN** no tool records a review decision

#### Scenario: The draft is rendered again

- **WHEN** an approved draft is rendered again
- **THEN** the post waits for a new review

#### Scenario: Reviewed on the page

- **WHEN** the user asks for a fix on the page and confirms with a passkey
- **THEN** `post.json` records the fix, its notes, and that it came from the page

### Requirement: The user's decisions SHALL need a terminal or a passkey

`script approve`, `post review`, `attempt pick`, `attempt reject` and `carousel review` SHALL refuse with code `needs-approval`, and record nothing, when stdin isn't an interactive terminal or when a known agent marker is set: `CLAUDECODE`, `CODEX_SANDBOX` or `CODEX_SANDBOX_NETWORK_DISABLED`. Their fix SHALL name both routes: the command in the user's own terminal, and the review page's address command, `review serve`.

#### Scenario: An agent runs an approval

- **WHEN** `script approve` runs with stdin that isn't a terminal
- **THEN** the script stays unapproved
- **AND** the command exits 3 with code `needs-approval`
- **AND** the fix asks the user to run it in their own terminal or to approve on the review page

#### Scenario: An agent with a pseudo-terminal

- **WHEN** `script approve` runs with a terminal and `CLAUDECODE` set
- **THEN** the script stays unapproved
- **AND** the fix asks the user to run it in a terminal outside the agent or to approve on the review page

#### Scenario: A Codex shell

- **WHEN** `script approve` runs with a terminal and `CODEX_SANDBOX` set
- **THEN** the script stays unapproved
- **AND** it exits 3 with code `needs-approval`

#### Scenario: The user approves

- **WHEN** the user runs `script approve` in their terminal and confirms
- **THEN** the script is approved

### Requirement: Carousels SHALL be reviewed by the user

`carousel review --platform <p> --render <id> --decision approve|fix|reject` SHALL be CLI-only, and SHALL refuse with code `needs-approval`, recording nothing, when stdin isn't an interactive terminal or an agent's marker is set; a signed submission on the review page SHALL record the same review. It SHALL need rendered slides for that platform, and SHALL record a review only of the render named, while its slides and pictures are still the ones drawn. It SHALL take a note and notes per slide.

#### Scenario: An agent tries to approve

- **WHEN** `carousel review --decision approve` runs with stdin that isn't a terminal
- **THEN** the carousel stays unapproved
- **AND** the command exits 3

#### Scenario: Asking for fixes

- **WHEN** the user runs `carousel review --platform tiktok --render <id> --decision fix --slide-notes "3:too long"`
- **THEN** the TikTok carousel's status is `needs-fix`
- **AND** `post show` gives the agent slide 3's note with its title

#### Scenario: Nothing rendered yet

- **WHEN** `carousel review --platform tiktok` runs before any TikTok render
- **THEN** it exits 1 with `not-found` and names `carousel render --platform tiktok`

#### Scenario: Rendered again while the user looked

- **WHEN** the user reviews render A after the agent rendered B
- **THEN** it exits 1 with `stale`, records nothing, and names render B

## REMOVED Requirements

### Requirement: The review page SHALL only show posts and take notes

**Reason**: The page now records signed decisions and edits, and an agent may start it to hand the user a link. Its safety moves from "an agent can't start it and it can't decide" to "nothing is recorded without the user's passkey".

**Migration**: `post watch` stays as an alias of `review serve`. Its address rules (127.0.0.1, token, `Host` check, only the selected posts) move to `review-decisions`' "An agent SHALL be able to start the page but never decide", and recording to "The review page SHALL record decisions only with a passkey signature".

## ADDED Requirements

### Requirement: A post SHALL use the world it was created with unless a beat names another

`post create --world <name>` SHALL record the world in `post.json`; every later command SHALL use it for beats that name none, whatever the brand's default becomes. A post whose world file is gone SHALL stop on every command but `post show`, which says to restore it or set another with `beat set`.

#### Scenario: The brand's default changes later

- **WHEN** a post was created with `--world daylight` and the brand's `defaultWorld` later becomes `dream`
- **THEN** the post's beats still use `daylight`

#### Scenario: A deleted world

- **WHEN** the post's world file is deleted
- **THEN** `image generate` stops with `not-found`, naming the world, and `post show` still works
