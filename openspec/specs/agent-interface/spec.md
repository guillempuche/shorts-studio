# agent-interface Specification

## Purpose

How people and agents use shorts-studio. One list of operations becomes both CLI commands and MCP tools, with the same names and parameters. Output is easy for programs to read, exit codes always mean the same thing, and every error says what to do next.

## Requirements

### Requirement: Every shared operation SHALL be both a CLI command and an MCP tool

Each operation SHALL be defined once. It SHALL appear as `noun verb` on the CLI and as `noun_verb` over MCP, with the same parameters (kebab-case flags, camelCase tool fields). Operations that record the user's own decision SHALL be CLI-only, and the review page SHALL be the only other way to record one.

#### Scenario: Listing tools

- **WHEN** an MCP client lists the server's tools
- **THEN** every shared operation is listed, with its parameters as the tool's inputs
- **AND** `script_approve` is not listed
- **AND** the `world_*` tools, `review_serve` and `review_wait` are listed

#### Scenario: A spending tool

- **WHEN** a tool that spends money is listed
- **THEN** it also takes `dryRun`
- **AND** it takes `yes` when the CLI command needs `--yes`

#### Scenario: Transcription

- **WHEN** `audio_transcribe` or `source_transcribe` is listed
- **THEN** it takes `dryRun` but not `yes`

### Requirement: Output SHALL keep results apart from log messages

With `--json`, the CLI SHALL print exactly one JSON object on stdout: `{ ok, outputVersion, command, result }`, with the full slug as `post` when a command on existing posts ran on one, or `{ ok: false, outputVersion, command, error: { code, message, fix } }` on failure, also when called wrong, failing unexpectedly, or interrupted. Progress, log messages and traces SHALL go to stderr. A failed MCP call SHALL return the same error object with `isError: true`.

#### Scenario: A command on one post with --json

- **WHEN** `post show --post <slug> --json` runs, with the full slug or without its date
- **THEN** the object's `post` is the full slug

#### Scenario: A command fails with --json

- **WHEN** `post show --post nope --json` runs and the post doesn't exist
- **THEN** stdout holds one JSON object
- **AND** its `error.code` is `not-found`
- **AND** its `error.fix` names a command to run

#### Scenario: A command called wrong with --json

- **WHEN** `post list --colour red --json=true` runs, or `post --json` with no command
- **THEN** stdout holds one JSON object whose `error.code` is `usage`
- **AND** the command exits 2

#### Scenario: A file that can't be read

- **WHEN** `script set --file` names a folder, with `--json`
- **THEN** stdout holds one JSON object whose `error.fix` names the path to check

#### Scenario: Interrupted with --json

- **WHEN** the user presses Ctrl-C while `image generate --yes --json` runs
- **THEN** stdout holds one JSON object whose `error.code` is `interrupted`
- **AND** its `error.fix` says to run the same command again, without `--reroll`, to resume

### Requirement: Exit codes SHALL always mean the same thing

The CLI SHALL exit with 0 on success (including `--dry-run`), 1 on failure, 2 when the command is used wrongly, 3 when a step needs `--yes` (code `needs-confirmation`) or the user's approval (code `needs-approval`), 4 when a spending cap would be passed, and 130 when interrupted (code `interrupted`).

#### Scenario: An unknown flag

- **WHEN** a command is called with a flag it doesn't take
- **THEN** it exits 2

#### Scenario: A step that waits on the user

- **WHEN** `image generate --yes` runs on a post whose script isn't approved
- **THEN** it exits 3
- **AND** its error code is `needs-approval`

#### Scenario: Interrupted

- **WHEN** the user presses Ctrl-C while a command runs
- **THEN** its cleanup steps run
- **AND** it exits 130
- **AND** with `--json`, its error code is `interrupted`

### Requirement: Every post SHALL name its next step

`post show` and every command that changes a post SHALL return `next`, the command that moves the post forward, and `nextSteps`: each step's MCP tool and arguments when it has one, its CLI command, and `by`, `agent` or `user`. A step that spends money SHALL first be its dry run, and that dry run's next step SHALL be the real run, or what it waits for, such as the user's call. The steps SHALL redo what no longer matches the post's own inputs. An archived post SHALL have none.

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
- **THEN** the first step is `review_serve` with the post, by `agent`, where the page can confirm, and then `shorts-studio script approve --post <slug>`, by `user`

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
- **THEN** the first step is the user's, asking whether to rework the post or archive it, with nothing to run
- **AND** the next is the tool `post_archive`, by `agent`, only if the user chose to archive it

#### Scenario: A rejected draft beside a carousel

- **WHEN** the user's review rejects the draft while a carousel is in progress
- **THEN** the steps are the same, and the question says that archiving stops the carousel too

#### Scenario: After the CapCut export

- **WHEN** `capcut export` runs on an approved draft
- **THEN** its first step is the user's: polishing in CapCut desktop
- **AND** no step exports again

#### Scenario: A published post

- **WHEN** `post show` runs on a post with no carousel whose video is published
- **THEN** its steps are `post_publish` for another platform, or `post_stats`, or `post_archive`
- **AND** no step from before the draft appears, even when an image no longer matches its prompt

#### Scenario: An archived post

- **WHEN** `post show` runs on an archived post
- **THEN** `nextSteps` is empty
- **AND** `next` says the post is archived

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

### Requirement: Downloads SHALL stay on the CLI

`source download` SHALL be CLI-only. It SHALL run the user's own yt-dlp. It SHALL use browser cookies only when `download.cookiesFromBrowser` is set in config.json. With `--url` it SHALL download one item, the first when the link has several.

#### Scenario: Downloading a collection again

- **WHEN** a collection is downloaded again
- **THEN** only the URLs not yet in `downloaded.txt` are downloaded

#### Scenario: A link to several videos

- **WHEN** `source download --url` gets a link to a list of videos
- **THEN** only the first is downloaded

### Requirement: Schemas SHALL be available without MCP

`schema show` SHALL print the JSON Schema of `post.json` and of each command's input and output. It SHALL build them from the same Schemas the commands use. `schemas/post.schema.json` SHALL match the Post Schema.

#### Scenario: An agent without MCP

- **WHEN** it runs `schema show --name post`
- **THEN** it gets the JSON Schema of `post.json`

### Requirement: The setup check SHALL fail with the fixes

`config check` and its alias `doctor` SHALL check ffmpeg, ffprobe, yt-dlp and the API keys. ffmpeg SHALL have libass when ASS draws the captions (`render.text` `ass`, the default); when Takumi draws them, an ffmpeg without libass SHALL be a warning. When something blocks the work, it SHALL fail with code `missing-tool`, name each blocking problem with its fix, and name `config show --json`, which lists every check with its status and fix.

#### Scenario: No ffmpeg

- **WHEN** ffmpeg isn't installed
- **THEN** `doctor` exits 1
- **AND** its message names ffmpeg and how to install it

#### Scenario: Takumi without libass

- **WHEN** ffmpeg has no libass and `render.text` is `takumi`
- **THEN** `doctor` warns about ffmpeg and ends with `Ready.`

#### Scenario: A broken settings file

- **WHEN** config.json or brand.json isn't valid
- **THEN** every command still starts, using the defaults and any valid `SHORTS_*` variables
- **AND** `doctor` fails, naming the file and the problem

#### Scenario: The checks as data

- **WHEN** `doctor --json` fails
- **THEN** its fix names `config show --json`
- **AND** it doesn't refer to rows printed above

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

### Requirement: Only spending commands SHALL take a dry run

Only commands that spend money SHALL accept `--dry-run`. Any other command given it SHALL change nothing and exit 2. Otherwise it would run for real while the caller thinks it is only a trial run.

#### Scenario: A dry run of an approval

- **WHEN** `script approve --dry-run` runs
- **THEN** the script stays unapproved
- **AND** the command exits 2

### Requirement: An interrupted command SHALL stop the programs it started

When a command is interrupted while a program it started is still running, it SHALL wait for that program to exit, up to a time limit. Only then SHALL it run its cleanup steps and exit.

#### Scenario: Ctrl-C during a render

- **WHEN** the user presses Ctrl-C during `draft render`
- **THEN** ffmpeg has stopped by the time the command exits
- **AND** no temporary file is left

### Requirement: Providers SHALL be chosen in settings

Each job (transcribe, make an image, speak, make music, animate a clip) SHALL be done by the provider named in the settings. Adding a provider SHALL need no change to the use cases or the domain.

#### Scenario: Another image provider

- **WHEN** `config.json` sets `image.provider` to a provider a fork added
- **THEN** `image generate` uses it, with its own price estimate and spending reservation

### Requirement: Settings SHALL come in layers

Settings SHALL come from built-in defaults, then `config.json` and `brand.json`, then `SHORTS_*` environment variables, then flags, each overriding the one before. Each variable SHALL name exactly one setting; `models` and `providers` SHALL be set in `config.json` only. A variable that isn't valid SHALL be left out, and the others SHALL still apply. Both files SHALL match a published JSON Schema; a number or yes/no written there as text SHALL be read as that value.

#### Scenario: An environment override

- **WHEN** `config.json` sets `image.model` to `flux-dev` and `SHORTS_IMAGE_MODEL` is `flux-schnell`
- **THEN** images are made with `flux-schnell`

#### Scenario: A variable whose name starts like another setting's

- **WHEN** `config.json` sets `caps.dailyUsd` to 1 and `SHORTS_CAPTIONS_FONT_SIZE` is 64
- **THEN** the daily cap is 1 and the caption size is 64

#### Scenario: A variable that isn't valid

- **WHEN** `SHORTS_CAPS_POST_USD` is `lots` and `SHORTS_CAPTIONS_FONT_SIZE` is 64
- **THEN** the per-post cap keeps its value and the caption size is 64
- **AND** `doctor` names `SHORTS_CAPS_POST_USD`

#### Scenario: A cap written as text

- **WHEN** `config.json` sets `caps.dailyUsd` to `"1"`
- **THEN** the daily cap is 1

### Requirement: Keys SHALL never be written or logged

API keys SHALL come only from the environment or the OS's own key store (the macOS Keychain, Windows Credential Manager), and SHALL never appear in settings files, logs, errors or command output. A key SHALL be sent only to its provider's own addresses.

#### Scenario: A failed provider call

- **WHEN** a provider rejects a request
- **THEN** the error names the provider and the fix, and holds no key

#### Scenario: A saved request that points elsewhere

- **WHEN** a request saved in `post.json` names an address that isn't the provider's
- **THEN** nothing is sent there
- **AND** the error says to undo the edit or send a new request

#### Scenario: A key in Windows Credential Manager

- **WHEN** `FAL_KEY` is unset on Windows and Credential Manager holds a generic credential named like its Keychain entry
- **THEN** that credential is used as the key

### Requirement: The user's decisions SHALL need a terminal or a passkey

`script approve`, `post review`, `attempt pick`, `attempt reject` and `carousel review` SHALL refuse with code `needs-approval`, and record nothing, when stdin isn't an interactive terminal or an agent marker is set: `CLAUDECODE`, `CODEX_SANDBOX`, `CODEX_SANDBOX_NETWORK_DISABLED` or `OPENCODE`. Their fix SHALL name the command in the user's own terminal and, when `review.pageDecisions` is on and a passkey is enrolled or the computer can ask its owner, the review page, except over SSH.

#### Scenario: An agent runs an approval

- **WHEN** `script approve` runs with stdin that isn't a terminal
- **THEN** the script stays unapproved
- **AND** the command exits 3 with code `needs-approval`
- **AND** the fix asks the user to run it in their own terminal or to approve on the review page

#### Scenario: A Mac with no passkey

- **WHEN** an agent runs `script approve` on a Mac that can ask its owner, with no passkey enrolled
- **THEN** the fix names the review page too

#### Scenario: An agent with a pseudo-terminal

- **WHEN** `script approve` runs with a terminal and `CLAUDECODE` set
- **THEN** the script stays unapproved
- **AND** the fix asks the user to run it in a terminal outside the agent or to approve on the review page

#### Scenario: A Codex shell

- **WHEN** `script approve` runs with a terminal and `CODEX_SANDBOX` set
- **THEN** the script stays unapproved
- **AND** it exits 3 with code `needs-approval`

#### Scenario: An OpenCode shell

- **WHEN** `script approve` runs with a terminal and `OPENCODE` set
- **THEN** the script stays unapproved
- **AND** it exits 3 with code `needs-approval`

#### Scenario: The user approves

- **WHEN** the user runs `script approve` in their terminal and confirms
- **THEN** the script is approved

### Requirement: Models SHALL be data, not code

Each provider SHALL ship the models it knows, each with its endpoint, what it's billed by, its price per unit and the date that price was checked. `config.json` SHALL be able to add a model or change a price under `models`. A model from a family its provider already handles SHALL need no code change.

#### Scenario: A new model in config.json

- **WHEN** `config.json` adds a FLUX model on FAL with its endpoint and price
- **THEN** `image generate --model` accepts it
- **AND** reserves its price

### Requirement: Old prices SHALL be flagged

`models list` SHALL show each job's models with their price and the date it was checked. `doctor` SHALL warn, without failing, when a model in use has a price checked more than 90 days ago.

#### Scenario: A stale price

- **WHEN** the image model in use had its price checked 120 days ago
- **THEN** `doctor` warns and says where to update the price
- **AND** still ends with `Ready.`

#### Scenario: Listing the models

- **WHEN** `models list` runs
- **THEN** each job's models show their price per unit, the day it was checked and how many days ago that was
- **AND** the model each job uses is marked

### Requirement: Models in config.json SHALL be checked

`doctor` SHALL fail when the model a job uses can't be used, naming it and the models to use instead. It SHALL warn, without failing, about a model in `config.json` that no provider in use claims, such as a misspelt name.

#### Scenario: A misspelt model name

- **WHEN** `config.json` changes the price of `flux-shcnell`
- **THEN** `doctor` warns that nothing uses `models.flux-shcnell`
- **AND** still ends with `Ready.`

### Requirement: The MCP server SHALL speak the newest protocol and keep older clients

The MCP server SHALL serve protocol versions 2026-07-28, 2025-11-25 and 2025-06-18. A 2026-07-28 request SHALL get the same tools, results and error objects as a request on an earlier version. A client that initializes with an offered version SHALL get that version; one that asks for any other version SHALL get 2025-11-25.

#### Scenario: A client on 2026-07-28

- **WHEN** a client sends 2026-07-28 requests, without initializing, to list the tools and to call `post_show` for a post that doesn't exist
- **THEN** it gets every shared tool
- **AND** the call returns the `{ code, message, fix }` error object with `isError: true`

#### Scenario: A client on an earlier version

- **WHEN** a client initializes with 2025-06-18
- **THEN** the server answers with 2025-06-18

#### Scenario: A client on a version the server doesn't offer

- **WHEN** a client initializes with 2025-03-26
- **THEN** the server answers with 2025-11-25

