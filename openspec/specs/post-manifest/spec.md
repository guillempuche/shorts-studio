# post-manifest Specification

## Purpose

`post.json` is the one record of a post: what has been made, from what, and what the user decided. Only commands write it. The post's stage is worked out from it.

## Requirements

### Requirement: post.json SHALL be written only by commands, safely

A command SHALL change `post.json` only while it holds that post's lock, in the folder it read it from, and only while the file's `slug` names that folder. It SHALL read the file again first, add 1 to `revision`, write a temporary file and rename it over `post.json`. A lock whose process no longer runs, or taken before the machine last started, SHALL be taken over. Ctrl-C SHALL end a wait for a lock at once.

#### Scenario: Two commands on one post

- **WHEN** a command holds a post's lock and another command asks for it
- **THEN** the second command waits
- **AND** after the wait, it names the holder and the holder's command

#### Scenario: A lock left by a crash

- **WHEN** the lock file names a process that isn't running
- **THEN** the next command takes the lock

#### Scenario: A copied post folder

- **WHEN** a post's folder is copied under another name and a command changes the copy
- **THEN** it refuses, naming the `slug` to set
- **AND** the original's `post.json` is unchanged
- **AND** `post list` names the copy by its folder

#### Scenario: A lock that can't be read

- **WHEN** a folder sits where a post's lock file goes
- **THEN** the command fails at once with a fix naming the lock file

### Requirement: A hand-edited post.json SHALL be checked when read

Reading `post.json` SHALL check it against its Schema. It SHALL report every invalid field with its path. The fix SHALL say that commands write this file.

#### Scenario: Two wrong fields

- **WHEN** `slug` is a number and `revision` is a string
- **THEN** reading fails
- **AND** the error names both paths

### Requirement: Generated outputs SHALL record what they were made from

Each transcript, beat plan, image and draft SHALL store an `inputHash` of its inputs. These inputs include the hashes of the earlier outputs it was built from and the version of the code that made it. The command that makes an output SHALL skip it only while that hash still matches and its file exists. A transcript SHALL also record its audio's hash, a beat plan the hash it was cut from before any re-cut, and a generated image its beat's prompt.

#### Scenario: A changed prompt

- **WHEN** a beat's prompt changes after its image was made
- **THEN** the next `image generate` makes that beat's image again
- **AND** it skips the other beats

#### Scenario: An image file that's gone

- **WHEN** beat 1's generated image file was deleted and `image generate` runs
- **THEN** beat 1's image is made again with its seed
- **AND** it skips the other beats

#### Scenario: What a transcript was made from

- **WHEN** `audio transcribe` writes a transcript
- **THEN** `post.json` records the hash of the audio it was made from

### Requirement: The stage SHALL be worked out, never stored

A post's stage SHALL be worked out from `post.json`. It is one of `idea`, `script-ready`, `script-approved`, `assets` or `draft`.

#### Scenario: An approved script that was edited

- **WHEN** the script changes after approval
- **THEN** the post is back at `script-ready`

### Requirement: Beats SHALL carry their story moment

Each beat MAY record a story moment (`hook`, `setup`, `tension`, `twist`, `vulnerable`, `payoff`, `cta`) and a motion override. Both SHALL be part of the draft's input hash, so changing either one makes the draft out of date.

#### Scenario: Setting a moment

- **WHEN** `beat set` gives beat 0 the moment `hook`
- **THEN** `post.json` records it
- **AND** the next `draft render` renders the draft again

### Requirement: A post SHALL record what happens after the draft

`post.json` SHALL record the review, the final video, each platform the video was published on (one per platform) and when it was archived. The stage SHALL follow these: `needs-fix`, `rejected`, `approved`, `final`, `posted`, `archived`. Archived posts SHALL be listed only when asked for by stage. A video's platform SHALL be recorded only for an approved draft, a final video or a video already published, and a final video only before that. Archiving again SHALL keep the first time.

#### Scenario: Finalizing before approval

- **WHEN** a final video is recorded for a draft that isn't approved
- **THEN** the command refuses with `needs-approval`

#### Scenario: Publishing before approval

- **WHEN** `post publish` runs on a post whose draft waits for the user's review
- **THEN** no platform is recorded
- **AND** it fails with `needs-approval`

#### Scenario: Publishing an approved draft

- **WHEN** `post publish` runs on an approved draft that has no final video
- **THEN** the platform is recorded
- **AND** the post is at `posted`

#### Scenario: Finalizing a published post

- **WHEN** `post finalize` runs on a post published on instagram
- **THEN** the final video is unchanged
- **AND** it fails with `conflict`, naming instagram

#### Scenario: Archiving twice

- **WHEN** `post archive` runs on a post archived the day before
- **THEN** `archivedAt` keeps the day before
- **AND** the result returns that time, with empty `nextSteps`

