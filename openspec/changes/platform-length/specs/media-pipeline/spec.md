## ADDED Requirements

### Requirement: Audio longer than a platform's limit SHALL be reported

`source import`, `post show` and `draft render` SHALL warn, without failing, when a post's audio is longer than a platform's limit, naming the platform, the limit and the seconds over. Audio within every limit SHALL bring no warning.

#### Scenario: A 200-second recording

- **WHEN** `source import` takes a 200 s recording
- **THEN** it succeeds and warns that YouTube Shorts and Instagram Reels recommendation stop at 180 s, 20 s over

#### Scenario: A 60-second recording

- **WHEN** `source import` takes a 60 s recording
- **THEN** no length warning is given