### Requirement: MCP tools SHALL refuse fields they don't take

An MCP tool call with a field the tool doesn't take SHALL fail before the operation runs, naming the field and, for a field at the top, the fields the tool takes. It SHALL spend nothing and change nothing. Each tool's input schema, as `tools/list` and `schema show` publish it, SHALL say `additionalProperties: false`, also for the objects inside it.

#### Scenario: A misspelt dry run

- **WHEN** a client calls `image_generate` with `{ post: <slug>, dry_run: true }`
- **THEN** nothing is reserved or sent
- **AND** the error names `dry_run` and lists `dryRun` among the fields

#### Scenario: Listing the tools

- **WHEN** a client lists the tools, on any protocol version the server offers
- **THEN** every tool's `inputSchema` has `additionalProperties: false`

#### Scenario: The schema without MCP

- **WHEN** `schema show --name beat_set` runs
- **THEN** its input schema has `additionalProperties: false`
- **AND** so does each item of `beats`

#### Scenario: A field inside a list

- **WHEN** a client calls `beat_set` with `{ post: <slug>, beats: [{ beat: 0, promt: "x" }] }`
- **THEN** the call fails and names `promt`
- **AND** no beat changes

### Requirement: A post not found SHALL suggest the one meant

When no post has the given slug and it doesn't stand for exactly one, the `not-found` error SHALL suggest the posts meant: its fix and its `nextSteps` SHALL name each post whose slug is that slug with a date in front, else the posts with the closest name, else point at `post list`.

#### Scenario: The slug without its date

- **WHEN** `post show --post ax-test` runs and the only matching post is `2026-11-08-ax-test`
- **THEN** it shows `2026-11-08-ax-test`

#### Scenario: Several dated posts

- **WHEN** `post show --post ax-test` runs and `2026-11-08-ax-test` and `2026-11-09-ax-test` both exist
- **THEN** it fails with `not-found`
- **AND** the fix names both
- **AND** `nextSteps` holds a `post_show` step for each

#### Scenario: One of them archived

- **WHEN** `post show --post ax-test` runs, `2026-11-08-ax-test` is archived and `2026-11-09-ax-test` isn't
- **THEN** it fails with `not-found` and names both

#### Scenario: No post like it

- **WHEN** `post show --post nope` runs, no slug ends in `nope` and no post's name is close to it
- **THEN** its first step is the tool `post_list`

### Requirement: Settings SHALL name what they don't know

A key in `config.json` or `brand.json`, or a `SHORTS_*` variable, that names no setting SHALL be a settings problem, like a value that isn't valid, naming the closest setting. The file's other settings SHALL still apply. `SHORTS_DATA_DIR`, `SHORTS_POSTS_DIR`, `SHORTS_CACHE_DIR`, a provider's `SHORTS_*_URL` and the installer's variables are not settings and SHALL NOT be reported.

#### Scenario: A key that names no setting

- **WHEN** `config.json` sets `caps.daily` to 0.5 and `caps.postUsd` to 1
- **THEN** `doctor` fails, naming `caps.daily` and `caps.dailyUsd`
- **AND** the per-post cap is 1

#### Scenario: A variable that names no setting

- **WHEN** `SHORTS_CAPS_DAILY` is 1
- **THEN** `doctor` fails, naming `SHORTS_CAPS_DAILY` and `SHORTS_CAPS_DAILY_USD`

#### Scenario: Variables that aren't settings

- **WHEN** `SHORTS_DATA_DIR`, `SHORTS_POSTS_DIR`, `SHORTS_CACHE_DIR` and `SHORTS_FAL_URL` are set
- **THEN** `doctor` doesn't report them

### Requirement: An interrupted run SHALL say how to resume

The `interrupted` error's fix SHALL name the command to run again. For a spending command, it SHALL say that requests already saved are fetched without paying again, and to leave out `--reroll`. When Ctrl-C arrives while a paid request is being sent, the command SHALL say on stderr that it waits up to 60 seconds for the provider's answer, so the request is saved and not paid for twice.

#### Scenario: Ctrl-C while a request is sent

- **WHEN** the user presses Ctrl-C while `image generate --yes` is sending beat 2's request
- **THEN** stderr says it waits up to 60 seconds to save beat 2's request
- **AND** the request is saved in `post.json` before the command exits 130

### Requirement: Results that read the settings SHALL list their problems

`budget show` and `models list` SHALL list in their result every setting that can't be used (`settingsIssues`), empty when there's none. An MCP client sees no stderr, and their caps or prices may then be the defaults.

#### Scenario: Over MCP

- **WHEN** config.json isn't valid JSON
- **AND** a client calls `budget_show`
- **THEN** the result's `settingsIssues` names config.json and the problem

### Requirement: Fixes SHALL say when the MCP server needs a restart

Every setup check row about a setting, a key or a tool path set in the settings, and every refusal because of the settings, SHALL say that a running MCP server keeps the settings and environment it started with, so it needs a restart after the fix. A key in the macOS Keychain or in Windows Credential Manager SHALL be read on every call, so adding one there SHALL need no restart.

#### Scenario: A setting fixed while the server runs

- **WHEN** a client calls `config_check` and a settings row fails
- **THEN** that row's fix says to restart the MCP server after fixing the setting

#### Scenario: A tool path fixed while the server runs

- **WHEN** a client calls `config_check` and `tools.ffmpeg` names no program
- **THEN** the ffmpeg row's fix says to restart the MCP server after fixing it

### Requirement: The setup check SHALL cover the folders and the ledger

`config check` and `config show` SHALL check that the data and posts folders are folders this user can write, or can be created, and that the ledger reads. Either problem SHALL be blocking, with its fix.

#### Scenario: The posts folder is a file

- **WHEN** `SHORTS_POSTS_DIR` names a file
- **THEN** `doctor` exits 1
- **AND** its message names `SHORTS_POSTS_DIR` and that file

#### Scenario: A corrupt ledger

- **WHEN** a ledger line isn't valid JSON
- **THEN** `doctor` exits 1, naming the ledger and the line

### Requirement: Each setup problem SHALL carry its own code

Each check `config show` lists that isn't ok SHALL carry the code a command would fail with because of it: `missing-key` for a key, `failed` for a setting, a folder or the ledger, `missing-tool` for a tool. `doctor`'s message SHALL name that code beside each blocking problem.

#### Scenario: A missing key

- **WHEN** `FAL_KEY` isn't set
- **THEN** `config show --json` lists the `FAL_KEY` check with code `missing-key`
- **AND** `doctor`'s message names `missing-key` beside `FAL_KEY`

### Requirement: A busy lock SHALL name its holder and its file

When a post's or the ledger's lock stays busy, the error SHALL name the holding process, its command, since when, and the lock file, and say the file is left over if that process isn't shorts-studio. A process number used again SHALL free the lock. A lock whose machine id and host name both differ from this machine's SHALL NOT be judged by a process here, and its error SHALL name that machine.

#### Scenario: The ledger is busy

- **WHEN** another command holds the ledger's lock past the wait
- **THEN** the error names that command's process and the ledger's lock file

#### Scenario: A process number used again

- **WHEN** a post's lock file names a process that started after the lock was taken
- **THEN** the next command takes the lock

#### Scenario: A lock from another machine

- **WHEN** a post's lock file names another host
- **THEN** the next command waits the usual time, then fails with `conflict`
- **AND** the error names that host and the file to delete if nothing runs there

### Requirement: Steps after the draft SHALL go to who acts next

`capcut export`, `post finalize` and `post publish` of a video SHALL refuse a draft whose current review doesn't approve it, by who acts next. While it waits for the user's review: `needs-approval`, asking for it on the review page or with `post review --decision <decision>`. When the user rejected it: `needs-approval`, asking them to rework or archive the post. When the user asked for fixes: `conflict`, naming each note and `draft render`.

#### Scenario: Exporting before the review

- **WHEN** `capcut export` runs on a draft the user hasn't reviewed
- **THEN** nothing is exported
- **AND** it fails with `needs-approval`, and its fix names `post review --post <slug> --decision <decision>`

#### Scenario: Exporting a draft that needs fixes

- **WHEN** `capcut export` runs on a draft whose review asks for fixes, with a note on beat 1
- **THEN** nothing is exported
- **AND** it fails with `conflict`, and its fix names beat 1's note and `draft render`

#### Scenario: Publishing a rejected draft

- **WHEN** `post publish` runs on a post whose draft the user rejected
- **THEN** no platform is recorded
- **AND** it fails with `needs-approval`, and its fix asks the user to rework or archive the post

### Requirement: `post show` SHALL show the user's review

The text output of `post show` SHALL print the current review: its decision, its note and each beat's note.

#### Scenario: A review with notes

- **WHEN** `post show` runs without `--json` on a post whose review asks for fixes, with "too dark" on beat 1
- **THEN** its output shows the decision `fix`
- **AND** it shows `beat 1: too dark`

### Requirement: An error SHALL carry its next steps

When a fix names a command to run or a step only the user can take, the error object SHALL also hold `nextSteps`, in the shape results use: each step's MCP tool and arguments when it has one, its CLI command, and `by`. A step only the user can take, such as an approval, setting an API key or a CLI-only command, SHALL be `by: user`, and the fix SHALL say to ask the user. `fix` SHALL stay text.

#### Scenario: A post not found over MCP

- **WHEN** a client calls `post_show` with a slug no post has
- **THEN** the error object holds `code`, `message`, `fix` and `nextSteps`
- **AND** its first step is the tool `post_list`, by `agent`

#### Scenario: A missing key

- **WHEN** `audio_transcribe` runs on a post with audio and the transcription key isn't set
- **THEN** it fails with `missing-key`
- **AND** its first step is by `user`, with no tool
- **AND** the fix says to ask the user to set the key

#### Scenario: An approval the user owns

- **WHEN** `image_generate` runs on a post whose script isn't approved
- **THEN** it fails with `needs-approval`
- **AND** the first step is `review_serve` with the post, by `agent`, where the page can confirm, and then `shorts-studio script approve --post <slug>`, by `user`

#### Scenario: A setting that can't be used

- **WHEN** a paid call is refused because config.json isn't valid
- **THEN** its first step is the tool `config_check`, by `agent`
- **AND** the step after it is the user's

### Requirement: Next steps SHALL be callable with MCP alone

A step by `agent` SHALL be one an MCP client can take with the server's tools alone. When a tool takes content inline, the step SHALL pass it inline instead of naming a file to write first. Each value the agent supplies SHALL be a placeholder listed in `fill`, such as `<script>`, or `<script.md>` for a file. No fix or step SHALL end in an ellipsis.

#### Scenario: Beats without moments or prompts

- **WHEN** `post show` runs on a post whose beats have no moments and no prompts
- **THEN** its first step is the tool `beat_set` with `{ post: <slug>, beats: "<beats>" }`
- **AND** its `fill` lists `beats`
- **AND** its note names the beats to fill and the shape of each item

#### Scenario: Beats with prompts but no script

- **WHEN** `post show` runs on a post whose beats all have prompts and that has no script
- **THEN** its first step is the tool `script_set` with `{ post: <slug>, text: "<script>" }`
- **AND** its `fill` lists `text`

#### Scenario: Beats without audio

- **WHEN** `beat_plan` runs on a post with no audio
- **THEN** it fails with a first step that is the tool `source_import`, with `file` in its `fill`
- **AND** its fix doesn't end in an ellipsis

### Requirement: Scripts and beat settings SHALL be passed inline or from a file

`script set` SHALL take the script as `text` or from `file`. `beat set` SHALL take a `beats` list (JSON text on the CLI), a JSON file (`from`), or one beat's `prompt`, `moment` or `motion` with `beat`. Each SHALL take exactly one of its forms. A relative path SHALL be read from the folder the command runs in, and an error about the file SHALL name its full path.

#### Scenario: A script passed inline

- **WHEN** a client calls `script_set` with `{ post: <slug>, text: <markdown> }`
- **THEN** the post's script.md holds that text

#### Scenario: Two forms at once

- **WHEN** `script set` gets both `--text` and `--file`
- **THEN** it exits 2
- **AND** no script is saved

#### Scenario: Beats passed inline

- **WHEN** a client calls `beat_set` with `{ post: <slug>, beats: [{ beat: 0, moment: "hook", prompt: <prompt> }] }`
- **THEN** beat 0 has that moment and prompt

#### Scenario: Beats that aren't JSON

- **WHEN** `beat set --post <slug> --beats 'not json'` runs
- **THEN** it exits 2
- **AND** no beat changes

#### Scenario: A file that isn't there

- **WHEN** `script set --post <slug> --file missing.md` runs
- **THEN** it fails with `not-found`
- **AND** the message names the full path it looked at

### Requirement: Beat settings and scripts SHALL be checked before they're saved

`beat set` SHALL refuse with `usage`, saving nothing, a prompt that is empty or only spaces and a beat named twice. `script set` SHALL refuse an empty script and a hook that isn't 3 to 7 words; an empty hook SHALL remove the hook. The hook SHALL stay out of the script's approval, since the draft the user reviews shows it.

#### Scenario: A blank prompt

- **WHEN** `beat set --beat 0 --prompt "   "` runs
- **THEN** it exits 2
- **AND** beat 0's prompt is unchanged

#### Scenario: A beat named twice

- **WHEN** `beat set` gets a `beats` list that names beat 1 twice
- **THEN** it exits 2, naming beat 1
- **AND** no beat changes

#### Scenario: An empty script

- **WHEN** `script set --text ""` runs
- **THEN** it exits 2
- **AND** no script is saved

#### Scenario: A long hook

- **WHEN** `script set` gets a `--hook` of nine words
- **THEN** it exits 2
- **AND** the fix says 3 to 7 words

#### Scenario: A new hook after approval

- **WHEN** only the hook changes after the script was approved
- **THEN** the script stays approved
- **AND** the next `draft render` renders the draft again

### Requirement: Beat lists SHALL name only beats the post has

`image generate --beat` SHALL take whole beat numbers from 0, separated by commas, each one a beat of the post. Any other value SHALL fail with `usage`, naming the values it can't use and the post's beats, before anything is reserved or sent.

#### Scenario: A beat the post doesn't have

- **WHEN** `image generate --beat 7 --dry-run` runs on a post with beats 0 and 1
- **THEN** it exits 2
- **AND** the message names 7 and the beats 0–1

#### Scenario: Not a beat number

- **WHEN** `image generate --beat` gets `0x`, `1.5` or `-1`
- **THEN** it exits 2
- **AND** nothing is reserved or sent

### Requirement: Post names SHALL be checked before a post is made

`post create` SHALL refuse with `usage`, creating nothing, a name that is empty, a slug longer than 100 characters (saying so and how long it is), and a slug that starts with a date that doesn't exist. The examples in its fixes SHALL hold no fixed date.

#### Scenario: An empty name

- **WHEN** `post create --post ""` runs
- **THEN** it exits 2
- **AND** no post folder is made