### Requirement: Later steps SHALL check outputs against the post's own inputs

Next steps and the commands that use an output SHALL count it as out of date when the post's own inputs changed since it was made: the audio for a transcript, the transcript (or the audio, for music) for beats, and a beat's prompt or seed for its image. A new provider, model, brand style or world style SHALL NOT make them redo paid work, and a plain `image generate` SHALL make no image `post show` counts as current.

#### Scenario: A new image model

- **WHEN** `config.json` names another image model after a post's images were made
- **THEN** `post show` doesn't send the post to `image generate`
- **AND** a plain `image generate` makes nothing
- **AND** `draft render` renders with the images the post has

#### Scenario: A new brand style

- **WHEN** the brand's `imagePrompt.suffix` changes after a post's images were made
- **THEN** a plain `image generate` makes nothing, and `--reroll` makes the chosen beats again

#### Scenario: New audio

- **WHEN** new audio is imported into a post that has a transcript
- **THEN** the transcript counts as out of date

### Requirement: An archived post SHALL stay as it is

Every command that changes a post or spends on it SHALL refuse an archived post with `conflict`, before it reserves or writes anything. The one exception SHALL be `post stats`, since a platform's numbers come after a post is done. A CLI run that selects posts by `--day` or `--in-stage` SHALL leave archived posts out, unless it selects stage `archived`.

#### Scenario: Spending on an archived post

- **WHEN** `image generate --yes` runs on an archived post
- **THEN** nothing is reserved or sent
- **AND** `post.json` is unchanged
- **AND** it fails with `conflict`, saying the post is archived

#### Scenario: Today's posts with one archived

- **WHEN** `draft render --day today` runs and one of today's posts is archived
- **THEN** that post is left out
- **AND** the others are rendered

#### Scenario: Reading an archived post

- **WHEN** `post show` runs on an archived post
- **THEN** it shows the post

#### Scenario: Numbers for an archived post

- **WHEN** `post stats` runs on an archived post published on instagram
- **THEN** the reading is recorded

### Requirement: A post that can't be read SHALL NOT hide the others

`post list` SHALL list every post it can read and name each post it can't, with its error and fix. A batch by `--day` SHALL report a post it can't read as that post's failure; a batch by `--in-stage` SHALL leave it out and name it on stderr. The fix SHALL say to fix or undo the hand edit, or to move the post's folder out of `posts/mine`, and SHALL NOT refer to fields named elsewhere when none are.

#### Scenario: One damaged post

- **WHEN** one post's post.json isn't JSON and `post list --json` runs
- **THEN** it succeeds and lists the other posts
- **AND** it names the damaged post with its error and fix

#### Scenario: A batch by day

- **WHEN** `draft render --day today` runs and one of today's posts can't be read
- **THEN** the other posts are rendered
- **AND** the damaged post's result is its error

#### Scenario: Not JSON at all

- **WHEN** a post's post.json holds text that isn't JSON
- **THEN** the fix says to restore the file or move the post's folder out of `posts/mine`
- **AND** it doesn't refer to fields named above

### Requirement: A refused final video SHALL leave the post's files as they were

`post finalize` SHALL replace `final.*` only together with the `post.json` update that records it, under the post's lock. When the post changed meanwhile and the command refuses, or it fails or is interrupted, `final.*` SHALL stay as it was and no temporary file SHALL be left in the post's folder.

#### Scenario: Published while finalizing

- **WHEN** a post with a final video is published by another command while `post finalize` runs with a new video
- **THEN** it fails with `conflict`
- **AND** `final.*` is still the earlier video, matching `post.json`
- **AND** no temporary file is left in the post's folder

### Requirement: Every attempt SHALL be recorded

Each image a beat gets, generated, rerolled, tried, imported or fetched from a saved request, SHALL add one line to the post's `history.jsonl`, under the post's lock. The line SHALL hold the provider, model, prompt, seed, brand style, cost, file and, when given, the experiment. Lines SHALL never be changed or removed. A generated attempt's id SHALL come from its request's reservation, so fetching that request again records the same attempt.

#### Scenario: A rerolled image

- **WHEN** beat 3 is rerolled twice
- **THEN** `history.jsonl` holds three lines for beat 3, each with its own seed and file

#### Scenario: A saved request the run no longer needs

- **WHEN** a run fetches a saved request for beat 3 whose image the beat no longer needs
- **THEN** the image is kept in its own file, with its line in `history.jsonl`
- **AND** beat 3's image is unchanged

#### Scenario: Lines repeated by a merge

- **WHEN** a line-by-line merge leaves the same attempt's line twice
- **THEN** it counts as one attempt

### Requirement: An attempt's file SHALL never move

