## ADDED Requirements

### Requirement: A post SHALL report the parts AI made

A post's AI-made parts SHALL be worked out from what it records: beats whose image is `generated`, clips with origin `ai`, and audio with origin `ai`. `post show` SHALL list them. They SHALL never be stored.

#### Scenario: Generated images

- **WHEN** `post show` runs on a post whose beats 0–5 have generated images and beat 6 an imported one
- **THEN** it lists beats 0–5 as made by AI and not beat 6

#### Scenario: Nothing made by AI

- **WHEN** a post's images are all imported and its audio is the user's own
- **THEN** `post show` lists no AI-made parts

### Requirement: Publishing a post with AI-made parts SHALL record the label decision

`post publish` on a post with AI-made parts SHALL refuse with `usage`, recording nothing, unless `--ai-label on|off` is given, and SHALL name the parts and the flag. The decision SHALL be recorded with the platform. A post with no AI-made parts SHALL NOT need it.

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