#### Scenario: A name too long

- **WHEN** `post create` gets a name of 120 characters
- **THEN** it exits 2
- **AND** the message says a slug holds at most 100 characters, the date included, and how long this one is

#### Scenario: A date that doesn't exist

- **WHEN** `post create --post 2026-13-45-x` runs
- **THEN** it exits 2
- **AND** the message names `2026-13-45`

### Requirement: A published URL SHALL be a full address

`post publish` SHALL refuse with `usage`, recording nothing, a URL that isn't `http` or `https` with a host.

#### Scenario: A bare scheme

- **WHEN** `post publish --url https://` runs
- **THEN** it exits 2
- **AND** the post records no new platform

### Requirement: Spending on a post that doesn't exist SHALL NOT read as nothing

`budget show --post` SHALL fail with `not-found`, suggesting the post meant, when no post, no saved collection and no spending go by that name. A post with no spending yet SHALL show $0.

#### Scenario: A misspelt post

- **WHEN** `budget show --post nope` runs and nothing goes by that name
- **THEN** it fails with `not-found`

#### Scenario: A post with nothing spent

- **WHEN** `budget show --post <slug>` runs for a post that has spent nothing
- **THEN** it lists that post at $0

### Requirement: A download that brings nothing SHALL fail and say why

`source download --collection` SHALL fail, before running yt-dlp, when urls.txt isn't a file or holds no URL. When yt-dlp fails and nothing new came down, `--collection` and `--url` SHALL fail with yt-dlp's last error lines, with no login and nothing after a `?` in their links. A `--url` download that finished without audio SHALL say that instead. `--url` without `--post`, or `--post` without `--url`, SHALL fail with `usage`, naming the one missing.

#### Scenario: An empty urls.txt

- **WHEN** `source download --collection <name>` runs and its urls.txt holds no URL
- **THEN** it fails without running yt-dlp
- **AND** the fix says to put one URL per line in urls.txt

#### Scenario: A URL without a post

- **WHEN** `source download --url <url>` runs without `--post`
- **THEN** it exits 2
- **AND** the message says `--url` needs `--post`

#### Scenario: A link that needs a login

- **WHEN** `source download --url <url> --post <slug>` runs and yt-dlp prints that a login is required
- **THEN** it fails with `provider`, and the message holds that line

#### Scenario: A signed link in the error

- **WHEN** yt-dlp's error line holds a media link with a signature after its `?`
- **THEN** the message keeps the reason and the link's address, without the signature

### Requirement: Collection transcription SHALL say what's next and what failed

`source transcribe` SHALL return `next` and `nextSteps` after a dry run and after a run with failed files. Each failed file SHALL come with its error's code and fix. A file it can't read SHALL be listed as failed instead of stopping the dry run. A run stopped by a cap SHALL say how many files it transcribed first.

#### Scenario: After a dry run

- **WHEN** `source transcribe --collection <name> --dry-run` runs and the estimate fits
- **THEN** its first step is the tool `source_transcribe` with `{ collection: <name> }`

#### Scenario: A file it can't read

- **WHEN** one audio file of three can't be read and `source transcribe --dry-run` runs
- **THEN** the other two are estimated
- **AND** the third is listed as failed, with its fix

#### Scenario: A cap reached part-way

- **WHEN** a cap is reached after two of five files
- **THEN** it fails with `over-budget`
- **AND** the message says two files were transcribed and kept

### Requirement: --json SHALL print one object however the CLI is called

With `--json`, `--version` SHALL print one object holding the version. `--wizard`, and a `--json=` value that isn't one of the yes or no words, SHALL print the usage error object and exit 2.

#### Scenario: The version as JSON

- **WHEN** `--version --json` runs
- **THEN** stdout holds one JSON object with the version

#### Scenario: A value --json doesn't take

- **WHEN** `post list --json=maybe` runs
- **THEN** stdout holds one JSON object whose `error.code` is `usage`
- **AND** it exits 2

#### Scenario: The wizard

- **WHEN** `post list --wizard --json` runs
- **THEN** no question is asked
- **AND** stdout holds one JSON object whose `error.code` is `usage`

### Requirement: A usage error SHALL point at the flag meant

When a command gets `--stage` where it takes `--in-stage`, or `--in-stage` where it takes `--stage`, its usage error SHALL name the flag it takes. When it gets `--post` more than once, the error SHALL say to separate several posts with commas.

#### Scenario: The batch flag on post list

- **WHEN** `post list --in-stage idea` runs
- **THEN** it exits 2
- **AND** the fix names `--stage`

#### Scenario: Two posts as two flags

- **WHEN** `draft render --post a --post b` runs
- **THEN** it exits 2
- **AND** the fix names `--post a,b`

### Requirement: Schemas SHALL be found by either name

`schema show` SHALL take a command's name as the CLI writes it (`image generate`) or as its tool (`image_generate`). Its list of names SHALL mark the operations that aren't MCP tools.

#### Scenario: The CLI's name

- **WHEN** `schema show --name "image generate"` runs
- **THEN** it prints the schemas of `image_generate`

#### Scenario: Listing the names

- **WHEN** `schema show` runs without a name
- **THEN** `script_approve` is marked as CLI-only

### Requirement: Overridden provider addresses SHALL show in the setup check

When a `SHORTS_<PROVIDER>_URL` variable sends a provider in use to another address, `config show` and `doctor` SHALL show a warning row naming the variable and the address, without failing.

#### Scenario: A test address left set

- **WHEN** `SHORTS_FAL_URL` is set and FAL makes the images
- **THEN** `config show` has a warning row naming `SHORTS_FAL_URL` and its address
- **AND** `doctor` still ends with `Ready.` when nothing else blocks

### Requirement: A dry run's text SHALL end with its next step

The text a spending command prints for a dry run SHALL end with `Next:` and its next step, as its `--json` result's `next` does.

#### Scenario: A transcription dry run as text

- **WHEN** `audio transcribe --post <slug> --dry-run` runs without `--json`
- **THEN** its last line starts with `Next:`

### Requirement: A post SHALL render once at a time

`draft render` and `capcut export` SHALL hold the post's render lock from start to finish. A second run on the same post SHALL wait, and over MCP, after a set wait, SHALL return `conflict` naming the holder.

#### Scenario: An agent retries a render

- **WHEN** an MCP `draft_render` is still running and the same post's render is called again
- **THEN** the second call waits, and returns `conflict` naming the first if the wait runs out
- **AND** only one ffmpeg run writes the post's files

#### Scenario: A render that waited

- **WHEN** a second `draft render` on a post waits for the first, which renders the draft
- **THEN** the second finds the draft up to date and doesn't render it again

### Requirement: Heavy renders SHALL wait for a free slot

`draft render` and `capcut export` SHALL each hold one of `render.slots` for their whole run, across every process on the machine, and never more than one. With no free slot, a command SHALL wait and log who holds them; over MCP, after the same set wait, it SHALL return `conflict` naming them. A slot whose process no longer runs on this host, or that names another host, SHALL be taken over. Slots SHALL be kept per machine, outside the data folder.

#### Scenario: More renders than slots

- **WHEN** `render.slots` is 2 and three posts start `draft render` at once
- **THEN** two render
- **AND** the third waits, then renders when one finishes

#### Scenario: Ctrl-C while waiting

- **WHEN** the user presses Ctrl-C while a command waits for a slot
- **THEN** it exits 130 and holds no slot

#### Scenario: A data folder synced from another machine

- **WHEN** the data folder comes from another machine where a render was running
- **THEN** this machine's slots are all free

#### Scenario: No free slot over MCP

- **WHEN** every slot stays busy past the wait during an MCP `draft_render`
- **THEN** it returns `conflict` naming the posts and commands that hold them

### Requirement: Paid requests SHALL share one limit per provider

Requests in flight to one provider SHALL stay within its `providers.<id>.parallel` limit (3 by default), counted across every job, post and process on the machine: new requests, fetching saved ones, and transcriptions. A request slot whose process no longer runs on this host SHALL be taken over.

#### Scenario: Two posts making images

- **WHEN** two posts run `image generate` at once with FAL, each with saved requests to fetch and new beats to send
- **THEN** no more than 3 FAL requests are in flight at any moment

### Requirement: A failed request SHALL stop new ones for its post

When one of a post's beats fails in `image generate`, no other beat of that post SHALL start. Beats already started SHALL finish, and their images SHALL be saved. The run SHALL then fail with that first failure's code.

#### Scenario: The provider is down

- **WHEN** the provider answers a post's first requests with a 502
- **THEN** no other beat of that post is sent
- **AND** only the requests already in flight stay reserved

#### Scenario: A cap reached halfway through a post

- **WHEN** beats 0 and 1 are in flight and beat 2 would pass the per-post cap
- **THEN** the images of beats 0 and 1 are saved
- **AND** no request is sent for beat 2 or any later beat
- **AND** the run fails with code `over-budget`

### Requirement: Batch commands SHALL run in parallel only when asked

A command that never asks the user anything, run on several posts, SHALL handle one post at a time unless `--parallel N` is given, and then at most N at once; a dry run SHALL still go one post at a time. It SHALL report each post's result in the order the posts were selected, and start each log line with the post's slug. Ctrl-C SHALL stop every running post, report the finished ones, and exit 130.

#### Scenario: Today's drafts in parallel

- **WHEN** `draft render --day today --parallel 3` runs on five posts
- **THEN** at most 3 posts render at once, within the render slots
- **AND** the results list the five posts in order

#### Scenario: Ctrl-C during a parallel batch

- **WHEN** one post of a parallel batch has failed with `over-budget` and the user presses Ctrl-C while others run
- **THEN** the finished posts are reported, the others are reported as interrupted
- **AND** it exits 130

#### Scenario: A decision that's the user's

- **WHEN** `script approve --day today --parallel 2` runs
- **THEN** it exits 2, since `script approve` takes no `--parallel`

### Requirement: Beat notes SHALL be read exactly

`post review --beat-notes` SHALL read each `;`-separated part as a whole beat number, a colon and a note that isn't empty, with spaces allowed around the colon. Any other part SHALL fail the review with `usage`, showing the expected form, and record nothing.

#### Scenario: A part with no colon

- **WHEN** `post review --beat-notes "11"` runs on a post with beats 0 and 1
- **THEN** nothing is recorded
- **AND** it fails with `usage`

#### Scenario: A beat that isn't a whole number

- **WHEN** `post review --beat-notes "1x:too dark"` runs
- **THEN** nothing is recorded
- **AND** it fails with `usage`

#### Scenario: Spaces around the colon

- **WHEN** `post review --beat-notes " 0 : too dark ; 1:wrong face"` runs on a post with beats 0 and 1
- **THEN** beat 0's note is "too dark" and beat 1's is "wrong face"

### Requirement: Attempts SHALL be readable on both surfaces

`post history` SHALL list, per beat, every attempt with its model, seed, prompt, cost, experiment, the user's latest verdict, whether it's current and whether its file is there, and SHALL name the command the user runs to pick one. `post show` SHALL say how many attempts the post has. Both, and `attempt report`, SHALL be MCP tools too.

#### Scenario: Comparing a beat's attempts

- **WHEN** `post_history` is called for a post whose beat 3 has three attempts
- **THEN** it lists all three, marking the current one

### Requirement: The attempt report SHALL read every post it can

`attempt report` SHALL count across every post, archived ones too, or the posts and experiment given, and SHALL list apart a post whose `post.json` or history can't be read.

#### Scenario: One post's history damaged

- **WHEN** one post's `history.jsonl` has a hand-edited line
- **THEN** the report counts the other posts and lists that one apart, with its fix

### Requirement: Archiving SHALL say it removes files

`post archive` SHALL say in its description and its result which attempts' image files it removed, and its MCP tool SHALL be marked destructive.

#### Scenario: An agent's tools

- **WHEN** an MCP client lists the tools
- **THEN** `post_archive` is marked destructive

### Requirement: The setup check SHALL warn when HDR clips can't be converted

`doctor` SHALL warn, without failing, when the ffmpeg in use has no `zscale` filter, saying that HDR clips can't be imported and how to get an ffmpeg that has it on this operating system.

#### Scenario: Homebrew's default ffmpeg

- **WHEN** ffmpeg has no `zscale` filter
- **THEN** `doctor` still exits 0
- **AND** it warns that HDR clips can't be imported, naming `ffmpeg-full` on macOS

### Requirement: Adding fonts SHALL stay on the CLI

`font add` SHALL be CLI-only, with `--file` and with `--google`, since the brand's fonts change how every draft looks. `font add --google` SHALL download every asked weight of the family into the data folder's `fonts/`, adding all of them or none. Nothing else SHALL download fonts. `font list` SHALL be on the CLI and MCP.

#### Scenario: An agent over MCP

- **WHEN** an MCP client lists the tools
- **THEN** there is no tool that adds or downloads fonts
- **AND** `font_list` is there

#### Scenario: The network drops halfway

- **WHEN** the download of a family stops after two of its four weights
- **THEN** `font add` exits 1
- **AND** `fonts/` has no partial file

### Requirement: Adding a font SHALL keep fonts/ consistent

`font add --file` SHALL refuse a file that isn't a static TrueType or OpenType font (a WOFF web font, a collection or a variable font is refused, each with what to use instead), and SHALL refuse a family, weight and style that `fonts/` already has unless `--replace` is given. Files are written under `fonts.lock`, to a temporary name and renamed, so no reader sees half a file.

#### Scenario: The same weight twice

- **WHEN** `fonts/` has Lora 700 and another Lora 700 file is added without `--replace`
- **THEN** `font add` exits 2
- **AND** the error names the file already there

### Requirement: The setup check SHALL name missing fonts

`doctor` SHALL fail with code `missing-tool` when `brand.json` names a font family that isn't in `fonts/` or shipped, naming the family and how to add it. It SHALL warn about files in `fonts/` it doesn't use, and a caption family with no bold face. With `render.text` set to `ass`, it SHALL fail when libass draws the caption family from anywhere but its file.

#### Scenario: An old caption setting

- **WHEN** `config.json` still has `captions.font`
- **THEN** `doctor` reports it as a setting that moved to brand.json's `look.fonts.captions`

#### Scenario: A font named but not added

- **WHEN** `brand.json` names the family "Lora" and `fonts/` has no Lora file
- **THEN** `doctor` exits 1
- **AND** its fix is `font add --google Lora` or `font add --file`

### Requirement: A fork's layouts SHALL be checked before use

`layout check --name <layout>` SHALL draw the layout with the longest text each box is meant to hold, in Latin, German, Japanese and Arabic, at every size its kind is drawn at, and run the fit check, reporting every text box that overflows and every stack that leaves the frame. It SHALL write one picture per size to look at.

#### Scenario: A layout whose box is too small

- **WHEN** a fork's layout has a title box too short for two lines
- **THEN** `layout check` exits 1
- **AND** it names the box and by how many pixels it overflows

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

