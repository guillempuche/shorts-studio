# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
- **THEN** its steps are the user's pick, then `post show`, which says the price in the look they picked

### Requirement: A price that can't be worked out SHALL NOT stop a post

When the price can't be worked out, whatever went wrong, the command SHALL give its result and next steps all the same, with what's wrong and its fix in place of the price. The fix SHALL come before the approval as steps, the agent's own where it can take them, and the approval's note SHALL say to ask for it once the price is known.

#### Scenario: A model that takes no pictures

- **WHEN** an unapproved post's beats name a character and the image model takes no reference pictures
- **THEN** `post show` succeeds and says why there's no price, naming the models that take them

#### Scenario: A voice the brand doesn't have

- **WHEN** `script set` saves a script whose voice isn't in the brand
- **THEN** its steps are finding a voice, saving it under that name, then the approval
