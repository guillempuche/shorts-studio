## MODIFIED Requirements

### Requirement: Every shared operation SHALL be both a CLI command and an MCP tool

Each operation SHALL be defined once. It SHALL appear as `noun verb` on the CLI and as `noun_verb` over MCP, with the same parameters (kebab-case flags, camelCase tool fields). Operations that record the user's own decision SHALL be CLI-only.

#### Scenario: Listing tools

- **WHEN** an MCP client lists the server's tools
- **THEN** every shared operation is listed, with its parameters as the tool's inputs
- **AND** `script_approve` is not listed

#### Scenario: A spending tool

- **WHEN** a tool that spends money is listed
- **THEN** it also takes `dryRun`
- **AND** it takes `yes` when the CLI command needs `--yes`

#### Scenario: Transcription

- **WHEN** `audio_transcribe` or `source_transcribe` is listed
- **THEN** it takes `dryRun` but not `yes`

### Requirement: Every post SHALL name its next step

`post show` and every command that changes a post SHALL return `next`, the command that moves the post forward, and `nextSteps`: each step's MCP tool and arguments when it has one, its CLI command, and `by`, `agent` or `user`. A step that spends money SHALL first be its dry run, and that dry run's next step SHALL be the real run, or the user's call when the estimate doesn't fit. The steps SHALL redo what no longer matches the post's own inputs. An archived post SHALL have none.

#### Scenario: A post with audio but no transcript

- **WHEN** `post show` runs on it
- **THEN** `next` is `audio transcribe --post <slug> --dry-run`
- **AND** its first step is the tool `audio_transcribe` with `{ post: <slug>, dryRun: true }`, by `agent`

#### Scenario: A post ready for images

- **WHEN** `post show` runs on a post whose script is approved and whose beats have no images
- **THEN** `next` is `image generate --post <slug> --dry-run`
- **AND** its first step is the tool `image_generate` with `{ post: <slug>, dryRun: true }`

#### Scenario: After a dry run of images

- **WHEN** `image generate --dry-run` runs on that post
- **THEN** its first step is the tool `image_generate` with `{ post: <slug>, yes: true }` and the CLI command ending in `--yes`
- **AND** its note says it waits until the user has seen the estimate

#### Scenario: After a dry run that won't fit

- **WHEN** `image generate --dry-run` estimates more than is left of today's cap
- **THEN** its first step is the user's, naming the cap, with no tool

#### Scenario: A step that's the user's

- **WHEN** `post show` runs on a post whose script waits for approval
- **THEN** its first step is `script approve --post <slug>`, by `user`, with no tool

#### Scenario: New audio after the beats

- **WHEN** `source import` brings new audio to a post that has a transcript and beats
- **THEN** its first step is the tool `audio_transcribe` with `{ post: <slug>, dryRun: true }`

#### Scenario: Beats cut from an earlier transcript

- **WHEN** the transcript was made again with other words after beats with prompts were planned
- **THEN** the first step is the tool `beat_plan` with `{ post: <slug>, force: true }`
- **AND** its note says how many prompts planning again drops

#### Scenario: A music post

- **WHEN** `post show` runs on a post whose audio is music and that has no beats
- **THEN** `next` is `beat plan --post <slug>`
- **AND** no step transcribes the audio

#### Scenario: Moments without prompts

- **WHEN** some beats have a story moment, none has a prompt, and the beats weren't re-cut by moment
- **THEN** the first step is the tool `beat_plan` with `{ post: <slug>, byMoment: true }`
- **AND** the step after it, marked `or`, is the tool `beat_set`

#### Scenario: A prompt changed after its image

- **WHEN** beat 1's prompt changed after its image was made, beat 0's image is up to date, and the user approved the script again
- **THEN** `next` is `image generate --post <slug> --beat 1 --dry-run`

#### Scenario: A request in flight

- **WHEN** beat 0 has an image request that was sent and not yet saved, and beat 1's image is up to date
- **THEN** the first step is the tool `image_generate` with `{ post: <slug>, beat: "0", dryRun: true }`

#### Scenario: An image file that's gone

- **WHEN** beat 1's generated image file was deleted, and beat 0's image is up to date
- **THEN** the first step is the tool `image_generate` with `{ post: <slug>, beat: "1", dryRun: true }`

