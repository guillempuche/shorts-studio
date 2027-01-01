# Spec Delta

## ADDED Requirements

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
- **AND** the first step is `review_serve` with the post, by `agent`, where the page can confirm, and then `shorts-studio script approve --post <slug>`, by `user`

#### Scenario: A setting that can't be used

- **WHEN** a paid call is refused because config.json isn't valid
- **THEN** its first step is the tool `config_check`, by `agent`
- **AND** the step after it is the user's

### Requirement: Steps after the draft SHALL go to who acts next

`capcut export`, `post finalize` and `post publish` SHALL refuse a draft whose current review doesn't approve it, by who acts next. While it waits for the user's review: `needs-approval`, asking for it on the review page or with `post review --decision <decision>`. When the user rejected it: `needs-approval`, asking them to rework or archive the post. When the user asked for fixes: `conflict`, naming each note and `draft render`.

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

### Requirement: The terminal SHALL approve only the saved script

`script approve` SHALL refuse with `stale`, and record nothing, when the post's script file isn't the saved text or can't be read: before it asks the user, and again before it records. Its steps SHALL save the script first, then ask the user to approve it.

#### Scenario: The file was edited since it was saved

- **WHEN** script.md is edited by hand and the user runs `script approve`
- **THEN** it exits 1 with `stale` without asking them
- **AND** its steps are `script_set` with that file, then those that ask for the approval, on the review page first where that can confirm

#### Scenario: The file is edited while the terminal asks

- **WHEN** script.md is edited after the question opens, and the user says yes
- **THEN** nothing is recorded, and it exits 1 with `stale`
