## ADDED Requirements

### Requirement: Audio longer than a platform's limit SHALL be reported

Every step that knows a post's length SHALL warn, without failing and without changing its next step, when the post runs past the limit of a platform it's for, naming the platform, the limit and the seconds over, with the step that fixes it. A post with copy SHALL be checked against the platforms it has copy for, and one without copy against every platform. A length within every limit SHALL bring no warning.

#### Scenario: A 200-second recording

- **WHEN** `source import` takes a 200 s recording into a post with no copy
- **THEN** it succeeds and warns that YouTube Shorts and Instagram Reels recommendation stop at 180 s, 20 s over, each fix the user's

#### Scenario: A 60-second recording

- **WHEN** `source import` takes a 60 s recording
- **THEN** no length warning is given

#### Scenario: Only the post's platforms

- **WHEN** a post with copy for TikTok only takes a 200 s recording
- **THEN** no length warning is given, since TikTok's limit is 600 s

#### Scenario: A script too long to read in 180 s

- **WHEN** `script set` saves a voice-over script of 600 words
- **THEN** it warns, marked as an estimate, that it runs about 45 s past 180 s, with `script set` as the agent's fix

#### Scenario: Music asked for too long

- **WHEN** `audio music --dry-run` is asked for 200 s of music as the post's audio
- **THEN** it warns before anything is spent, with a dry run of 180 s as the agent's fix

#### Scenario: A long draft is checked

- **WHEN** `draft check` checks a 200 s draft with nothing else wrong
- **THEN** it passes, exiting 0, with the length as a warning

#### Scenario: A finished video trimmed in CapCut

- **WHEN** a post with 200 s of audio is finalized as a 175 s video
- **THEN** `post show` gives no length warning, going by the final video