#### Scenario: A draft out of date before its review

- **WHEN** a beat's moment changes after the draft was rendered and before the user reviewed it
- **THEN** the first step is the tool `draft_render`
- **AND** the user's review comes after it

#### Scenario: An approved draft whose beats changed

- **WHEN** a beat's motion changes after the user approved the draft
- **THEN** the first step is the tool `draft_render`, not `capcut_export`

#### Scenario: Fixes asked

- **WHEN** the user's review asks for fixes, with notes on beats 1 and 3
- **THEN** the first steps are the agent's, one per note, each naming its beat, its note and the tools that fix it
- **AND** until a fix changes the draft's inputs, the last step is a note to render the draft once the fixes are made, with no tool
- **AND** once one has, `draft_render` comes after them

#### Scenario: A rejected draft

- **WHEN** the user's review rejects the draft
- **THEN** the step is the user's, asking whether to rework the post or archive it, with no tool

#### Scenario: After the CapCut export

- **WHEN** `capcut export` runs on an approved draft
- **THEN** its first step is the user's: polishing in CapCut desktop
- **AND** no step exports again

#### Scenario: A published post

- **WHEN** `post show` runs on a post that's published
- **THEN** its steps are `post_publish` for another platform, or `post_archive`
- **AND** no step from before the draft appears, even when an image no longer matches its prompt

#### Scenario: An archived post

- **WHEN** `post show` runs on an archived post
- **THEN** `nextSteps` is empty
- **AND** `next` says the post is archived

### Requirement: Post commands SHALL run on several posts from the CLI

Every CLI command that works on one existing post SHALL also accept a comma-separated `--post`, or `--day today|YYYY-MM-DD` and `--in-stage <stage>`, alone or together, but never `--post` with them, and SHALL then run once per matching post, reporting each post's result or error, in one object with `--json`; a value of one post refuses this. Failed posts SHALL fail the batch with the code they share, else `over-budget`, `needs-approval` or `failed` in that order, and its fix SHALL name them.

#### Scenario: Today's posts

- **WHEN** `draft render --day today` runs
- **THEN** every post created today is rendered
- **AND** each post's result is reported

#### Scenario: No selection

- **WHEN** a post command gets no post and no selection
- **THEN** it exits 2
- **AND** its fix names the options

#### Scenario: A post and a day together

- **WHEN** `draft render --post <slug> --day today` runs
- **THEN** it exits 2 and renders nothing
- **AND** its fix says to pick posts by `--post`, or by `--day` and `--in-stage`

#### Scenario: A day that doesn't exist

- **WHEN** `draft render --day 2026-13-45` runs
- **THEN** it exits 2 and renders nothing

#### Scenario: Posts that wait on the user

- **WHEN** `image generate --day today --yes` runs and no post's script is approved
- **THEN** it exits 3 with code `needs-approval`
- **AND** its fix names the posts and says they wait on the user

#### Scenario: Posts that fail differently

- **WHEN** one post of a batch fails with `over-budget` and another with `not-found`
- **THEN** the batch fails with `over-budget` and exits 4

#### Scenario: Running only the failed posts again

- **WHEN** two posts of three fail with `provider`
- **THEN** the batch fails with `provider`
- **AND** its fix names the command with `--post <first>,<second>`

### Requirement: The user's decisions SHALL need an interactive terminal

`script approve`, `post review`, `carousel review`, `attempt pick` and `attempt reject` SHALL refuse with code `needs-approval`, and record nothing, when stdin isn't an interactive terminal or when a known agent marker is set: `CLAUDECODE`, `CODEX_SANDBOX` or `CODEX_SANDBOX_NETWORK_DISABLED`. An agent's shell has no terminal, and one that has a pseudo-terminal may still carry its marker.

#### Scenario: An agent runs an approval

- **WHEN** `script approve` runs with stdin that isn't a terminal
- **THEN** the script stays unapproved
- **AND** the command exits 3 with code `needs-approval`
- **AND** the fix asks the user to run it in their own terminal

#### Scenario: An agent with a pseudo-terminal

