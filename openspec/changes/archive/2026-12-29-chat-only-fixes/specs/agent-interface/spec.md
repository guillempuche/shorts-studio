# Spec Delta

## ADDED Requirements

### Requirement: A command for the user SHALL be whole

A command the user types SHALL start with the program's name, `shorts-studio`: in a `user` step's `cli`, in a fix, on the review page and in the skills the server publishes. Pasted into a terminal as given, it SHALL run no other program. An agent's step SHALL keep naming the command alone, beside its tool. A command that has an MCP tool SHALL never be a `user` step's: where the choice is the user's, a step SHALL ask them, and the agent's step SHALL say it runs only once they chose.

#### Scenario: Approving a script

- **WHEN** `image generate` is refused because the script isn't approved
- **THEN** its fix and its first step both give `shorts-studio script approve --post <slug>`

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

Up to three looks, as many as one world's scenes or one offer, SHALL never be left out for their size, since no call could ask for fewer: they SHALL be made smaller still, down to 128 pixels on the long side.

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

## MODIFIED Requirements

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
- **THEN** its first step is `shorts-studio script approve --post <slug>`, by `user`, with no tool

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

- **WHEN** `post show` runs on a post that's published
- **THEN** its steps are `post_publish` for another platform, or `post_archive`
- **AND** no step from before the draft appears, even when an image no longer matches its prompt

#### Scenario: An archived post

- **WHEN** `post show` runs on an archived post
- **THEN** `nextSteps` is empty
- **AND** `next` says the post is archived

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
- **AND** its first step is `shorts-studio script approve --post <slug>`, by `user`, with no tool

#### Scenario: A setting that can't be used

- **WHEN** a paid call is refused because config.json isn't valid
- **THEN** its first step is the tool `config_check`, by `agent`
- **AND** the step after it is the user's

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