### Requirement: The agent SHALL write, check and render carousels over the CLI and MCP

`carousel set`, `slide set`, `carousel check`, `carousel render` and `carousel remove` SHALL be operations on both the CLI and MCP; `carousel review` SHALL NOT be an MCP tool.

#### Scenario: Listing the tools

- **WHEN** an MCP client lists the tools
- **THEN** it finds `carousel_set`, `slide_set`, `carousel_check`, `carousel_render` and `carousel_remove`, and no `carousel_review`

### Requirement: Previews SHALL show the draft's frames without rendering it

`draft preview --at` SHALL draw the frame on screen at a time, and `--sheet` every beat's middle frame in sheets of at most 12 labelled cells, without rendering the draft, with the draft's own text renderer. Over MCP the result SHALL hold each picture as image content with its path; on the CLI the paths. Pictures SHALL be 540 px wide unless `--full`, and a sheet at most 1.15 megapixels.

#### Scenario: An agent checks one frame

- **WHEN** an MCP client calls `draft_preview` for 12.3 s of a post
- **THEN** the result holds a 540×960 picture of that frame and its path
- **AND** no draft is rendered

#### Scenario: A frame inside a clip beat

- **WHEN** 12.3 s falls in beat 4, which has a clip
- **THEN** the picture shows the clip's frame at that moment, with the text over it

#### Scenario: A time past the end

- **WHEN** `draft preview --at 90` runs on a 66 s post
- **THEN** it exits 2
- **AND** the error names the range 0 to 65.96 s

### Requirement: An operation with a picture SHALL still be defined once

An operation whose output names pictures SHALL be defined once in the operation list, like every other. The MCP server SHALL register it so its result also carries the pictures, keeping the tool's schemas and errors, and `schema show` SHALL describe its output.

#### Scenario: Listing the tools

- **WHEN** an MCP client lists the tools
- **THEN** `draft_preview` is listed with the same parameters as the CLI's `draft preview`

#### Scenario: Looks to choose from

- **WHEN** a client draws looks with `world_sample` or `world_offer`
- **THEN** each picture comes back after the result's JSON: an offer's in the order asked for, samples by scene, so one scene's worlds are side by side

#### Scenario: An offer names its files

- **WHEN** `world offer` runs for real
- **THEN** each look's row gives its picture's `file`, one already drawn too, and a dry run's rows give none

### Requirement: Checks SHALL report problems in one shape

`draft check` and `layout check` SHALL report every problem as one item, with where it is, what is wrong, by how much and in what unit. Captions SHALL be named by their word range and start time, numbered from 0. With problems they SHALL fail with code `problems` and exit 1, listing them in the error; with none they SHALL exit 0.

#### Scenario: A long caption

- **WHEN** the caption of words 41–44, at 12.4 s, is 6 characters over its limit
- **THEN** `draft check --json` lists `{where: "words 41–44 (0:12.4)", what: "too many characters", amount: 6, unit: "characters"}` in `error.problems`
- **AND** it exits 1

#### Scenario: Emoji with ASS

- **WHEN** the hook has 🔥 and `render.text` is `ass`
- **THEN** `draft check` reports the hook's emoji as something ASS can't draw

### Requirement: Copy SHALL be set by flags, inline or from a file

`copy set` SHALL take one platform's fields by flags (`--platform` with `--hook`, `--title`, `--description`, `--hashtags` as a comma list, `--cta`), several platforms inline as JSON (`--copy`), or the same JSON from a file (`--from`), only one of the three. A field left out SHALL keep its value; an empty one SHALL remove it. Archived posts SHALL refuse.

#### Scenario: Two shapes at once

- **WHEN** `copy set` gets both `--copy` and `--platform`
- **THEN** it exits 2 and nothing is saved

#### Scenario: Clearing a field

- **WHEN** `copy set --platform tiktok --cta ""` runs on a post whose tiktok copy has a call to action
- **THEN** the call to action is removed and the other fields are kept

### Requirement: Hashtags SHALL be words

A hashtag SHALL be letters, marks, digits and underscores, given with or without `#`, and stored without it. A repeat that differs only in case SHALL be dropped, keeping the first. A hashtag with a space or punctuation SHALL exit 2, and the fix SHALL say to separate hashtags with commas.

#### Scenario: Pasted hashtags

- **WHEN** `copy set --hashtags "#travel #budget"` runs
- **THEN** it exits 2
- **AND** the fix shows `--hashtags "travel,budget"`

### Requirement: Copy over a platform's limits SHALL be saved with a warning

`copy set` SHALL save copy that goes over a platform's limits (caption length, hashtag count, title length), and its result and `post show` SHALL list one warning per limit passed. Characters SHALL be counted as the reader sees them (graphemes).

#### Scenario: Six Instagram hashtags

- **WHEN** `copy set --platform instagram` gets six hashtags
- **THEN** all six are saved
- **AND** the result warns that Instagram uses five

### Requirement: The copy SHALL be ready to paste

Every `copy set` SHALL write `copy.md` in the post's folder: one section per platform with the title, then the text as it's pasted (description, call to action, then the hashtags with `#`). `post show` SHALL list each platform's hook, caption length and warnings.

#### Scenario: Copy for two platforms

- **WHEN** `copy set` saves instagram and tiktok copy
- **THEN** `copy.md` has an Instagram and a TikTok section

### Requirement: Notes SHALL be written only into the notes folder, and only over notes the tool wrote

`note export` SHALL write `<notes.dir>/<slug>.md`: frontmatter with the post, title, stage, created time, experiments, hook, attempts, spend and each published URL, and a body with the copy. Values SHALL be written as JSON values. It SHALL overwrite a file only when its frontmatter has `shorts-studio: "generated"`; another file SHALL be a `conflict`, left as it is.

#### Scenario: The user's own note at that path

- **WHEN** `<notes.dir>/<slug>.md` exists without the marker
- **THEN** `note export` fails with `conflict` and the file is unchanged

#### Scenario: Nothing new

- **WHEN** `note export` runs again and only the sync time would change
- **THEN** nothing is written and the result says it was unchanged

### Requirement: The notes folder SHALL be an absolute path the user sets

`notes.dir` in `config.json`, or `SHORTS_NOTES_DIR`, SHALL name the notes folder, as an absolute path. Unset, empty or relative, `note export` SHALL fail with `failed`, naming both. At `posted`, with the folder set, a post's next steps SHALL include `note export`.

#### Scenario: No folder set

- **WHEN** `note export` runs and neither `notes.dir` nor `SHORTS_NOTES_DIR` is set
- **THEN** it fails with `failed`, naming both

### Requirement: Posts SHALL be reported as rows

`post report` SHALL list one row per post, and one more for a carousel recorded beside a video (slug, created, stage, experiments, hook, attempts, spend, one URL column per platform), filtered by `--stage`, `--day`, `--since` and `--experiment`, as `--format md`, `csv` or `json`, printed or written to `--out`, replacing a file already there only with `--force`. CSV SHALL quote cells as RFC 4180 does. It SHALL change no post.

#### Scenario: A hook with a comma

- **WHEN** `post report --format csv` lists a post whose hook is `Paris, for 40 euros?`
- **THEN** the hook is one quoted cell

### Requirement: The server SHALL publish its skills

The MCP server SHALL publish `make-shorts`, `story-direction` and `storyteller` through the MCP Skills extension (`io.modelcontextprotocol/skills`) on every protocol it speaks, at `skill://shorts-studio/<name>/SKILL.md`. Each skill file SHALL also be a resource, for clients without the extension. Links that leave a skill SHALL be full addresses.

#### Scenario: A client lists skills

- **WHEN** an MCP client with the Skills extension lists the server's skills
- **THEN** `make-shorts`, `story-direction` and `storyteller` are listed

#### Scenario: A client without the extension

- **WHEN** a client reads `skill://shorts-studio/make-shorts/SKILL.md` as a resource
- **THEN** it gets the skill's text

#### Scenario: Someone who has never edited a video

- **WHEN** a client reads the server's instructions
- **THEN** they give the address of `storyteller` and say when to read it: a storyteller post, or a person without video words

### Requirement: The default number of render slots SHALL follow memory and cores

Unless `render.slots` sets them, there SHALL be one render slot per share of the memory left after some is kept for the system, no more than one per share of the CPU cores, and at least one. A container's limits SHALL count where the runtime reads them. `doctor` SHALL say which of memory and cores set the number.

#### Scenario: A machine with few cores

- **WHEN** `render.slots` isn't set, and the machine's memory allows more slots than its cores
- **THEN** the cores set the number of slots
- **AND** `doctor` says the cores set it

#### Scenario: A machine too small for a slot

- **WHEN** `render.slots` isn't set, and the memory left after what's kept back is less than one slot's share
- **THEN** there is one slot, so renders still run one at a time

#### Scenario: Set in config.json

- **WHEN** `render.slots` is set
- **THEN** it is the number of slots, whatever the memory and cores

### Requirement: The step to post an approved carousel SHALL name the AI label

When AI made a picture on the slides, the user's step to post an approved carousel SHALL say to turn on the platform's AI label when the pictures look real. When that isn't known for a picture, it SHALL say to do so if AI made any of them. In both cases the step that records the carousel SHALL ask for `aiLabel`. When every picture is known not to be made by AI, no step SHALL mention the label.

#### Scenario: Slides over generated images

- **WHEN** `post show` runs on a post whose approved TikTok slides show beat 0's generated image
- **THEN** the step to post them mentions the platform's AI label

#### Scenario: The user's own pictures

- **WHEN** the slides show beats' images, all imported as the user's own
- **THEN** no step mentions the AI label

#### Scenario: Files nobody spoke for

- **WHEN** the approved slides of a carousel-only post show files whose origin isn't known
- **THEN** the step to post them says to turn the label on if AI made any of the pictures and they look real

### Requirement: Reports and notes SHALL show each platform's AI label

`post report` SHALL give each platform's AI label decision beside its URL, as `<platform>_ai_label` columns after the URL columns, and `note export` SHALL write it as a `<platform>-ai-label` property. A platform with no recorded decision SHALL show none.

#### Scenario: A labelled platform

- **WHEN** `post report --format csv` lists a post published on TikTok with `--ai-label on`
- **THEN** its `tiktok_ai_label` cell is `on`

#### Scenario: Published before the label was asked for

- **WHEN** a note is exported for a post published before this change
- **THEN** it has no `-ai-label` property

### Requirement: Post views SHALL name a post's unknown keys

`post show` SHALL list a post's unknown keys in `unknownKeys`, each with its path and closest field, print one warning line for each, and, unless the post is archived, make the user's fix its `next`. `post list` SHALL name them for each post that has them. Both SHALL do so on the CLI and over MCP.

#### Scenario: post show with a typo

- **WHEN** `post show --json` runs on a post whose `brief` has the key `titles`
- **THEN** `unknownKeys` names `brief.titles` with closest `brief.title`
- **AND** `next` is a step by `user`

#### Scenario: post list with a typo

- **WHEN** one post has an unknown key and `post list` runs
- **THEN** every post is listed with its stage
- **AND** that post's entry names the key

### Requirement: The setup check SHALL warn about unknown keys in posts

`config check` and `config show` SHALL have a `post keys` check that warns, naming each post that isn't archived and has unknown keys, with its keys. It SHALL NOT be blocking. With none, it SHALL be ok.

#### Scenario: One post with a typo

- **WHEN** one post has an unknown key
- **THEN** `doctor` passes
- **AND** its `posts` row warns, naming that post

### Requirement: Report rows SHALL say how each post was made and how it did

Each video's `post report` row SHALL carry the post's length (its final video's, else its draft's), its number of beats, the models of its generated images and AI clips, and every row, per platform, the latest reading with its day and the days since that platform's publish day. CSV and JSON SHALL carry every platform's every number, after the AI label columns. The Markdown table SHALL sum the counts over platforms, or show one platform's reading with `--platform`.

#### Scenario: CSV

- **WHEN** `post report --format csv` runs over a post with instagram numbers
- **THEN** the row has a column for each instagram number, its reading's day and its days after publishing

### Requirement: Notes SHALL carry each post's numbers

`note export` SHALL write the post's length, beats, models and each platform's latest reading, with its day and days after publishing, as properties.

#### Scenario: A note

- **WHEN** `note export` runs on a post with a tiktok reading of 1200 views
- **THEN** the note has a `tiktok-views` property of 1200

### Requirement: The report SHALL sort posts by a number

`post report --sort <metric>` SHALL order rows by that number, highest first, with posts that have none last. A count SHALL be summed over platforms; a rate (watch time, percentages) SHALL need `--platform`, else fail with `usage`. `--platform` SHALL keep posts published there. `--sort` and `--published` (posts published somewhere) SHALL include archived posts, unless `--stage` is given.

#### Scenario: Sorted by views

- **WHEN** `post report --sort views` runs over three published posts, one without numbers
- **THEN** the two with numbers come first by views, then the one without

#### Scenario: A rate without a platform

- **WHEN** `post report --sort completedPct` runs without `--platform`
- **THEN** it fails with `usage`, naming `--platform`

#### Scenario: Archived after publishing

- **WHEN** `post report --sort views` runs and a post with numbers is archived
- **THEN** that post is listed

### Requirement: Notes SHALL be tied to the frame on screen

A note taken at a time t SHALL record the frame floor(t·30), the beat that frame belonged to in the beat times the draft was rendered with, and the draft's hash. `post review --note-at "<m:ss> <text>"` SHALL record notes the same way.

#### Scenario: Paused just before a beat change

- **WHEN** the video is paused at 3.32 s, which shows frame 99, and beat 2 starts at frame 99
- **THEN** the note is recorded on beat 2 at frame 99

#### Scenario: Beats cut again after the render

- **WHEN** a note is taken at 0:12 and the beats were cut again after the draft was rendered
- **THEN** the note names the beat that was on screen in that draft

### Requirement: The decision SHALL show the notes it takes in

`post review` SHALL print the waiting notes before recording, take in those taken on the current draft, and keep notes taken on an older draft marked as such. Notes on slides SHALL wait for `carousel review` instead.

#### Scenario: A note from an older draft

- **WHEN** a note was taken, the draft was rendered again, and then `post review --decision fix` runs
- **THEN** the output lists that note as being about an earlier draft
- **AND** the review keeps it marked with that draft's hash

### Requirement: The review page SHALL update itself

When a post's draft, images, slides or check results change, the page SHALL show the new ones without being reloaded by hand. A new draft SHALL start at the moment the old one was paused on.

#### Scenario: The agent renders again

- **WHEN** the draft is rendered again while the page is open and paused at 0:12
- **THEN** the page shows the new draft, paused at 0:12

### Requirement: A post SHALL use the brand it was created with

`post create --brand <name>` SHALL record the brand in `post.json`, and every later command on that post SHALL read that brand's `brand.json` in place of the default one. `SHORTS_BRAND_*` variables SHALL NOT change a brand profile. A post without a brand SHALL use the data folder's `brand.json`.

