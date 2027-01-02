## ADDED Requirements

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

## MODIFIED Requirements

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