Each attempt's image SHALL be written to a file of its own (`images/beat-03-<id>.jpg`), which no later attempt writes over and no command moves. `post.json` SHALL name the beat's current attempt by its id.

#### Scenario: Rerolling keeps the earlier image

- **WHEN** beat 3 is rerolled
- **THEN** the earlier image's file is still there, at the path its line names

### Requirement: Images made before history SHALL be recorded when replaced

A post made before attempts were recorded SHALL read as it is, with no migration. The first time a beat's image without an attempt id is replaced, the same write SHALL add a line for it, marked as made before history, with its cost unknown.

#### Scenario: Rerolling an older post

- **WHEN** beat 3 of a post from an earlier version is rerolled
- **THEN** `history.jsonl` holds a line for its earlier image, marked as made before history, then one for the new image

### Requirement: Archiving SHALL remove only the attempts that weren't kept

An attempt SHALL count as kept when the user picked it and didn't reject it later, or when it's the current image of a post whose draft the user approved, finished or published. `post archive` SHALL delete the files of attempts that aren't kept and that no beat shows, and SHALL keep `history.jsonl`. It SHALL refuse with `conflict` while a beat's request is paid for and not fetched, naming the free fetch.

#### Scenario: Archiving

- **WHEN** a post with three attempts for beat 3 is archived
- **THEN** only the image beat 3 shows remains
- **AND** `history.jsonl` still lists all three

#### Scenario: A pick that was replaced later

- **WHEN** the user picked an attempt, beat 3 was rerolled since, and the post is archived
- **THEN** the picked attempt's file stays

#### Scenario: An image paid for and not fetched

- **WHEN** `post archive` runs while beat 3's request is saved and not fetched
- **THEN** it fails with `conflict`, naming the command that fetches it at no cost
- **AND** the post isn't archived

### Requirement: Models SHALL be tried side by side without replacing