#### Scenario: Two brands on one day

- **WHEN** post A was created with `--brand north` and post B with `--brand south`, and `draft render --day today` runs
- **THEN** A is drawn with north's look and B with south's

#### Scenario: A variable in the shell

- **WHEN** `SHORTS_BRAND_IMAGE_PROMPT_SUFFIX` is set and a command runs on post A, made with `--brand north`
- **THEN** A's images get north's style, and the variable is named on stderr as changing `brand.json` only

### Requirement: A post whose brand profile is gone SHALL stop

When a post records a brand whose `brands/<name>/brand.json` no longer exists, every command on that post except `post show` SHALL fail with `not-found`, naming the file to restore. `post show` SHALL say the profile is gone, with restoring it as the user's next step.

#### Scenario: The file was removed

- **WHEN** `draft render` runs on a post made with `--brand north` after `brands/north/brand.json` was removed
- **THEN** it fails with `not-found` naming that file, and nothing is drawn in the default look

### Requirement: An unknown brand SHALL be refused

`post create --brand <name>` SHALL fail with `usage`, creating nothing, when `brands/<name>/brand.json` doesn't exist, suggesting the closest brand name.

#### Scenario: A typo

- **WHEN** `post create --brand nort` runs and only `north` exists
- **THEN** it fails with `usage`, suggesting `north`, and no post folder is made

### Requirement: Spending SHALL be shown by brand on request

`budget show --by brand` SHALL split the day's and the month's spending by the brand of the post each charge was for, with posts without a brand under the default.

#### Scenario: Split

- **WHEN** `budget show --by brand` runs after spending on posts of two brands
- **THEN** each brand's total is shown, and they add up to the day's total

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

#### Scenario: A tool that needs no yes

- **WHEN** a client reads the server's instructions
- **THEN** they name every spending tool that runs without `yes`, and say it spends at once

### Requirement: A decision SHALL ask the person outside the shell

Once the terminal and marker checks pass, the user's decisions SHALL ask the person once per run, however many posts it names, and only once every one of them is at its question or has failed: on macOS outside an SSH session in a system dialog, else for `yes` typed in the terminal. Declined, or after 5 minutes, it SHALL fail with `needs-approval` and record nothing.

#### Scenario: The person declines

- **WHEN** the user runs `script approve` in their terminal and cancels the dialog
- **THEN** the script stays unapproved
- **AND** it exits 3 with code `needs-approval`

#### Scenario: Approving a day at once

- **WHEN** the user runs `post review --day today --decision approve` on three posts
- **THEN** they are asked once, with the command naming the three posts and the decision

#### Scenario: One of the day's drafts changes meanwhile

- **WHEN** that question is open and the third post's draft is rendered again before the user says yes
- **THEN** the first two are approved, and the third fails with `stale`

#### Scenario: Warnings come before the question

- **WHEN** the last of the three drafts plays someone else's sound
- **THEN** its warning is printed before the user is asked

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

### Requirement: The data folder SHALL default to `shorts-studio` in the home folder

Without `SHORTS_DATA_DIR`, the data folder SHALL be `shorts-studio` in the user's home folder on macOS, Linux and Windows, and posts SHALL be in its `posts/` unless `SHORTS_POSTS_DIR` is set. The cache SHALL stay in the OS's per-user cache folder. A folder variable set to an empty value SHALL count as unset.

#### Scenario: Default on macOS

- **WHEN** no folder variable is set on macOS
- **THEN** `config show` names `~/shorts-studio` as the data folder and `~/shorts-studio/posts` as the posts folder

#### Scenario: Default on Windows

- **WHEN** no folder variable is set on Windows
- **THEN** the data folder is `%USERPROFILE%\shorts-studio`

#### Scenario: An empty variable

- **WHEN** `SHORTS_DATA_DIR` or `LOCALAPPDATA` is set to an empty value
- **THEN** the default folder is used, never a relative path

#### Scenario: The folder a user chose

- **WHEN** `SHORTS_DATA_DIR` names a folder
- **THEN** that folder is used, as before

### Requirement: A provider's error SHALL be told in its own words

A failed provider call's message SHALL give the provider's decoded words, such as FAL's `msg` with the field it names or ElevenLabs' `message`, and its request id when it gives one. It SHALL leave out input the provider echoes back and any inline picture. A body that doesn't decode SHALL be shown as its first 300 characters. The use case SHALL keep the provider's fix and next steps, adding its own command after them.

#### Scenario: A FAL validation error

- **WHEN** FAL answers 422 with `detail` `[{loc: ["body", "prompt"], msg: "…", type: "content_policy_violation", input: "…"}]`
- **THEN** the message names `prompt`, the `msg` and the `type`
- **AND** it doesn't hold the input

#### Scenario: An ElevenLabs error

- **WHEN** ElevenLabs answers with `detail.message` and `detail.request_id`
- **THEN** the message holds both

#### Scenario: A provider's step survives the use case

- **WHEN** FAL answers 403 while `image generate` checks on a saved request
- **THEN** the error's fix holds the provider's sentence about the account, then the command that resumes the request
- **AND** its `nextSteps` hold the provider's step by `user`

### Requirement: A free provider call SHALL NOT speak of cost

`voice search` and `voice add` call the provider without paying. Their failures SHALL NOT say a cost was or wasn't counted. A refusal's fix SHALL follow the provider's error code as a paid call's does; an unknown outcome SHALL say to try again in a few minutes.

#### Scenario: A search with a key scoped without voices

- **WHEN** ElevenLabs answers `voice search` with `insufficient_permissions`
- **THEN** the fix names the Voices permission the key needs
- **AND** it says nothing about counted cost

### Requirement: Voice search SHALL accept the fields the library leaves empty

`voice search` SHALL list a library voice whatever optional field the provider leaves out or sends as null, as its API documents them.

#### Scenario: Shared voices with null fields

- **WHEN** the voice library answers with `verified_languages: null` and `is_added_by_user: null`
- **THEN** `voice search` lists the voice with the languages it has, and its owner to add it from

### Requirement: A post SHALL use the world it was created with unless a beat names another

`post create` SHALL record `--world`, else the brand's `defaultWorld`, in `post.json`; every later command SHALL use it for beats that name none, whatever the brand's default becomes. A post whose world file is gone SHALL stop on every command that needs the world, while `post show` still works and says to restore it or set another with `beat set`.

#### Scenario: The brand's default changes later

- **WHEN** a post was created while the brand's `defaultWorld` was `daylight`, and it later becomes `dream`
- **THEN** the post's beats still use `daylight`

#### Scenario: A deleted world

- **WHEN** the post's world file is deleted
- **THEN** `image generate` stops with `not-found`, naming the world, and `post show` still works

### Requirement: Tool rows SHALL fit the machine they run on

A tool's fix SHALL name the install for the operating system it runs on, and SHALL name `nix develop` only when shorts-studio runs from a clone of its repository. A tool row SHALL name the program it ran and where that came from; when the tool isn't found, it SHALL list the PATH it searched.

#### Scenario: Homebrew's ffmpeg on macOS

- **WHEN** the installed binary finds an ffmpeg without libass on macOS and `render.text` is `ass`
- **THEN** `doctor` exits 1
- **AND** the fix names `brew install ffmpeg-full` and the `tools.ffmpeg` setting that names it, or `render.text` `takumi`
- **AND** it doesn't name `nix develop`

#### Scenario: An MCP server with a short PATH

- **WHEN** an MCP server started with `PATH=/usr/bin:/bin` finds no ffmpeg
- **THEN** the ffmpeg row lists `/usr/bin` and `/bin` and names `tools.ffmpeg`

### Requirement: The programs to run SHALL be nameable

`tools.ffmpeg` and `tools.ffprobe` in `config.json`, or `SHORTS_TOOLS_FFMPEG` and `SHORTS_TOOLS_FFPROBE`, SHALL name the absolute path of the program to run in place of the one found on PATH. When only `tools.ffmpeg` is set, the ffprobe and ffplay in the same folder SHALL be used when they exist. A path that isn't absolute, or names no program, SHALL make that tool's setup check row fail, naming the setting; it SHALL NOT stop paid calls.

#### Scenario: A keg-only ffmpeg

- **WHEN** `tools.ffmpeg` names `/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg` and PATH has no ffmpeg
- **THEN** drafts render with that ffmpeg and durations are read with the ffprobe beside it
- **AND** `doctor` names both paths and says they came from `tools.ffmpeg`

#### Scenario: A relative path

- **WHEN** `SHORTS_TOOLS_FFMPEG` is `ffmpeg-full/bin/ffmpeg`
- **THEN** `doctor` fails on the ffmpeg row, naming `tools.ffmpeg` and saying it must be an absolute path

### Requirement: The setup check SHALL warn about synced folders

`doctor` SHALL warn, without failing, when the posts or the data folder is inside iCloud Drive, Dropbox, OneDrive or Google Drive, naming the service and pointing at the outbox. The outbox itself SHALL NOT be warned about.

#### Scenario: Posts in Dropbox

- **WHEN** `SHORTS_POSTS_DIR` is inside `~/Library/CloudStorage/Dropbox`
- **THEN** `doctor` warns that the posts folder is synced by Dropbox and names `outbox.dir`
- **AND** it still ends with `Ready.` when nothing else blocks

### Requirement: Key fixes SHALL fit the user's shell

A missing key's fix SHALL give the commands for the user's shell: `export` for POSIX shells, `set -gx` for fish, and on Windows without a POSIX shell, PowerShell's `$env:` for the session and `[Environment]::SetEnvironmentVariable` to keep it, plus `cmdkey` for Credential Manager. On macOS it SHALL also give the Keychain command.

#### Scenario: PowerShell on Windows

- **WHEN** `FAL_KEY` is missing on Windows and `SHELL` is unset
- **THEN** the fix names `$env:FAL_KEY`, `SetEnvironmentVariable` and `cmdkey`, and not `export`

### Requirement: A world that can't be read SHALL be fixed before the step that needs it

When a next step needs a world whose file is gone or can't be read, `nextSteps` SHALL give its fix directly before it, naming the world, its beats, what's wrong and its file. A broken one's SHALL be `world_add` with `repair: "show"`, its note asking for the user's yes before saving. A missing one's SHALL be the user's, then, each marked `or`, `world_add` to make it again and `beat_set` for another, with its cost. Other steps SHALL NOT change.

#### Scenario: A broken world before the draft

- **WHEN** `post show` runs on a post ready for its draft, and the world of beat 1 has a misspelt key
- **THEN** its first step is the tool `world_add` with `repair: "show"`, its note naming the world, beat 1, the key and the file, and saying to save only after the user's yes
- **AND** the step after it is the tool `draft_render`

#### Scenario: A deleted world

- **WHEN** `post show` runs on a post whose script waits for approval, and the file of the world its beats use is gone
- **THEN** its first step is by `user`: restoring that file
- **AND** the step after it, marked `or`, is the tool `world_add` with a style to fill in: its note says to take it from the user or from `post history`, for the user to confirm, with the avoid list and the model, that draft hints and test scenes aren't recorded, and that images already made stay
- **AND** the step after that, marked `or`, is the tool `beat_set`, with a note that names those beats, the shape of each item, the new approval, that images made in the old world are made and paid for again, and when one the user picked stays
- **AND** with a draft, the note says that a changed image or draft hint needs a new render and review
- **AND** `script approve` comes after them

#### Scenario: An approved draft

- **WHEN** the user approved the draft, made with or without the world's draft hints, and the world is then deleted
- **THEN** the first step is the world's, and `post_finalize` is still among the steps after it
- **AND** once the same file is back, the first step is `capcut_export` again

#### Scenario: Images in another world

- **WHEN** only beat 2 needs an image, and the broken world is beat 0's
- **THEN** the first step is `image_generate` with `beat: "2"`

#### Scenario: An image already paid for

- **WHEN** beat 0 has an image request in flight, beat 1 needs an image and doesn't carry on from beat 0, and both are in a world that's gone
- **THEN** the first step is `image_generate` with `beat: "0"`, then the world's steps, then the images still to make

#### Scenario: An image already paid for whose prompt changed

- **WHEN** beat 0 has no image, its request in flight was sent for an earlier prompt, and its world is gone
- **THEN** the world's steps come before `image_generate`, which would send a new request for it

#### Scenario: Fixes asked

- **WHEN** the user's review asks for fixes, a fix changed the draft's inputs, and a world the post uses is broken
- **THEN** the user's notes come first, then the world's steps, then `draft_render`

#### Scenario: Steps that don't need the world

- **WHEN** a world is gone and the post still needs its transcript, its prompts or the user's review of an up-to-date draft, or is published or archived
- **THEN** its steps are what they'd be with the world there

#### Scenario: A storyteller post

- **WHEN** a world is gone on a storyteller post
- **THEN** the steps' notes call it a look and the first beat the opening, in the plain-words table's words

#### Scenario: Exporting a draft that needs fixes

- **WHEN** `capcut_export` runs on a post whose review asks for fixes and whose world is broken
- **THEN** the error's steps give the notes, then the world's steps, then `draft_render`

#### Scenario: Several posts

- **WHEN** `post show --day today` runs and one post's world is broken
- **THEN** that post gets the world's steps, every other post gets its own, and the batch succeeds

#### Scenario: An approved storyteller draft

- **WHEN** a storyteller's draft made without draft hints is approved, and its world is then deleted
- **THEN** its step is `post_finalize`, as with the world there

#### Scenario: A rejected draft

- **WHEN** the user rejected the draft and a world the post uses is then deleted
- **THEN** the step is the user's, asking whether to rework the post or archive it

#### Scenario: A flagged image

- **WHEN** the safety checker flagged beat 1's image and beat 1's world is broken
- **THEN** the note about the flag comes first, then the world's steps, then `beat_set` with the reroll marked `or` directly after it

#### Scenario: Two worlds

- **WHEN** one world the post uses is gone and another is broken
- **THEN** each has its own steps: the user's, `world_add` and `beat_set` for the missing one, and `world_add` with `repair: "show"` for the broken one

#### Scenario: A file that can't be opened

- **WHEN** the world's file is there and can't be opened
- **THEN** the step by `user` says to make that file readable, and `post show` still works

### Requirement: A world's error SHALL start with its fix

A command that stops because a world's file is broken SHALL give, as its first step, `world_add` with `repair: "show"`, its note naming the file, what's wrong and that the user's yes comes before saving. One that stops because the file is gone or can't be opened SHALL start with the user's step, naming the file; for a missing one, `world_add` to make it again SHALL follow, marked `or`.

#### Scenario: Rendering over MCP

- **WHEN** `draft_render` runs on a post whose world has a misspelt key
- **THEN** its first step is the tool `world_add` with `repair: "show"`, naming the file and the key

### Requirement: A slug without its date SHALL name the one post that has it

