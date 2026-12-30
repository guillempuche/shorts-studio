# media-pipeline Delta

## ADDED Requirements

### Requirement: Someone else's sound SHALL be reported before the draft is used

`source import` and `source download --url` SHALL return `soundWarning` when the audio they bring in has origin `others`, and `draft render` and `post show` when the draft plays someone else's sound, or, with no draft, when the post's audio is someone else's. It SHALL say what may happen, what the user can do when posting, and that this silences their own voice too. It SHALL NOT change the exit code.

#### Scenario: A saved reel's sound

- **WHEN** `source import --origin others` runs
- **THEN** it exits 0 with a `soundWarning`

#### Scenario: The user's own recording, or an AI's

- **WHEN** a post's audio has origin `mine` or `ai`
- **THEN** no result carries a `soundWarning`

#### Scenario: A storyteller's post

- **WHEN** a storyteller's draft plays someone else's sound
- **THEN** the warning doesn't mention CapCut

#### Scenario: A creator's or an explorer's post

- **WHEN** their post's audio is someone else's
- **THEN** the warning adds that the CapCut export leaves the sound out
- **AND** it doesn't when only an earlier draft plays it, since the export goes by the audio there is now

#### Scenario: A video that is final

- **WHEN** `post show` runs on a post whose final video plays someone else's sound
- **THEN** only the step to publish says so, not `soundWarning`

#### Scenario: A new draft after the final video

- **WHEN** a post with a final video gets a new draft over someone else's sound, which the user hasn't approved
- **THEN** `draft render` and `post show` return `soundWarning`

### Requirement: Downloading one link SHALL pass on the import's warnings

`source download --url` SHALL return the `lengthWarnings` and the `soundWarning` of the import it runs.

#### Scenario: A long reel

- **WHEN** a 200-second reel is downloaded into a post
- **THEN** the result warns about its length and about its sound
