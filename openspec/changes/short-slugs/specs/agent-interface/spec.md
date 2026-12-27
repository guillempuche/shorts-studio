# Spec Delta

## ADDED Requirements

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
- **AND** its step is `script approve --post 2026-12-08-demo`, by `user`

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

The first step of a post with neither audio nor script SHALL be `source import`, and its note SHALL name `source download --url <url> --post <slug>` for a reel or TikTok link, saying it runs in a terminal. The step's tool SHALL stay `source_import`, since downloads aren't on MCP.

#### Scenario: Right after creating a post

- **WHEN** `post create --post demo` runs
- **THEN** its first step is the tool `source_import`
- **AND** that step's note names `source download --url <url> --post 2026-12-08-demo`

### Requirement: A link given as a file SHALL be refused as a link

`source import`, `clip import`, `image import` and `post finalize`, given an `http` or `https` link as their file, SHALL refuse with `usage`, saying it's a link, and SHALL NOT look for it as a path. `source import` SHALL also give, as the user's step, the `source download` command with that link, the post's full slug, and the origin and kind given. Its description SHALL say it takes a file, not a link.

#### Scenario: A reel's link over MCP

- **WHEN** a client calls `source_import` with `{ post: "demo", file: "https://example.com/reel/1/", origin: "others", kind: "speech" }`
- **THEN** it fails with `usage`
- **AND** its step, by `user`, is `source download --url https://example.com/reel/1/ --post 2026-12-08-demo --origin others --kind speech`

#### Scenario: A link where a video goes

- **WHEN** `clip import --file https://example.com/reel/1/` runs
- **THEN** it exits 2, saying it's a link and to save it as a file first

## MODIFIED Requirements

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

### Requirement: A post not found SHALL suggest the one meant

When no post has the given slug and it doesn't stand for exactly one, the `not-found` error SHALL suggest the posts meant: its fix and its `nextSteps` SHALL name each post whose slug is that slug with a date in front, or point at `post list` when there's none.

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

- **WHEN** `post show --post nope` runs and no slug ends in `nope`
- **THEN** its first step is the tool `post_list`
