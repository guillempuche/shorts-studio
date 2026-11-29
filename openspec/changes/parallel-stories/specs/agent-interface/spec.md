## ADDED Requirements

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

## MODIFIED Requirements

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

### Requirement: A busy lock SHALL name its holder and its file

When a post's or the ledger's lock stays busy, the error SHALL name the holding process, its host, its command, since when, and the lock file, and say the file is left over if that process isn't shorts-studio. A lock whose process started after the lock was taken, so that its number now belongs to another program, SHALL be taken over. A lock taken on another host SHALL NOT be judged by a process on this one.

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