Where a command takes an existing post, a slug without a date SHALL stand for the post whose slug is that name with a date in front, when exactly one post has it. The command SHALL then run as if given the full slug. A post whose slug is exactly the name given SHALL win; a folder without a post SHALL NOT. Archived posts and posts of every brand SHALL count.

#### Scenario: The second command

- **WHEN** `post create --post demo` made `2026-12-08-demo` and `source import --post demo --file tone.m4a --origin mine --kind speech` runs
- **THEN** the audio is imported into `2026-12-08-demo`

#### Scenario: Over MCP

- **WHEN** a client calls `post_show` with `{ post: "demo" }` and only `2026-12-08-demo` has that name
- **THEN** it returns that post

#### Scenario: A post made for a brand

- **WHEN** `draft render --post demo` runs and `2026-12-08-demo` records the brand `north`
- **THEN** the draft is drawn with north's look

#### Scenario: One post named twice

- **WHEN** `post show --post demo,2026-12-08-demo` runs
- **THEN** the post is shown once

#### Scenario: Several posts, one of them short

- **WHEN** `post show --post demo,nope` runs and no post is called `nope`
- **THEN** `demo`'s result is under `2026-12-08-demo`
- **AND** `nope` fails on its own with `not-found`

#### Scenario: The spending of a post that's gone

- **WHEN** the ledger has charges for `demo`, no post folder has that name, and `budget show --post demo` runs beside `2026-12-08-demo`
- **THEN** it shows what `demo` spent

#### Scenario: The source of a fork

- **WHEN** `post fork --from demo --post other` runs
- **THEN** the new post is forked from `2026-12-08-demo`

### Requirement: Spending, removing and deciding SHALL need the full slug

A run confirmed with `--yes`, a command that removes files or slides, `post publish`, and a command that records the user's decision SHALL refuse a slug without its date before any post runs, changing nothing: with `usage`, or `needs-approval` for a decision. The fix and `nextSteps` SHALL give the command with every slug in full: a paid one as its dry run, a decision by `user`.

#### Scenario: A real paid run

- **WHEN** `image generate --post demo --yes` runs and only `2026-12-08-demo` has that name
- **THEN** it exits 2 and spends nothing
- **AND** its first step is `image generate --post 2026-12-08-demo --dry-run`

#### Scenario: A dry run

- **WHEN** `image generate --post demo --dry-run` runs
- **THEN** it gives the estimate
- **AND** the real run in its next steps has the full slug

#### Scenario: A run that costs nothing

- **WHEN** `image generate --post demo` runs without `--yes` and every request is already paid for
- **THEN** it runs for real, as with the full slug

#### Scenario: Transcribing

- **WHEN** `audio transcribe --post demo` runs, which needs no `--yes`
- **THEN** it transcribes `2026-12-08-demo`

#### Scenario: Several posts

- **WHEN** `post archive --post demo,2026-12-09-other` runs
- **THEN** it exits 2 and archives neither
- **AND** the fix is `post archive --post 2026-12-08-demo,2026-12-09-other`

#### Scenario: Archiving

- **WHEN** `post_archive` is called with `{ post: "demo" }`
- **THEN** it fails with `usage` and the post isn't archived
- **AND** its first step is `post_archive` with `{ post: "2026-12-08-demo" }`

#### Scenario: A decision

- **WHEN** `script approve --post demo` runs
- **THEN** it exits 3 with `needs-approval`, without asking the user
- **AND** its step is `shorts-studio script approve --post 2026-12-08-demo`, by `user`

#### Scenario: Publishing

- **WHEN** `post publish --post demo --platform tiktok --url https://example.com/1` runs
- **THEN** it exits 2 and records nothing

#### Scenario: One post's value on several posts

- **WHEN** `post publish --post demo,2026-12-09-other --platform tiktok --url https://example.com/1` runs
- **THEN** it exits 2, saying `--url` is one post's
- **AND** it gives no command that would be refused again

### Requirement: Replacing what a post holds SHALL need the full slug

A command that would replace a post's audio, script, slides, final video or CapCut export, or drop its beats' prompts (`beat plan --force`), SHALL refuse a slug without its date with `usage`, changing nothing. The error SHALL say which post it is and what it already has, and give the command with the full slug. A post that has none of it yet SHALL take the short name, and so SHALL commands that change a part, keep the earlier version, or make a file again.

#### Scenario: After a create that failed

- **WHEN** `2026-12-07-demo` has audio, `post create --post demo` fails, and `source import --post demo --file new.m4a --origin mine --kind speech` runs
- **THEN** it exits 2, and the older post's audio stays
- **AND** the message says `demo` is `2026-12-07-demo` and that it already has audio

#### Scenario: The first script

- **WHEN** `post create --post demo` made `2026-12-08-demo` and `script set --post demo --text "A story."` runs
- **THEN** the script is saved in `2026-12-08-demo`

#### Scenario: A second script

- **WHEN** `script set --post demo --text "Another story."` runs after it
- **THEN** it exits 2, and its step is the same command with `2026-12-08-demo`

#### Scenario: A link into a post with audio

- **WHEN** `source download --url https://example.com/reel/1/ --post demo` runs and `2026-12-08-demo` has audio
- **THEN** it exits 2 and downloads nothing

#### Scenario: A part of a post

- **WHEN** `beat set --post demo --beat 0 --prompt "a red door"` runs and that beat has a prompt
- **THEN** the beat's prompt changes

### Requirement: Asking for a confirmation SHALL give the command to confirm

A `needs-confirmation` error SHALL give, in its fix, the whole command to run once the user has seen the estimate, with `--yes` and every post's full slug, whatever names were typed. A run on several posts SHALL give one command for all of them, also in `nextSteps`. Running that command as given SHALL NOT be refused for its names.

#### Scenario: One post by its short name

- **WHEN** `image generate --post demo` runs without `--yes` and would spend
- **THEN** it exits 3, and its fix ends with `image generate --post 2026-12-08-demo --yes`

#### Scenario: Several posts

- **WHEN** `image generate --post demo,other` runs without `--yes` and both would spend
- **THEN** its fix and its first step are `image generate --post 2026-12-08-demo,2026-12-08-other --yes`

### Requirement: The output SHALL say which post a short name meant

When a slug without its date named a post, the CLI SHALL say on stderr which post it is, and an MCP result, or error, SHALL carry a text line after its JSON that says so.

#### Scenario: On the CLI

- **WHEN** `post show --post demo --json` runs
- **THEN** stderr says `demo` is `2026-12-08-demo`
- **AND** stdout holds one object, whose `post` is `2026-12-08-demo`

#### Scenario: Over MCP

- **WHEN** a client calls `post_show` with `{ post: "demo" }`
- **THEN** the result's structured content is the same as with the full slug
- **AND** a text after it says `demo` is `2026-12-08-demo`

#### Scenario: An error over MCP

- **WHEN** a client calls `source_import` with `{ post: "demo", file: "nope.m4a", origin: "mine", kind: "speech" }` and that file isn't there
- **THEN** the error is about the file
- **AND** a text after it says `demo` is `2026-12-08-demo`

#### Scenario: The full slug

- **WHEN** a command is given the full slug
- **THEN** no such line is printed or added

### Requirement: Creating a post SHALL say its slug got a date

When `post create` or `post fork` puts today's date in front of the name it was given, its result SHALL say so, give the full slug, and say whether later commands can leave the date out: only while no other post has the same name, and not to spend, publish, archive, decide or replace what the post holds.

#### Scenario: A new name

- **WHEN** `post create --post demo` runs and no other post is called `demo`
- **THEN** the result says today's date went in front, that `demo` works while no other post has that name, and that spending, publishing, archiving, deciding and replacing what the post holds need the full slug

#### Scenario: A name used before

- **WHEN** `post create --post demo` runs and `2026-12-07-demo` exists
- **THEN** the result names `2026-12-07-demo` and says later commands need the full slug

#### Scenario: A name with its own date

- **WHEN** `post create --post 2026-12-01-advent` runs
- **THEN** the result says nothing about a date

### Requirement: Waiting for a post SHALL need the post to exist

`review wait --post` SHALL fail with `not-found`, as any command on a post does, when no post has that name, instead of waiting for it.

#### Scenario: A name no post has

- **WHEN** `review wait --post nope` runs
- **THEN** it fails with `not-found` at once

### Requirement: A post with no audio SHALL offer a link's audio

The first step of a post with neither audio nor script SHALL be `source import`. For a link to a reel or TikTok, its note SHALL have the agent first ask what the person liked, and say how to get its very sound: a file they saved, or, for a storyteller, adding it in the app when posting. The note SHALL NOT name `source download`.

#### Scenario: Right after creating a post

- **WHEN** `post create --post demo` runs
- **THEN** its first step is the tool `source_import`
- **AND** that step's note says to first ask what they liked, and names no terminal command

### Requirement: A link given as a file SHALL be refused as a link

`source import`, `clip import`, `image import` and `post finalize`, given an `http` or `https` link as their file, SHALL refuse with `usage`, saying it's a link, and SHALL NOT look for it as a path. `source import`'s description SHALL say it takes a file, not a link.

#### Scenario: A reel's link over MCP

- **WHEN** a client calls `source_import` with `{ post: "demo", file: "https://example.com/reel/1/", origin: "others", kind: "speech" }`
- **THEN** it fails with `usage`
- **AND** its first step, by `user`, asks what they liked, and no step names `source download`

#### Scenario: A link where a video goes

- **WHEN** `clip import --file https://example.com/reel/1/` runs
- **THEN** it exits 2, saying it's a link and to save it as a file first

### Requirement: Post history SHALL show the look each image was made in

`post history` SHALL give, for each attempt that recorded them, its world, the styles added to its prompt (its world's, then the brand's) and the avoid list its model was sent.

#### Scenario: Making a deleted world again

- **WHEN** a beat's image was made in the world `dream`, the brand has a style of its own, and `post history` runs after the world is deleted
- **THEN** the attempt has `world: "dream"` and a `style` that starts with dream's and ends with the brand's
- **AND** it has dream's avoid list when its model was sent it

### Requirement: A command for the user SHALL be whole

A command the user types SHALL start with the program's name, `shorts-studio`: in a `user` step's `cli`, in a fix, on the review page and in the skills the server publishes. Pasted into a terminal as given, it SHALL run no other program. An agent's step SHALL keep naming the command alone, beside its tool. A command that has an MCP tool SHALL never be a `user` step's: where the choice is the user's, a step SHALL ask them, and the agent's step SHALL say it runs only once they chose.

#### Scenario: Approving a script

- **WHEN** `image generate` is refused because the script isn't approved
- **THEN** its fix and the user's step both give `shorts-studio script approve --post <slug>`

#### Scenario: Enrolling a passkey

- **WHEN** the review page says no passkey is enrolled
- **THEN** it gives `shorts-studio review passkey add`

#### Scenario: A skill's command for the user

- **WHEN** a client reads a published skill that has the user approve, review or pick in their terminal
- **THEN** the command there starts with `shorts-studio`

#### Scenario: Shorter music

- **WHEN** music already paid for runs past a platform's limit
- **THEN** its fix is the tool `audio_music` with `dryRun: true`, by `agent`, with a note to ask the user first

### Requirement: A look over MCP SHALL come back small and named

A look's picture SHALL come back over MCP as a copy at most 1024 pixels on its long side, and the file the result names SHALL stay as the model sent it. Each picture SHALL follow a text that says what it shows: its world, and its scene for a sample. When a copy can't be made, a text in its place SHALL say so and name the file.

#### Scenario: A 2K look

- **WHEN** `world_sample` draws a 1536×2752 picture
- **THEN** the picture in the result is 1024 pixels tall, and the file in `samples` is unchanged

#### Scenario: A picture that can't be read

- **WHEN** one of two looks isn't a whole picture
- **THEN** the call succeeds with its JSON, a text that names the look without a picture, and the other look after its name

### Requirement: A flagged look SHALL say so

When the provider's safety checker flagged a look, its row (`flagged`) and its picture's text SHALL say so, for a sample and an offer. An offer's text SHALL also say it can't be picked.

#### Scenario: A flagged look

- **WHEN** the safety checker flagged daylight's picture in a `world_offer`
- **THEN** its row has `flagged: true`, and the text before its picture says it can't be picked, when offered again too

### Requirement: One result's looks SHALL share a limit

The looks of one result SHALL take at most 120,000 characters together, as base64. When they'd take more, every copy SHALL be made smaller, to the same size, down to 384 pixels on the long side. Those that still don't fit SHALL be left out, and a text SHALL name each with its file.

#### Scenario: Several detailed looks

- **WHEN** two looks fit one at a time at 1024 pixels, but not together
- **THEN** both come back, at the same smaller size

#### Scenario: Too many looks

- **WHEN** four or more looks don't all fit even at 384 pixels
- **THEN** the result holds those that fit, and a text names the others with their files

### Requirement: One world's looks SHALL always be shown

Up to three looks, as many as one world's scenes or one offer, SHALL never be left out for their size, so they can be compared in one result: they SHALL be made smaller still, down to 128 pixels on the long side.

#### Scenario: One world's detailed scenes

- **WHEN** a client samples one world with three scenes, and one look alone is over the limit at 384 pixels
- **THEN** all three come back, smaller

### Requirement: Sampling again SHALL show what's kept

`world sample` SHALL return one picture for every scene it plans: the newest that shows the scene as its world is now, a reroll's too, at no cost when it's kept. When every scene is drawn already, its dry run's first step SHALL be the run that shows them, and drawing them again SHALL come after it, marked `or`.

#### Scenario: One world more

- **WHEN** `daylight` was sampled and `world sample --name daylight,dream` runs
- **THEN** only dream's scenes are drawn and paid for
- **AND** the result names both worlds' pictures

#### Scenario: Everything drawn

- **WHEN** a client calls `world_sample` without `yes` for worlds whose scenes are all drawn
- **THEN** it gets their pictures, and nothing is reserved or sent

#### Scenario: After a failure

- **WHEN** a run paid for daylight's scenes and then failed on dream's, and it's run again
- **THEN** daylight's pictures come back without a new request

### Requirement: A sample SHALL show its world as it is now

`world sample` SHALL fetch and keep a picture paid for before its world changed, and SHALL NOT return it. A scene whose kept picture is gone SHALL be planned as one to draw. When a run fails after fetching pictures, the error SHALL say they're kept and come back at no cost.

#### Scenario: A style changed while a request waited

- **WHEN** daylight's picture was paid for but not fetched, its style changed, and it's sampled again
- **THEN** both pictures are fetched and kept
- **AND** the result has one picture for the scene, in the new style

#### Scenario: A kept picture is gone

- **WHEN** a kept picture's file was deleted, and `world sample --dry-run` runs
- **THEN** it estimates drawing that scene again, and its first step is the real run, with `yes`

### Requirement: Offering looks again SHALL show them

When every look of `world offer` is drawn already, its dry run's first step SHALL be the run that shows them, at no cost, before the user's pick. A look whose picture is gone SHALL be planned as one to draw.

