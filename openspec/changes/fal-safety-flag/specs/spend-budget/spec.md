## ADDED Requirements

### Requirement: A flagged image SHALL NOT become a beat's image

When the provider reports that a fetched image was flagged by its safety checker, the image SHALL be kept as an attempt marked `flagged` and SHALL NOT become the beat's image. Its cost SHALL stay counted.

#### Scenario: One flagged beat

- **WHEN** `image generate` fetches beat 4's image and the provider flagged it
- **THEN** history records a `flagged` attempt for beat 4, beat 4 keeps the image it had before (or none), and the spend stays counted

#### Scenario: A provider that reports no flag

- **WHEN** a model's response carries no safety flag
- **THEN** its image is placed on the beat as today

### Requirement: Flagged beats SHALL be named with their fix

The result of a run that fetched a flagged image, and `post show` afterwards, SHALL name each flagged beat with a next step for the agent: change the beat's prompt, which needs the user's approval again, or reroll it.

#### Scenario: After the run

- **WHEN** `post show` runs on a post with a flagged attempt on beat 4 and no other image on it
- **THEN** its next steps name beat 4 as flagged, with `beat set` and `image generate --beat 4 --reroll --dry-run`
