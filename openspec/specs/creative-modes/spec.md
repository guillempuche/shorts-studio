# creative-modes Specification

## Purpose

Lets each person work in the mode that fits them (storyteller, creator or explorer), changing the words they see and the defaults they get, never the approvals, caps or dry runs that keep spending and decisions theirs.

## Requirements

### Requirement: A person SHALL have one mode, creator unless set

`config.json` SHALL take `mode`, one of `storyteller`, `creator` or `explorer`. Without it the mode SHALL be `creator`, which behaves exactly as shorts-studio did before modes. Any other value SHALL fail `config check` and `doctor`, naming the three.

#### Scenario: No mode set

- **WHEN** `config.json` has no `mode` and `post show` runs
- **THEN** the post's mode is `creator` and the output is the same as before modes existed

#### Scenario: A misspelt mode

- **WHEN** `config.json` sets `mode` to `storytelling`
- **THEN** `config check` fails, naming `storyteller`, `creator` and `explorer`

### Requirement: A post SHALL keep the mode it was created with

`post create --mode <mode>` SHALL record that mode in `post.json`; without it the post SHALL record the person's mode at that moment. Every later command on the post SHALL use the recorded mode, whatever `config.json` says later. A post made before modes SHALL be `creator`.

#### Scenario: Playing for a day

- **WHEN** the person's mode is `creator` and `post create --post tryout --mode explorer` runs
- **THEN** `post show --post tryout` reports mode `explorer`, and other posts stay `creator`

#### Scenario: The person changes mode later

- **WHEN** a post was created in `storyteller` and `config.json` is then set to `creator`
- **THEN** that post stays `storyteller`

### Requirement: A mode SHALL never change approvals, caps or dry runs

In every mode, the same commands SHALL need the user's approval, the same spending caps SHALL apply, every spending command SHALL take `--dry-run` and need `--yes`, and decisions SHALL stay off MCP. A mode SHALL change only the words shown to people, the defaults named in these specs, and the next step suggested.

#### Scenario: Images in storyteller

- **WHEN** `image generate` runs on a storyteller post whose script isn't approved
- **THEN** it fails with `needs-approval` exactly as on a creator post

#### Scenario: Over the cap in explorer

- **WHEN** an explorer post's run would pass the daily cap
- **THEN** it stops before reserving, as in any other mode

### Requirement: Storyteller posts SHALL be described in plain words

For a storyteller post, the human-readable text of `post show` and the review page SHALL name story moments and motion in plain words (for example "opening" for `hook`, "slow zoom in" for `push-slow`). JSON field names and values SHALL stay the CLI's own in every mode; `post show --json` and `beat plan --json` SHALL add each beat's plain words in a `words` field, in every mode, so an agent speaks them without a copy of the table.

#### Scenario: The next step in plain words

- **WHEN** `post show` runs on a storyteller post waiting for images
- **THEN** its message speaks of "the opening" and "slow zoom in", and its `--json` output still has `"moment": "hook"` and `"motion": "push-slow"`, with the plain words beside them under `words`

### Requirement: The next step SHALL follow the post's mode

`post show`'s `next` SHALL suggest the step that mode works through. A storyteller post SHALL be pointed to offering looks until the user picked one, whatever world it got from its brand, unless it is a fork or its opening already has an image, and to finishing with its approved draft as the final video. A step that would spend SHALL be suggested as a dry run. A creator post SHALL follow today's loop. An explorer post SHALL be pointed to trying models before its draft.

#### Scenario: A new storyteller post with the brand's world

- **WHEN** a storyteller post got the brand's `defaultWorld`, has beats with prompts, and no look was picked
- **THEN** `post show`'s `next` is `world offer --dry-run` for that post

#### Scenario: A storyteller fork

- **WHEN** a storyteller post was forked from one whose look was picked
- **THEN** `post show`'s `next` doesn't offer looks

#### Scenario: A storyteller draft approved

- **WHEN** the user approved a storyteller post's draft
- **THEN** `post show`'s `next` is `post finalize` with the draft as `--file`, not CapCut

#### Scenario: An explorer post with images

- **WHEN** an explorer post's beats all have images, no beat has a try, and there is no draft
- **THEN** `post show`'s `next` is `image generate --try --dry-run` for that post