#### Scenario: All looks drawn

- **WHEN** `world offer --dry-run` runs for worlds whose looks are all drawn
- **THEN** its first step is the tool `world_offer` for the same worlds, without `yes`

### Requirement: A path SHALL take the home folder's short form

A path to a file or folder that starts with `~/`, or is `~` alone, SHALL be read from the user's home folder, since no shell expands it over MCP. A `~` anywhere else SHALL stay as it is.

#### Scenario: A file in Downloads

- **WHEN** a client calls `source_import` with `file: "~/Downloads/talk.m4a"`
- **THEN** it reads `Downloads/talk.m4a` in the home folder

#### Scenario: Nothing there

- **WHEN** that file doesn't exist
- **THEN** the error names its full path in the home folder

### Requirement: Voice search SHALL say a voice's gender

`voice search` SHALL list the gender the library gives a voice first among its `tags`, in the library's own word, and leave it out when the library gives none.

#### Scenario: A woman's voice

- **WHEN** the library answers with a voice whose gender is `female`
- **THEN** `voice search` lists `female` first in that voice's `tags`

### Requirement: A misspelt post name SHALL suggest the closest one

When no post is the name given with a date in front, `not-found` SHALL suggest up to three posts with the closest name, dates aside: nearest in days to a date given, else newest first. Its first steps SHALL show them, and say each is a guess to check before changing anything. `post list` SHALL come after it, marked `or`. No command SHALL run on the guess, nor any step but `post show` name it.

#### Scenario: A typo in the name

- **WHEN** a client calls `post_show` with `{ post: "grandmas-bakrey" }` and the closest post is `2026-11-08-grandmas-bakery`
- **THEN** it fails with `not-found`, asking whether that post was meant
- **AND** its first step is `post_show` with `{ post: "2026-11-08-grandmas-bakery" }`

#### Scenario: A typo in the date

- **WHEN** `post show --post 2026-11-09-demo` runs, and `2026-11-08-demo` and `2026-10-01-demo` exist
- **THEN** its first step shows `2026-11-08-demo`, and the next one `2026-10-01-demo`

#### Scenario: A command that changes a post

- **WHEN** `post_archive` or `beat_set` is called with a misspelt name
- **THEN** it fails with `not-found`, no post changes, and its first step is `post_show`

#### Scenario: Two posts with the closest name

- **WHEN** the closest name is that of posts from two days, and the name was given without a date
- **THEN** both are suggested, newest first

#### Scenario: Names equally close

- **WHEN** `post show --post tip-3` runs, and posts named `tip-1`, `tip-2` and `tip-4` exist
- **THEN** all three are suggested, then `post list`

### Requirement: A post's name SHALL be understood as people write it

When a post that must exist is given a name that can't be one, such as "Grandmas Bakery", the answer SHALL be `not-found`, with posts suggested as for a misspelt name. Only for that guess, the name SHALL be read in lower case, without accents and apostrophes, and with dashes for spaces and other signs. Even an exact match SHALL be a guess. With nothing left to compare, the only step SHALL be `post list`. The name given SHALL never be looked up on disk.

#### Scenario: A name with capitals and spaces

- **WHEN** a client calls `post_archive` with `{ post: "Grandmas Bakery" }`, and `2026-11-08-grandmas-bakery` exists
- **THEN** it fails with `not-found` and no post changes
- **AND** its steps are `post_show` with `{ post: "2026-11-08-grandmas-bakery" }`, as a guess, then `post_list`

#### Scenario: Nothing to compare

- **WHEN** `post_show` is called with `{ post: "日本語" }`
- **THEN** it fails with `not-found`, and its only step is `post_list`

#### Scenario: A path

- **WHEN** `post_show` is called with `{ post: "../x" }`
- **THEN** it fails with `not-found`, and nothing outside the posts folder is read

#### Scenario: A new post

- **WHEN** `post create --post "My Post"` runs
- **THEN** it fails with `usage`, saying to use lowercase letters, digits and dashes

### Requirement: The server SHALL say to ask which post is meant

The server's instructions SHALL say that, when the user could mean several posts, the agent asks which one before it changes any.

#### Scenario: Two posts and "change the look"

- **WHEN** a client reads the server's instructions
- **THEN** they say to ask which post before changing any, when several could be meant

### Requirement: The server SHALL say what a yes covers

The server's instructions SHALL say that, for a post's images, voice-over and music, an estimate shown before the user approved the script isn't their yes, and is shown again before a call with `yes: true`. They SHALL leave out the looks tried before the approval.

#### Scenario: An estimate from before the approval

- **WHEN** the user said yes to an estimate for the post's images, and approved the script after it
- **THEN** the instructions tell the agent to show the estimate again before it calls `image_generate` with `yes: true`

#### Scenario: Looks paid for before the approval

- **WHEN** the script isn't approved, and the user says yes to the estimate of `world_offer`
- **THEN** that yes counts: the agent calls `world_offer` with `yes: true`, and the looks are drawn

### Requirement: The approval SHALL come with its price

When the user's approval of the script is the next step, `post show`, `script set`, `beat set`, `post fork` and `review wait` SHALL say in that step's note what can be priced now, what is priced later, and whether it could be paid now, and SHALL give it as data. When it couldn't, what clears the way SHALL come before the approval. Working it out SHALL send nothing and reserve nothing, and SHALL succeed without a key. No other command SHALL work it out.

#### Scenario: A post with its prompts written

- **WHEN** `beat set` writes the last prompt of a post with 10 beats and an unapproved script
- **THEN** the approval step's note says 10 pictures and about $0.75

#### Scenario: A story an AI voice will read

- **WHEN** the script names a voice and the voice-over isn't made
- **THEN** `post show` gives the voice-over's price, the price of a minute of transcription and the price of one picture
- **AND** it says the number of pictures is known once the audio is there

#### Scenario: A storyteller's script before any look

- **WHEN** a storyteller's script names a voice and the voice-over isn't made
- **THEN** `post show` gives the price of each look to draw, 2 or 3 of them
- **AND** it says that the look they pick may change the price of a picture

#### Scenario: An image the safety checker flagged

- **WHEN** beat 0's image was flagged and the script then changes
- **THEN** the note gives the price of a new image for beat 0 as one to pay later

#### Scenario: Music added after the voice-over

- **WHEN** a `music:` line is added to a script whose voice-over is made
- **THEN** the note still counts the images of its beats, and gives the price of the music

#### Scenario: Music for the whole post

- **WHEN** the script asks only for music and the post has no audio
- **THEN** the note gives the price of 30 s of music and says the user chooses how long

#### Scenario: Nothing left to pay

- **WHEN** every beat already has an image of the user's
- **THEN** the note says approving leads to no cost

#### Scenario: A script the user will record

- **WHEN** the script names no voice and no music, and the post has no audio
- **THEN** the note gives the price of a minute of transcription and of one picture, and never says there's no cost

#### Scenario: A look not picked yet, or a finished post

- **WHEN** a storyteller's opening beat has its prompt but no image and no look picked, or the post is final, posted or archived
- **THEN** `post show` gives no price

#### Scenario: A storyteller with no look left to pick

- **WHEN** a storyteller picked no look, but the opening beat already has an image or the post is a fork
- **THEN** the approval is the next step, with its price

#### Scenario: Past a cap

- **WHEN** the price is more than is left of a cap
- **THEN** the note says so and names the cap
- **AND** the first step is the user's decision about the cap, and the approval comes after it

#### Scenario: A fork, and a wait on the review page

- **WHEN** `post fork` makes a post whose pictures aren't all there, or `review wait` gives a post whose script changed since its approval
- **THEN** its approval step says the price

#### Scenario: Looks offered before the approval

- **WHEN** `world offer` draws looks for a post whose next step is the approval
- **THEN** its steps are those for the user's pick, then `post show`, which says the price in the look they picked

### Requirement: A price that can't be worked out SHALL NOT stop a post

When the price can't be worked out, whatever went wrong, the command SHALL give its result and next steps all the same, with what's wrong and its fix in place of the price. The fix SHALL come before the approval as steps, the agent's own where it can take them, and the approval's note SHALL say to ask for it once the price is known.

#### Scenario: A model that takes no pictures

- **WHEN** an unapproved post's beats name a character and the image model takes no reference pictures
- **THEN** `post show` succeeds and says why there's no price, naming the models that take them

#### Scenario: A voice the brand doesn't have

- **WHEN** `script set` saves a script whose voice isn't in the brand
- **THEN** its steps are finding a voice, saving it under that name, then the approval

### Requirement: A pasted link SHALL start something new

When `source import` refuses a link, its first step SHALL be the user's: say what they liked, and whether the video is their own. The second SHALL be `script set`, for something new, or `post create` when the post has a script or audio. As another way, a third SHALL be `source import` of the file they saved, with the origin and kind given; for a storyteller, its note SHALL offer that only for their own video.

#### Scenario: A link for a post that has a script

- **WHEN** `source import` gets a link for a post with a script
- **THEN** its second step is the tool `post_create`, and no step sets a script

#### Scenario: A storyteller's post

- **WHEN** `source import` gets a link for a storyteller's post
- **THEN** the note of its `source_import` step says that someone else's sound would stay in the finished video

### Requirement: The download command for a pasted link SHALL be given only on the CLI

On the CLI, the last step for a refused link SHALL be the user's `source download` command, with that link, the post's full slug, and the origin and kind given. Over MCP neither the steps nor the fix SHALL name that command.

#### Scenario: A reel's link in a terminal

- **WHEN** `source import --post demo --file https://example.com/reel/1/ --origin others --kind speech` runs
- **THEN** its last step, by `user`, is `shorts-studio source download --url https://example.com/reel/1/ --post 2026-12-08-demo --origin others --kind speech`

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

### Requirement: A run stopped by a changed picture or voice SHALL send the user to the page

When a run needs the script approved again because a picture or a voice changed, its next steps SHALL be `review_serve` with the post, for the agent, then `script approve` in the user's own terminal as the other way. Where the page can't confirm, or the post's video is final, only the terminal's step SHALL be there. A dry run that prices such a post SHALL give the same steps. The fix SHALL ask for the user's approval, never say that the agent may give it.

#### Scenario: On a Mac, over MCP

- **WHEN** `image_generate` refuses since a world's picture is new, on a Mac that can ask its owner
- **THEN** its first step is `review_serve` with the post, and the second is the user's terminal command, marked `or`

#### Scenario: A picture to upload to Midjourney is gone

- **WHEN** `image_export` finds an approved picture missing, on a Mac that can ask its owner
- **THEN** it says to restore it or approve again, and gives the same two steps

#### Scenario: Nothing can confirm on the page

- **WHEN** `audio voice` refuses since the voice changed, with no passkey, on a computer that can't ask
- **THEN** its only step is the user's `script approve`

### Requirement: A try in a world the post doesn't use SHALL NOT ask for an approval

An approval covers only the pictures of worlds that the post's beats are in. A try in another world with pictures SHALL say so and offer to move a beat there, with no step to approve.

#### Scenario: A try in a world the post doesn't use

- **WHEN** `image_generate` with `try` names a world that has pictures and that no beat is in
- **THEN** it refuses, says approving the script can't cover that world, and its step is `beat_set`

### Requirement: A decision in the terminal SHALL be recorded only on what the user was asked about

When what a decision is about changes while the terminal asks, `script approve`, `post review`, `carousel review`, `attempt pick` and `world pick` SHALL record nothing and fail with `stale`, saying what changed, what to look at and the command to decide again. A post archived meanwhile SHALL be refused too. A change to anything else, such as a note or the copy, SHALL NOT stop the decision.

#### Scenario: A prompt changes while the script's approval is asked

- **WHEN** the user runs `script approve`, the agent changes beat 3's prompt, and the user then says yes
- **THEN** nothing is approved, and it exits 1 with `stale`
- **AND** it says that the prompt of beat 3 changed, and where to read the script as it is now

#### Scenario: A picture or a voice changes while the script's approval is asked

- **WHEN** a character or a world of the post gets another picture, or a voice the script names changes in its brand, before the user says yes
- **THEN** nothing is approved, and it names that character, world or voice

#### Scenario: A change from before the question

- **WHEN** beat 1's prompt changed after the last approval, and beat 3's changes while the user is asked to approve again
- **THEN** the refusal names beat 3 only

#### Scenario: The draft is rendered again while the terminal asks

- **WHEN** the user runs `post review --decision approve`, the agent renders the draft again, and the user then says yes
- **THEN** nothing is recorded, and it exits 1 with `stale`
- **AND** it says to watch the new draft, then decide again

#### Scenario: The new draft isn't recorded yet

- **WHEN** a render has put its video in place of the draft, but not recorded it, and the user says yes
- **THEN** nothing is recorded, and it exits 1 with `stale`

#### Scenario: Notes typed with the command

- **WHEN** `post review` or `carousel review` is refused this way, and the user typed notes with it
- **THEN** it says they weren't kept

#### Scenario: A note arrives while the terminal asks

- **WHEN** a note is taken on the review page while `post review` asks, and the user says yes
- **THEN** the decision is recorded, and the note waits for the next review

#### Scenario: A marked beat is cut again

- **WHEN** the user runs `post review --decision fix --animate 1` and beat 1 is cut again before they say yes
- **THEN** nothing is recorded and no beat is marked

#### Scenario: A slide's picture changes

- **WHEN** a slide's picture on disk changes while `carousel review` asks
- **THEN** nothing is recorded, and it exits 1 with `stale`

#### Scenario: Another image arrives

- **WHEN** the user runs `attempt pick` and the beat gets another image before they say yes
- **THEN** the picked attempt is the beat's image, and the other stays in the post's history

#### Scenario: The picked image no longer fits its beat

- **WHEN** the attempt's beat is gone, or has another prompt, before the user says yes to `attempt pick`
- **THEN** it exits 1 with `conflict` and says why, instead of asking for the same pick again

### Requirement: A draft SHALL be reviewed only while its video is the one recorded

`post review` SHALL refuse, with `stale`, a draft whose video on disk isn't the one the post records: before it asks the user, and again before it records.

#### Scenario: A render was stopped before it recorded its video

- **WHEN** the draft's video on disk isn't the one recorded, and the user runs `post review`
- **THEN** it exits 1 with `stale` without asking them
- **AND** it says to wait for the render, or run `draft render --force` if none is running, then decide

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

### Requirement: The terminal SHALL approve only the saved script

`script approve` SHALL refuse with `stale`, and record nothing, when the post's script file isn't the saved text or can't be read: before it asks the user, and again before it records. Its steps SHALL save the script first, then ask the user to approve it.

#### Scenario: The file was edited since it was saved

- **WHEN** script.md is edited by hand and the user runs `script approve`
- **THEN** it exits 1 with `stale` without asking them
- **AND** its steps are `script_set` with that file, then those that ask for the approval, on the review page first where that can confirm

#### Scenario: The file is edited while the terminal asks