- **WHEN** `script approve` runs with a terminal and `CLAUDECODE` set
- **THEN** the script stays unapproved
- **AND** the fix asks the user to run it in a terminal outside the agent

#### Scenario: A Codex shell

- **WHEN** `script approve` runs with a terminal and `CODEX_SANDBOX` set
- **THEN** the script stays unapproved
- **AND** it exits 3 with code `needs-approval`

#### Scenario: The user approves

- **WHEN** the user runs `script approve` in their terminal and confirms
- **THEN** the script is approved

## ADDED Requirements

### Requirement: A value that belongs to one post SHALL refuse a batch

A parameter whose value belongs to one post, such as a script, a file, a URL, a beat, word or slide number, a platform's numbers or a note, SHALL fail with `usage` when posts are picked by `--day`, `--in-stage` or more than one post in `--post`, before any post is read. The fix SHALL name the flag and say to name the post with `--post`.

#### Scenario: One post's script for a whole day

- **WHEN** `script set --day today --text "…"` runs
- **THEN** it exits 2 with code `usage`
- **AND** no post's script changes
- **AND** its fix names `--text` and says to name one post with `--post`

#### Scenario: A day with one post

- **WHEN** `script set --day today --text "…"` runs and today has one post
- **THEN** it exits 2, since the post wasn't named

#### Scenario: The same post twice

- **WHEN** `script set --post a,a --text "…"` runs
- **THEN** it saves post a's script once

#### Scenario: Shared values still batch

- **WHEN** `cover render --day today --platform tiktok` runs
- **THEN** every post of today gets its cover

#### Scenario: The user's notes

- **WHEN** `post review --day today --decision approve` runs
- **THEN** it records the decision on every post of today
- **AND** with `--note`, it exits 2 instead

### Requirement: Spending over MCP SHALL need yes

A spending tool that needs `--yes` on the CLI SHALL take `yes` over MCP. Called without `yes` or `dryRun`, it SHALL run its dry run and then follow the CLI's rule: fail with `needs-confirmation` when the run could go ahead, holding the estimate in its message and the dry run's next steps; fail as the real run would when it couldn't; run for real when the estimate is $0. With `dryRun`, it SHALL be a dry run whatever `yes` says.

#### Scenario: No yes

- **WHEN** a client calls `image_generate` with `{ post: <slug> }` and the estimate fits
- **THEN** nothing is reserved or sent
- **AND** the call fails with `needs-confirmation`, naming the estimate
- **AND** its first next step is `image_generate` with `{ post: <slug>, yes: true }`

#### Scenario: With yes

- **WHEN** a client calls `image_generate` with `{ post: <slug>, yes: true }`
- **THEN** the images are made

#### Scenario: No yes, over a cap

- **WHEN** a client calls `image_generate` without `yes` and the estimate passes today's cap
- **THEN** the call fails with `over-budget` and nothing is reserved

#### Scenario: Only saved requests

- **WHEN** a client calls `image_generate` without `yes` and every image is a saved request
- **THEN** the images are fetched

### Requirement: A decision SHALL ask the person outside the shell

Once the terminal and marker checks pass, the user's decisions SHALL ask the person once per run, however many posts it names: on macOS outside an SSH session in a system dialog, else for `yes` typed in the terminal. Declined, or after 5 minutes, it SHALL fail with `needs-approval` and record nothing.

#### Scenario: The person declines

- **WHEN** the user runs `script approve` in their terminal and cancels the dialog
- **THEN** the script stays unapproved
- **AND** it exits 3 with code `needs-approval`

#### Scenario: Approving a day at once

- **WHEN** the user runs `post review --day today --decision approve` on three posts
- **THEN** they are asked once, with the command naming the three posts and the decision

#### Scenario: Notes from the review page

- **WHEN** the user runs `post review` on a post with notes waiting from the review page
- **THEN** the notes are listed first, and the question shows them
- **AND** in a batch, that post is asked on its own

#### Scenario: A mistyped attempt

- **WHEN** the user runs `attempt pick` with an id the post doesn't have
- **THEN** it fails with `not-found` without asking them

#### Scenario: Over SSH

- **WHEN** the user runs `post review` over SSH
- **THEN** it asks for `yes` in the terminal instead of a dialog
