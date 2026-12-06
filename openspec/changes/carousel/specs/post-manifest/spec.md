## ADDED Requirements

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