With `--try`, `image generate` SHALL make one attempt per model listed in `--model`, from the same prompt and seed (the beat's next seed with `--reroll`), and SHALL leave the beat's image and seed as they are. Each attempt SHALL reserve its own cost and get its own line. A model whose image for that prompt and seed is the beat's, or is in its history with its file, SHALL be skipped at no cost. Several models without `--try` SHALL be a usage error.

#### Scenario: Two models for one beat

- **WHEN** `image generate --beat 3 --model flux-schnell,flux-dev --try` runs
- **THEN** beat 3 gets two new attempts, one per model, from the same prompt
- **AND** its current image is unchanged

#### Scenario: The same try again

- **WHEN** the same `--try` runs a second time
- **THEN** nothing is sent or reserved

### Requirement: Verdicts SHALL be the user's

`attempt pick` and `attempt reject` SHALL be CLI-only and SHALL refuse an archived post. Each SHALL add a verdict line to `history.jsonl` that names the attempt. `attempt pick` SHALL also make that attempt the beat's image, with its seed, and `image generate` SHALL keep a picked image unless the beat is rerolled or its prompt changes. `attempt report --by model` SHALL count attempts, kept attempts and cost per kept attempt, for each job and model.

#### Scenario: Picking the flux-dev attempt

- **WHEN** the user picks beat 3's flux-dev attempt
- **THEN** it becomes beat 3's image
- **AND** `attempt report --by model` counts one kept attempt for flux-dev

#### Scenario: An agent's tools

- **WHEN** an MCP client lists the tools
- **THEN** no tool records a verdict

### Requirement: A pick SHALL need the beat as the attempt was made for it

`attempt pick` SHALL refuse with `conflict` an attempt made from another prompt than the beat has now, since that image would need the user's approval of that prompt again, and a beat whose request is paid for and not fetched. It SHALL refuse with `not-found` an attempt whose file is gone, naming how to make it again.

#### Scenario: An attempt from an earlier prompt

- **WHEN** the user picks an attempt made before beat 3's prompt changed
- **THEN** it fails with `conflict`, naming both prompts
- **AND** beat 3's image is unchanged

### Requirement: A clip beat SHALL record what it was made from

A beat's clip SHALL record its working copy, the original file's hash, its start, focus, sound, hold and origin (`mine`, `others`, `ai`). All of them SHALL be part of the draft's input hash. A clip beat SHALL refuse a motion override.

#### Scenario: A new start

- **WHEN** beat 3's clip start changes from 2.5 s to 1 s
- **THEN** the draft is out of date

#### Scenario: Motion on a clip beat

- **WHEN** `beat set --beat 3 --motion push-slow` runs and beat 3 has a clip
- **THEN** it exits 2, saying clip beats don't move

### Requirement: Clips from others SHALL be named

`post show` and the CapCut export's README SHALL name every beat whose clip has origin `others`.

#### Scenario: Footage from a saved reel

- **WHEN** beat 2's clip came from someone else's reel
- **THEN** `post show` names beat 2 as using someone else's video

### Requirement: A carousel SHALL have its own status per platform

Each of the carousel's platforms SHALL have a status worked out from `post.json`, apart from the video's stage. It SHALL be one of:
- `written` once slides are set, while that platform's render doesn't match them;
- `rendered` once its PNGs were drawn from the slides as they are;
- `needs-fix` or `rejected` after the user's review of the current render, until a new render;
- `approved` while the approved render still matches the slides.

A post with no slides SHALL have no carousel status.

#### Scenario: A post with a video and a carousel

- **WHEN** a post's draft is approved and its TikTok carousel is only rendered
- **THEN** its stage is `approved`
- **AND** its TikTok carousel status is `rendered`

#### Scenario: Fixes under way

- **WHEN** the user asked for fixes and the agent changed one slide since
- **THEN** the status is still `needs-fix`, and every note is still in `post show`

### Requirement: Only a carousel's own changes SHALL undo its approval

Changing a slide's text, picture, crop or layout SHALL undo that platform's approval. Changing the brand's look SHALL NOT: the approved PNGs stay approved until the carousel is rendered again with `--force`.

#### Scenario: A slide changed after approval

- **WHEN** slide 2's title changes after the Instagram carousel was approved
- **THEN** the Instagram carousel status is back to `written`

#### Scenario: New brand colours

- **WHEN** the brand's text colour changes after approval
- **THEN** the carousel stays `approved`, and `carousel render` keeps it unless `--force`

### Requirement: A post SHALL keep each platform's copy

`post.json` SHALL keep a copy per platform (instagram, tiktok, youtube): hook, description, hashtags (without `#`) and call to action, and a title for youtube only. `copy set` SHALL refuse a field a platform doesn't take. The copy SHALL be no output's input: changing it SHALL NOT make a draft out of date.

#### Scenario: New copy on an approved draft

- **WHEN** the tiktok description changes on a post whose draft is approved
- **THEN** the post stays `approved`

#### Scenario: A title on instagram

- **WHEN** `copy set` gives instagram a title
- **THEN** it exits 2, naming the field, and nothing is saved

### Requirement: A post SHALL report the parts AI made

A post's AI-made parts SHALL be worked out from what it records: beats whose image is `generated` or has origin `ai` (an image made by AI elsewhere, such as a Midjourney download), clips with origin `ai`, and audio with origin `ai`. `post show` SHALL list them. They SHALL never be stored.

#### Scenario: Generated images

- **WHEN** `post show` runs on a post whose beats 0–5 have generated images and beat 6 an imported one
- **THEN** it lists beats 0–5 as made by AI and not beat 6

#### Scenario: Images made in Midjourney

- **WHEN** beats 0–3 show images imported from Midjourney downloads
- **THEN** `post show` lists beats 0–3 as made by AI

#### Scenario: Nothing made by AI

- **WHEN** a post's images are all the user's own photos and its audio is the user's own
- **THEN** `post show` lists no AI-made parts

### Requirement: Publishing a post with AI-made parts SHALL record the label decision

`post publish` of a video with AI-made parts SHALL refuse with `usage`, recording nothing, unless `--ai-label on|off` is given, and SHALL name the parts and the flag. The decision SHALL be recorded with the platform. A video with no AI-made parts SHALL NOT need it.

#### Scenario: No decision

- **WHEN** `post publish --platform instagram --url <url>` runs on a post with generated images
- **THEN** it fails with `usage`, naming `--ai-label` and the AI-made parts, and records nothing

#### Scenario: Labelled

- **WHEN** it runs again with `--ai-label on`
- **THEN** instagram is recorded with the label on

#### Scenario: Published before this change

- **WHEN** `post show` runs on a post published before this change
- **THEN** its platforms show the label as unknown

### Requirement: The step to publish SHALL name the AI label

While a post with AI-made parts is approved and not yet published on every platform, the next step that names `post publish` SHALL say to turn on the platform's AI label when the content looks real.

#### Scenario: An approved post of generated images

- **WHEN** `post show` runs on it
- **THEN** its publish step mentions the platform's AI label and `--ai-label`

### Requirement: post.json SHALL name the keys it doesn't know

Reading `post.json` SHALL name every key, at any depth, that no field takes, with its path and the closest field when one is close, and SHALL still read the post. A post with no such keys SHALL read as before.

#### Scenario: A typo on a published entry

- **WHEN** a published entry of `post.json` has `"urls"` beside its `url`
- **THEN** `post show` shows the post
- **AND** it names `published.0.urls` and the closest field, `published.0.url`

#### Scenario: A key with nothing close

- **WHEN** a beat has the key `zzz`
- **THEN** `post show` names `beats.items.0.zzz` and lists the fields a beat takes

#### Scenario: A post written by commands

- **WHEN** `post.json` has no unknown keys
- **THEN** reading and changing it work as before, and nothing is named

#### Scenario: Alternatives that take different fields

- **WHEN** a caption word edit has `drop: true` and no unknown key
- **THEN** `drop` isn't named, though the other kind of edit doesn't take it

#### Scenario: Fields of both kinds of word edit

- **WHEN** a caption word edit has both `text` and `drop`
- **THEN** `drop` is named, since the edit reads as a text edit

### Requirement: A post with unknown keys SHALL NOT be changed

Every command that refuses an archived post, and `post archive`, SHALL refuse a post with unknown keys with `failed`, before it reserves or writes anything, naming each key; the fix SHALL be the user's. An archived post SHALL be refused as archived first. A command past that check SHALL still save what it made since (a paid result, a render), dropping a key added meanwhile.

#### Scenario: A command that would drop the key

- **WHEN** `copy set` runs on a post whose `brief` has the key `titles`
- **THEN** it fails with `failed`, naming `brief.titles` and `brief.title`
- **AND** `post.json` is unchanged

#### Scenario: Spending on a post with an unknown key

- **WHEN** `image generate --yes` runs on a post with an unknown key
- **THEN** nothing is reserved or sent
- **AND** `post.json` is unchanged

#### Scenario: A key added while a paid run waits

- **WHEN** an image generation has passed its first check and the user adds an unknown key before the image arrives
- **THEN** the image is saved to the post

### Requirement: A published platform SHALL keep its numbers by day

`post stats` SHALL record numbers only for a platform the post is published on, each reading with the day it was read. A reading on a day already recorded SHALL replace that day's reading; other days SHALL be kept. Nothing SHALL be fetched from a platform.

#### Scenario: Not published there

- **WHEN** `post stats --platform tiktok` runs on a post published only on instagram
- **THEN** it fails with `conflict`, naming instagram, and records nothing

#### Scenario: Read again a week later

- **WHEN** numbers for instagram are recorded on two different days
- **THEN** both readings are kept, and `post report` uses the later one

#### Scenario: Read twice the same day

- **WHEN** numbers for instagram are recorded twice on the same day
- **THEN** only the second reading is kept

#### Scenario: A post written before numbers were kept

- **WHEN** a `post.json` whose published entries have no `stats` is read
- **THEN** it reads with no unknown keys

### Requirement: A reading SHALL hold known numbers on a real day

A reading SHALL hold at least one of: views, likes, comments, shares, saves and follows gained (whole numbers, zero or more), average watch seconds (zero or more), and the percentages who watched to the end and who didn't swipe away (0 to 100). Its day SHALL be `today` by default, or `--read-on`, from the platform's publish day to today in the machine's time zone.

#### Scenario: A day before publishing

- **WHEN** `post stats --read-on 2026-12-01` runs for a platform published on 2026-12-03
- **THEN** it fails with `usage` and records nothing

#### Scenario: A percentage over 100

- **WHEN** `post stats --completed-pct 140` runs
- **THEN** it fails with `usage` and records nothing

#### Scenario: No number

- **WHEN** `post stats --platform instagram` runs with no number
- **THEN** it fails with `usage` and records nothing

### Requirement: Publishing a platform again SHALL keep its readings

`post publish` for a platform the post is already published on SHALL replace its URL and AI label, and keep its first publish time and its readings.

#### Scenario: A corrected URL

- **WHEN** `post publish --platform instagram` runs again with a new URL on a post with instagram readings
- **THEN** the URL changes, and the publish time and the readings stay

### Requirement: Review notes SHALL wait for the user's decision

Notes taken before a decision SHALL be kept in `post.json` as waiting notes, each with its time, frame, beat or slide, the draft's hash, and text. The matching review command SHALL move them into the review it records. Waiting notes SHALL never change the post's stage or a carousel's status.

#### Scenario: Notes, then a decision

- **WHEN** the user takes two notes on the current draft, then runs `post review --decision fix`
- **THEN** the review records both notes with their beats
- **AND** no notes on the draft are left waiting

### Requirement: A draft SHALL record its beat times

A draft SHALL record each beat's first and last frame as it was rendered, so notes and the review page map times to the beats that were on screen.

#### Scenario: Reading a draft's beats

- **WHEN** a draft is rendered from 23 beats
- **THEN** `post.json`'s draft lists 23 frame ranges that cover every frame of the draft

### Requirement: A post SHALL record the world of each image

`post.json` SHALL record the post's world and any beat's own world, and the script's approval SHALL record each beat's world and the hashes of the world pictures it covered. Each image attempt SHALL record the world it was made in, its style line and avoid list as sent, and the hashes of the world's reference pictures it carried.

#### Scenario: An attempt made in a world

- **WHEN** beat 2 is made in `dusk`
- **THEN** its attempt in `history.jsonl` names `dusk` and the style and avoid list that went with it

### Requirement: Verdicts from the review page SHALL count like attempt pick and reject

A signed submission on the review page SHALL record picks and rejections exactly as `attempt pick` and `attempt reject` do, each verdict line in `history.jsonl` naming the page (`via: "page"`). Several beats' verdicts MAY be signed together.

#### Scenario: Picks on the page

- **WHEN** the user picks attempts on beats 2 and 6 on the review page and confirms with a passkey
- **THEN** beats 2 and 6 show the picked attempts
- **AND** `history.jsonl` gets two verdict lines, each with `via: "page"`

### Requirement: Decisions SHALL record where they came from

Every approval, review, verdict and page edit SHALL record its time and where it came from as `via` (`terminal` or `page`; `source` already means generated or imported on history lines). From the page it SHALL also record the batch and, as `passkey`, the enrolled passkey's id, or `computer` when the Mac confirmed it. Records made before this change carry no `via`. `post show` SHALL show where the post's latest decisions came from.

#### Scenario: Two routes on one post

- **WHEN** the script was approved in the terminal and the draft reviewed on the page
- **THEN** `post show` lists the approval as `terminal` and the review as `page`

#### Scenario: Confirmed by the Mac

- **WHEN** the user approves a script on the page with Touch ID and no passkey enrolled
- **THEN** `post.json` records the approval as `via: "page"` with `passkey: "computer"` and its batch

### Requirement: A fork SHALL start from another post's story

`post fork --from <slug> --post <new>` SHALL create a new post with the source's audio, transcript, script, beats (times, moments, motion, prompts, characters, worlds, continuity, seeds), brand and mode. It SHALL spend nothing, refuse a slug already taken, and record the source's slug in `post.json`. It SHALL accept an archived post as the source.

#### Scenario: Forking a liked post

- **WHEN** `post fork --from 2026-12-11-grandma --post grandma-night` runs
- **THEN** a new post exists with the same audio, transcript and beats, and its `post.json` names `2026-12-11-grandma` as its source

#### Scenario: A taken slug

- **WHEN** the new slug already exists
- **THEN** it fails with `conflict` and changes nothing

### Requirement: A fork SHALL carry what's on screen and in the captions

A fork SHALL carry each beat's clip (the user's own, or an AI clip as a 0-cost attempt from the source) with its focus and sound settings, and every caption fix and break, since its transcript is the same. It SHALL carry the audio as the post's audio, but not the voice-over's or music's earlier attempts.

