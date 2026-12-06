## ADDED Requirements

### Requirement: The step to post an approved carousel SHALL name the AI label

When a post's video shows AI-made images or clips and a slide shows one of the post's own pictures (a beat, an attempt or a clip frame), the user's step to post an approved carousel SHALL say to turn on the platform's AI label when the pictures look real. Nothing SHALL be recorded for a carousel.

#### Scenario: Slides over generated images

- **WHEN** `post show` runs on a post whose approved TikTok slides show beat 0's generated image
- **THEN** the step to post them mentions the platform's AI label

#### Scenario: The user's own pictures

- **WHEN** the post's images are all imported and its audio is the user's own
- **THEN** no step mentions the AI label

### Requirement: Reports and notes SHALL show each platform's AI label

`post report` SHALL give each platform's AI label decision beside its URL, as `<platform>_ai_label` columns after the URL columns, and `note export` SHALL write it as a `<platform>-ai-label` property. A platform with no recorded decision SHALL show none.

#### Scenario: A labelled platform

- **WHEN** `post report --format csv` lists a post published on TikTok with `--ai-label on`
- **THEN** its `tiktok_ai_label` cell is `on`

#### Scenario: Published before the label was asked for

- **WHEN** a note is exported for a post published before this change
- **THEN** it has no `-ai-label` property
