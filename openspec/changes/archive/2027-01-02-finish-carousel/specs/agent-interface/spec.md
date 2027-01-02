## ADDED Requirements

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

## MODIFIED Requirements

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

### Requirement: Posts SHALL be reported as rows

`post report` SHALL list one row per post, and one more for a carousel recorded beside a video (slug, created, stage, experiments, hook, attempts, spend, one URL column per platform), filtered by `--stage`, `--day`, `--since` and `--experiment`, as `--format md`, `csv` or `json`, printed or written to `--out`, replacing a file already there only with `--force`. CSV SHALL quote cells as RFC 4180 does. It SHALL change no post.

#### Scenario: A hook with a comma

- **WHEN** `post report --format csv` lists a post whose hook is `Paris, for 40 euros?`
- **THEN** the hook is one quoted cell

### Requirement: Report rows SHALL say how each post was made and how it did

Each video's `post report` row SHALL carry the post's length (its final video's, else its draft's), its number of beats, the models of its generated images and AI clips, and every row, per platform, the latest reading with its day and the days since that platform's publish day. CSV and JSON SHALL carry every platform's every number, after the AI label columns. The Markdown table SHALL sum the counts over platforms, or show one platform's reading with `--platform`.

#### Scenario: CSV

- **WHEN** `post report --format csv` runs over a post with instagram numbers
- **THEN** the row has a column for each instagram number, its reading's day and its days after publishing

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