#### Scenario: A post with footage and fixed captions

- **WHEN** the source's beat 6 shows the user's clip and its captions had a word fixed and a break moved
- **THEN** the fork's beat 6 shows the same clip and its captions read the same

#### Scenario: A voiced post

- **WHEN** the source's voice-over was made three times and the third was kept
- **THEN** the fork has the kept voice-over as its audio and no voice-over attempts

### Requirement: A fork SHALL carry no decisions

A fork SHALL NOT carry the source's script approval, picked look, draft, draft review, notes, page edits, carousel, covers, copy, publish records, stats or saved provider requests. Its script SHALL wait for the user's approval like any new post. A source with a request still waiting at a provider SHALL be refused until that request is fetched. A fork SHALL have its own per-post spending cap, like any new post.

#### Scenario: Forking an approved post

- **WHEN** the source's script and draft were approved and it was published
- **THEN** the fork's stage is `script-ready`, with no draft, review or platform records

### Requirement: A fork SHALL reuse the images it can

Each source beat's current image SHALL be copied into the fork as that beat's attempt, at no cost, marked as coming from the source. It SHALL be the fork's current image only while its prompt, seed, pictures and world still match the fork's beat (as for any image, the model that made it doesn't count); otherwise `image generate` SHALL treat the beat as out of date.

#### Scenario: Same story, same look

- **WHEN** a post is forked without `--world`, and its script is approved again
- **THEN** `image generate --dry-run` estimates 0 images

#### Scenario: A beat's prompt changed after the fork

- **WHEN** the fork's beat 3 gets a new prompt
- **THEN** beat 3 is out of date and the others still use the copied images

### Requirement: Copies in a fork SHALL NOT count twice in reports

`attempt report` and `post report` SHALL leave out attempts a fork copied from its source, so each paid attempt is counted once, on the post that paid for it, made and kept as there.

#### Scenario: A kept image forked twice

- **WHEN** a kept image was paid for on the source and copied into two forks, and `attempt report` runs across every post
- **THEN** it counts that image once, as made and kept, with its cost

### Requirement: A fork in another world SHALL change every beat's look

`post fork --world <name>` SHALL set the fork's world to that world and clear every beat's own world, so each beat is drawn in it. A world that doesn't exist SHALL fail with `usage`, suggesting the closest name, and create nothing.

#### Scenario: Same story, a dream look

- **WHEN** `post fork --from grandma --post grandma-dream --world dream` runs and beat 2 had its own world
- **THEN** every beat of the fork is in `dream`, and every image is out of date there

### Requirement: A video SHALL record whose sound it plays

`draft render` SHALL record on the draft the hash and origin of the audio it played. `post finalize` SHALL copy that record to the final video when the file is the draft, by hash. The video's sound SHALL be judged by that record, or, while the post holds that same audio, by the origin it has now. A draft with no record, from before this, SHALL count as playing the post's audio. A final video that isn't the draft SHALL be judged as unknown.

#### Scenario: The user's own audio comes in after the draft

- **WHEN** a draft was rendered over audio with origin `others`, and other audio with origin `mine` is imported
- **THEN** that draft still counts as playing someone else's sound
- **AND** the next draft doesn't

#### Scenario: The sound was the user's all along

- **WHEN** a draft was rendered over audio with origin `others`, and the same file is imported again with origin `mine`
- **THEN** the draft no longer counts as playing someone else's sound, with no new render

#### Scenario: A final video edited elsewhere

- **WHEN** a draft plays someone else's sound and `post finalize` gets another file
- **THEN** the final video gives no warning about its sound

### Requirement: The step to publish SHALL say when the video plays someone else's sound

While a final video plays someone else's sound and isn't published on every platform, the note of the step that publishes SHALL say what the user can do about it when posting.

#### Scenario: One platform still to come

- **WHEN** a storyteller's approved draft, over a saved reel's sound, is finalized and published on TikTok
- **THEN** the note of the step for another platform says so

#### Scenario: Nothing left to post

- **WHEN** that video is published on Instagram, TikTok and YouTube
- **THEN** no step's note says so

### Requirement: An attempt made again SHALL count with its latest take

A voice-over's or music's attempt id comes from what was asked for, so the same asked for again can have another file under one id. `post history` SHALL list that attempt once, with its latest take by time, and `attempt pick` SHALL put that take back. When a run paid for it, the post SHALL play the new take even if the earlier one is still there. An image's id SHALL keep its first line.

#### Scenario: The earlier file is gone

- **WHEN** a voice-over whose file is gone was made again and came out different
- **THEN** `post history` lists it once, with its file there
- **AND** `attempt pick` makes the post play it, with that file's hash

### Requirement: Archiving SHALL go by every take, and spare files in use

`post archive` SHALL remove the file of every take of an attempt that wasn't kept. It SHALL NOT remove a file that the post plays or shows, or that an attempt which stays has too: attempts that came out the same share one file.

#### Scenario: An unkept voice-over made twice

- **WHEN** a post is archived with a voice-over the user didn't keep, made twice with different sound
- **THEN** both files are removed

#### Scenario: Two attempts that share a file

- **WHEN** a rejected attempt and a kept one have the same file, and the post is archived
- **THEN** the file stays

### Requirement: A script's file and its record SHALL be saved together

`script set` SHALL replace `script.md` only together with the `post.json` update that records it, under the post's lock. When it fails or is interrupted, `script.md` SHALL stay as it was, or absent if there was none, and no temporary file SHALL be left in the post's folder.

#### Scenario: The record can't be written

- **WHEN** a post's script is approved, and `script set` saves another text but `post.json` can't be written
- **THEN** it fails, and `script.md` still holds the approved text

#### Scenario: A post's first script can't be recorded

- **WHEN** a post has no script, and `script set` can't write `post.json`
- **THEN** it fails, and the post's folder has no `script.md`

### Requirement: A posted carousel SHALL have a record of its own

`post.json` SHALL record each platform a carousel was posted on, instagram or tiktok, one per platform, apart from the video's platforms: its address, the time, the AI label, the render that went up, its number of slides and its first slide's title. Recording a carousel SHALL NOT change what the video's commands allow. Changing or removing the slides later SHALL leave the record as it is.

#### Scenario: A carousel and a video on one platform

- **WHEN** a post's video and its carousel are both recorded on instagram
- **THEN** `post.json` holds both addresses, each with its own label and readings

#### Scenario: A carousel posted before the video is finished

- **WHEN** the carousel is recorded on tiktok while the post's approved draft has no final video
- **THEN** the post's stage is still `approved`, and `post finalize` still works

#### Scenario: The slides are removed later

- **WHEN** `carousel remove` runs on a carousel-only post whose carousel is recorded with readings
- **THEN** the record and its readings stay, and the post is still `posted`
- **AND** its steps are `post_stats` and `post_archive`, and none is the video's

#### Scenario: A post from before

- **WHEN** a `post.json` with a carousel and no record of it is read
- **THEN** it reads with no unknown keys

### Requirement: A carousel SHALL be recorded only for slides the user approved

`post publish` of a carousel SHALL record a platform only while that platform's status is `approved`, or when its carousel is recorded there already, and SHALL check it again under the post's lock. Files missing on this machine SHALL NOT stop it. Recording it again SHALL replace the address, and the label when one is given, and keep the rest, whatever the slides are now.

#### Scenario: One platform approved

- **WHEN** the Instagram slides are approved, the TikTok slides are only rendered, and `post publish --platform tiktok` runs
- **THEN** it fails with `needs-approval` and records nothing

#### Scenario: A slide changed after the approval

- **WHEN** slide 2's title changed since the Instagram approval and `post publish --platform instagram` runs
- **THEN** it fails with `conflict`, and its steps are to check and render the slides again
- **AND** nothing is recorded

#### Scenario: A corrected address after the slides changed

- **WHEN** the carousel is recorded on instagram, its slides were changed or removed since, and `post publish --what carousel --platform instagram` runs with another address and no label
- **THEN** the address changes, and the time, the label, the render and the readings stay

### Requirement: A post that is only a carousel SHALL reach posted

A post with no script, audio or beats SHALL be at `posted` once its carousel is recorded on a platform, even if its slides are removed later, until it is archived. A post that has any of them SHALL keep the video's stage.

#### Scenario: The first platform

- **WHEN** a carousel-only post is recorded on instagram and its TikTok slides still wait for review
- **THEN** its stage is `posted`
- **AND** the TikTok slides can still be reviewed and recorded

### Requirement: A slide SHALL keep whether AI made its picture

A slide's picture SHALL record whether AI made it, when that is known: a beat's image or an attempt as the post already counts it, a clip by its origin, and a file by the `ai` given with it. A file `image import` would take for a Midjourney download SHALL count as made by AI whatever is given. Otherwise it SHALL stay unknown. Setting slides again with the same picture and no `ai` SHALL keep what was known. `ai` given with anything but a file SHALL fail with `usage`.

#### Scenario: A Midjourney download

- **WHEN** `carousel set` gives a slide a file that Midjourney's job id is written in
- **THEN** the slide's picture counts as made by AI

#### Scenario: A photo nobody spoke for

- **WHEN** a slide takes a JPEG with no such marks and no `ai`
- **THEN** whether AI made it is unknown

#### Scenario: The list sent again to fix a title

- **WHEN** a slide's file was given with `"ai": false`, and `carousel set` sends every slide again with a new title and no `ai`
- **THEN** that picture still counts as not made by AI

### Requirement: Posting a carousel SHALL record the label decision when it may be needed

`post publish` of a carousel SHALL refuse with `usage`, recording nothing, unless `--ai-label on|off` is given, when AI made a slide's picture or that isn't known for one. A platform already recorded SHALL NOT need it again. It SHALL name those slides and ask one question for the whole carousel. When every picture is known not to be made by AI, it SHALL NOT need the label. The video's AI-made parts SHALL NOT count.

#### Scenario: Pictures from Midjourney

- **WHEN** slides 1 and 3 show Midjourney downloads and `post publish` runs with no label
- **THEN** it fails with `usage`, naming slides 1 and 3 and `--ai-label`

#### Scenario: Ten files nobody spoke for

- **WHEN** ten slides show files whose origin isn't known
- **THEN** the refusal asks the user one question, and `--ai-label off` records the platform

#### Scenario: The user's own photos

- **WHEN** every slide's file was given with `"ai": false`
- **THEN** the platform is recorded without a label, and nobody is asked

#### Scenario: An AI voice-over in the same post

- **WHEN** the post's video has an AI voice-over and its slides show only the user's own photos, given with `"ai": false`
- **THEN** the carousel is recorded without a label

### Requirement: A carousel SHALL take only the numbers it has

A carousel's readings SHALL take views, likes, comments, shares, saves and follows gained. `post stats` of a carousel given average watch seconds or either percentage SHALL fail with `usage`, naming the six, and record nothing. Everything else about readings SHALL be as for videos.

#### Scenario: Saves and shares

- **WHEN** `post stats --platform instagram --saves 40 --shares 12` runs on a carousel-only post recorded on instagram
- **THEN** the reading is recorded with those two numbers

#### Scenario: A watch number

- **WHEN** `post stats` of a carousel is given `--completed-pct 60`
- **THEN** it fails with `usage`, naming the numbers a carousel takes

#### Scenario: After archiving

- **WHEN** `post stats` runs on an archived post whose carousel is recorded on tiktok
- **THEN** the reading is recorded