- **WHEN** script.md is edited after the question opens, and the user says yes
- **THEN** nothing is recorded, and it exits 1 with `stale`

### Requirement: A script that can't be approved SHALL be refused before the question

`script approve` SHALL refuse a post with no script, an archived post, and a script whose characters' or worlds' pictures can't be approved, without asking the user.

#### Scenario: A character without pictures

- **WHEN** a beat names a character who has no pictures, and the user runs `script approve`
- **THEN** it exits 2 with `usage` without asking them

#### Scenario: One of several posts has no script

- **WHEN** the user runs `script approve` on three posts and the first has no script
- **THEN** the first fails with `not-found`, and they are asked once about the others

### Requirement: A decision SHALL be asked for on the review page first

When an answer or a refusal asks for a script's approval, a draft's review, a slide review or a look's pick, its steps SHALL be `review_serve` with the post, by `agent`, then the user's terminal command, marked `or`. Where the page can't take or can't confirm it, only the terminal's step SHALL be there. A refusal's fix SHALL say the same, and SHALL ask for the user's decision, never say that the agent may make it.

#### Scenario: A first approval

- **WHEN** `post_show` runs on a post whose script waits, on a Mac that can ask its owner
- **THEN** its first step is `review_serve` with the post, and the second is `shorts-studio script approve --post <slug>`, by `user`, marked `or`

#### Scenario: A paid run before the approval

- **WHEN** `image_generate`, `audio_voice` or `audio_music` refuses since the script isn't approved, and a passkey is enrolled
- **THEN** it gives the same two steps, and its fix names the page before the terminal

#### Scenario: No script yet

- **WHEN** one of those runs is tried on a post with no script
- **THEN** its only step is `script_set`, and nobody is asked to approve anything

#### Scenario: A draft to review

- **WHEN** `draft_render` ends, or `capcut_export` refuses a draft nobody reviewed, where the page can confirm
- **THEN** the steps are `review_serve` with the post, or the user's `post review`, whose note names the file to watch

#### Scenario: Slides beside a final video

- **WHEN** a post's video is final and its TikTok slides wait for a review, where the page can confirm
- **THEN** the slides' steps are `review_serve`, or the user's `carousel review` with the render's id

#### Scenario: A look to pick

- **WHEN** `world_offer` showed looks and none was picked, where the page can confirm
- **THEN** the steps are `review_serve`, or the user's `world pick`, and the first says what a pick undoes

#### Scenario: Another look, once one was picked

- **WHEN** looks are offered for a post whose look was picked already
- **THEN** the only step to pick is the user's `world pick`, since the page lists none

#### Scenario: A script changed after the video is final

- **WHEN** a picture the script was approved with changed, and the post's video is final
- **THEN** the only step to approve is the user's `script approve`

#### Scenario: Nothing can confirm on the page

- **WHEN** there's no passkey and the computer can't ask its owner, or `review.pageDecisions` is off
- **THEN** the only step is the user's terminal command, and the page isn't named

### Requirement: A script edited by hand SHALL be saved before its approval

While `script.md` isn't the text the post saved, the steps that ask for the script's approval SHALL start with the one that saves it, once, since neither the review page nor the terminal approves any other text.

#### Scenario: An edit in a text editor

- **WHEN** the user changed `script.md` in an editor and `post_show` runs on the post, whose script waits
- **THEN** the first step is `script_set` with that file, and the page's step comes after it

### Requirement: The page SHALL NOT be named over SSH

When shorts-studio runs in an SSH session, the steps that ask for a decision SHALL name only the user's terminal, also with a passkey enrolled: the page's address opens only on the machine that serves it.

#### Scenario: From a phone

- **WHEN** `post show` runs over SSH on a post whose draft waits, on a machine with a passkey
- **THEN** the step is the user's `post review`, in their own terminal

### Requirement: A step SHALL say which decision it asks for

A step that asks for one of the user's decisions SHALL carry it as `decision`, the command that records it, such as `script approve`. The page's step and the terminal's SHALL carry the same one. What belongs to one decision, such as the price of a script's approval, SHALL go only with it.

#### Scenario: A draft's review on the page

- **WHEN** a step sends the user to the page to review a draft
- **THEN** its `decision` is `post review`
- **AND** its note says nothing of a price or of approving a script

#### Scenario: A script's approval on the page

- **WHEN** `post show` asks for a script's approval where the page can confirm
- **THEN** the price is in the first step's note, and the terminal's doesn't repeat it

### Requirement: Post history SHALL say how to pick another image

`post history` SHALL give `pickSteps`, the steps by which the user picks another attempt. The review page SHALL come first while it lists an image nobody judged or a look on offer and can confirm; the terminal's command SHALL follow. Clips, voice-overs, music and images judged before SHALL name only the terminal.

#### Scenario: Two tries of a beat

- **WHEN** beat 1 has two tries nobody judged, where the page can confirm
- **THEN** the first step is `review_serve` with the post, and the next is the user's `attempt pick`

#### Scenario: Another voice-over

- **WHEN** the post's only other attempt is a voice-over
- **THEN** the only step is the user's `attempt pick`

### Requirement: The server SHALL say how to ask for a decision

The server's instructions SHALL say that no tool makes the user's decisions, that a `review_serve` step means to send the user its address and follow its next step until they decided, and that a step marked `or` is another way to do the one before.

#### Scenario: Someone with no terminal

- **WHEN** a client reads the instructions and then gets a `review_serve` step with a terminal command after it
- **THEN** they tell it to send the page's address, and to give the command only if the user prefers it

### Requirement: Everyday calls SHALL run without a question

On OpenCode 2.x, an agent's everyday calls SHALL run without asking, also when the client asks before every call, and a call that is hard to undo SHALL ask. Paid steps and releases SHALL still ask, and the user's decisions SHALL still be refused. A model that looks again SHALL only add questions, and nothing SHALL be sent to it without a login of the user's.

#### Scenario: Everyday work in T3 Code's Auto

- **WHEN** an agent runs `pnpm test` in T3 Code's Auto
- **THEN** it runs, and nobody is asked

#### Scenario: Hard to undo

- **WHEN** an agent runs `git push origin main`
- **THEN** the user is asked before it runs

#### Scenario: A paid step written another way

- **WHEN** an agent runs `bin/shorts-studio image  generate` in T3 Code's Auto
- **THEN** the user is asked before it runs

#### Scenario: One of the user's decisions

- **WHEN** an agent runs `shorts-studio script approve` in T3 Code's Auto
- **THEN** OpenCode refuses the call, and nobody is asked

### Requirement: `post publish` SHALL know which one was posted

`post publish` SHALL take `--what video|carousel`, and say in its result which it recorded. Without it, a post that is only a carousel SHALL mean the carousel. When a post with a video side has that platform's carousel recorded, or its last review there approved it, it SHALL fail with `usage`, recording nothing, and ask the user which one they posted. Otherwise it SHALL mean the video. What can't be posted there, or isn't in the post, SHALL fail with `usage`.

#### Scenario: Only a carousel

- **WHEN** `post publish --platform instagram --url <url>` runs on a carousel-only post whose Instagram slides are approved
- **THEN** the carousel is recorded on instagram, and the result says so

#### Scenario: Both could be meant

- **WHEN** it runs on a post with a final video and approved Instagram slides
- **THEN** it fails with `usage`, and its steps are the user's question, then `post_publish` with `what: "carousel"`, or with `what: "video"`

#### Scenario: The video isn't ready

- **WHEN** it runs on a post whose draft waits for review and whose Instagram slides are approved
- **THEN** it fails with `usage`, and the only call it gives is the one with `what: "carousel"`

#### Scenario: A slide changed since the upload

- **WHEN** it runs on a post with an approved draft whose Instagram slides were approved and then changed
- **THEN** it asks which one, and the address isn't recorded as the video's

#### Scenario: Another platform

- **WHEN** `post publish --platform youtube --url <url>` runs on a post with a final video and approved Instagram slides
- **THEN** the video is recorded on youtube, as before

#### Scenario: A carousel on YouTube

- **WHEN** `post publish --what carousel --platform youtube` runs
- **THEN** it fails with `usage`, naming instagram and tiktok

#### Scenario: A video that isn't there

- **WHEN** `post publish --what video` runs on a carousel-only post
- **THEN** it fails with `usage`, and its step is the call for the carousel

### Requirement: Recording slides that aren't approved SHALL go to who acts next

`post publish` of a carousel whose slides aren't approved SHALL give that platform's own steps. It SHALL fail with `needs-approval` while the slides wait for the user's review or after they rejected them, and with `conflict` while the slides have to be rendered or fixed first. A post with no carousel for that platform SHALL be told how to make one.

#### Scenario: Waiting for the review

- **WHEN** the TikTok slides are rendered and not reviewed
- **THEN** it fails with `needs-approval`, and its first step leads to the review, on the page first where that can confirm

#### Scenario: Fixes asked

- **WHEN** the user's review asks for fixes, with a note on slide 3
- **THEN** it fails with `conflict`, and its steps hold the note

### Requirement: `post stats` SHALL know which one the numbers are for

`post stats` SHALL take `--what video|carousel`. Without it, the numbers SHALL go to the one recorded on that platform. When both are recorded there, it SHALL fail with `usage`, recording nothing, and ask which one the numbers are for.

#### Scenario: Both on instagram

- **WHEN** a post's video and carousel are both on instagram and `post stats --platform instagram --views 900` runs
- **THEN** it fails with `usage`, and its steps are the same call with each `what`

#### Scenario: Only the video is there

- **WHEN** only the video is recorded on tiktok and `post stats --platform tiktok --views 900` runs
- **THEN** the reading is the video's, as before

#### Scenario: A reel's numbers before the reel is recorded

- **WHEN** a post with a video has only its carousel recorded on tiktok, and `post stats --platform tiktok --views 900 --avg-watch-sec 4` runs
- **THEN** it fails with `conflict`, saves no views as the carousel's, and its step records the video there

### Requirement: The steps SHALL lead a carousel to its end

Once a platform's slides are approved, its steps SHALL be the user posting them, then `post_publish` with `what: "carousel"`. Once recorded, its step SHALL be `post_stats`, whatever happens to the slides. While slides are in progress, or approved and not recorded, no step SHALL offer archiving unless the user rejected the draft. Otherwise a posted carousel-only post's steps SHALL end with `post_archive`.

#### Scenario: Just approved

- **WHEN** `post show` runs on a carousel-only post whose TikTok slides were just approved
- **THEN** its steps are the user's, to post them from `carousel/tiktok/`, then `post_publish` with `platform: "tiktok"` and `what: "carousel"`

#### Scenario: One platform to go

- **WHEN** the carousel is recorded on instagram and the TikTok slides are approved
- **THEN** the steps hold `post_stats` for instagram and `post_publish` for tiktok, and no `post_archive`

#### Scenario: All recorded

- **WHEN** a carousel-only post is recorded on every platform its carousel is for
- **THEN** its steps are `post_stats` for each, then `post_archive`

#### Scenario: One posted, the other rejected

- **WHEN** the carousel is recorded on instagram and the user rejected the TikTok slides
- **THEN** the steps ask the user whether to rework or drop the TikTok slides, and end with `post_archive`

#### Scenario: A finished video beside approved slides

- **WHEN** the video is published and the approved Instagram slides aren't recorded
- **THEN** no step offers `post_archive`

### Requirement: A posted carousel SHALL NOT lead to a video nobody asked for

Once a carousel is recorded on every platform it's for, in a post with a script, audio or beats and no draft, the first step SHALL ask the user whether they want a video too, and the last SHALL be `post_archive`, only if they don't.

#### Scenario: A carousel of pictures made here

- **WHEN** the carousel is recorded on its only platform, in a post with an approved script, beats and no draft
- **THEN** the first step is the user's question, before any step towards a video
- **AND** the steps hold `post_stats` for the carousel, and end with `post_archive`

#### Scenario: The video has a draft

- **WHEN** the same post has a draft
- **THEN** its steps are the video's and the carousel's, and nobody is asked

### Requirement: The video's steps SHALL say they're the video's beside a carousel

In a post with a carousel, or a record of one, the video's `post_publish` and `post_stats` steps SHALL carry `what: "video"`. In any other post they SHALL stay as they are.

#### Scenario: A final video beside approved slides

- **WHEN** `post show` runs on a post with a final video and approved Instagram slides
- **THEN** its steps hold `post_publish` with `what: "video"`, and `post_publish` with `platform: "instagram"` and `what: "carousel"`

### Requirement: A platform the user won't post on SHALL be easy to drop

While a platform's slides are approved and not recorded, or still in progress once the carousel is recorded elsewhere, its steps SHALL include `carousel_remove` for that platform, only if the user won't post there.

#### Scenario: Only TikTok was wanted

- **WHEN** the carousel is for both platforms, is recorded on tiktok, and its Instagram slides were never rendered
- **THEN** the steps offer `carousel_remove` with `platform: "instagram"`
- **AND** after it, they end with `post_archive`

### Requirement: `post show` SHALL show where a carousel was posted

The text of `post show` SHALL print each platform a carousel was posted on, apart from the video's, with its address and its AI label: as recorded, or as not recorded when the decision may be needed. It SHALL say when the slides changed since they were posted.

#### Scenario: Changed since

- **WHEN** a carousel was recorded on instagram and slide 2's title changed since
- **THEN** `post show` prints its address, and says the slides changed since

### Requirement: A carousel SHALL have its own row in the report

A recorded carousel, and a post that is only a carousel, SHALL have a row with `what` as `carousel`, its number of slides, and only the carousel's addresses, labels and numbers. Every other row SHALL have `what` as `video`. When the report lists a post's two rows, only the video's SHALL have attempts and spend. Filters and sorting SHALL go by row. The Markdown table SHALL have `what` after the post, and CSV `what` and `slides` as its last columns.

#### Scenario: A reel and a carousel in one post

- **WHEN** `post report --published` lists a post whose video has 900 instagram views and whose carousel has 300
- **THEN** it has a `video` row with 900 and a `carousel` row with 300
- **AND** only the `video` row has the post's spend

#### Scenario: Only the carousel was posted

- **WHEN** `post report --published` lists a post whose carousel is recorded and whose video isn't
- **THEN** it has one row, the carousel's, with the post's spend

#### Scenario: Sorted by saves

- **WHEN** `post report --sort saves` runs over two videos and a carousel with the most saves
- **THEN** the carousel's row comes first

#### Scenario: A video's row

- **WHEN** a post has no carousel recorded
- **THEN** its row holds what it held before, and `what` is `video`

### Requirement: Notes SHALL carry a posted carousel

`note export` SHALL write, for each platform a carousel was posted on, its address as `<platform>-carousel`, and its AI label and latest numbers under names that start the same way. The video's properties SHALL keep their names.

#### Scenario: Both on instagram

- **WHEN** `note export` runs on a post whose video and carousel are both on instagram
- **THEN** the note has `instagram` and `instagram-carousel`, each with its own address
