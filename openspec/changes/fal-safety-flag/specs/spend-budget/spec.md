## ADDED Requirements

### Requirement: `image generate` SHALL NOT place an image its provider flagged

When the provider reports that a fetched image was flagged by its safety checker, `image generate` SHALL keep it as an attempt marked `flagged` and SHALL NOT make it the beat's image. Its cost SHALL stay counted. When it's the request the run planned for the beat, the beat SHALL record the flag (`flagged` in `post.json`) until another image becomes the beat's. `attempt pick` is the user's decision and MAY pick a flagged attempt.

#### Scenario: One flagged beat

- **WHEN** `image generate` fetches beat 4's image and the provider flagged it
- **THEN** history records a `flagged` attempt for beat 4, beat 4 keeps the image it had before (or none) and records the flag, and the spend stays counted

#### Scenario: A provider that reports no flag

- **WHEN** a model's response carries no safety flag
- **THEN** its image is placed on the beat as today

#### Scenario: An older saved request comes back flagged

- **WHEN** a run fetches beat 4's saved request made for an earlier prompt, and the provider flagged it
- **THEN** history records it as a `flagged` attempt, and beat 4 records no flag from it

#### Scenario: A flagged try

- **WHEN** `image generate --try` fetches an image the provider flagged
- **THEN** history records a `flagged` try, and the beat is left as it was

### Requirement: A run SHALL NOT pay again for a request its provider flagged

A plain `image generate` SHALL skip, at no cost, a beat whose recorded flag has the same input hash as the request it would send (the same prompt, seed, model and brand style). Its dry run SHALL mark that beat `flagged`. A reroll, a new prompt, another model or another style SHALL send a new request.

#### Scenario: Running again unchanged

- **WHEN** beat 4's image was flagged and `image generate --post <slug>` runs again with nothing changed
- **THEN** beat 4 is skipped, nothing is reserved for it, and the dry run marks it `flagged`

#### Scenario: Rerolling a flagged beat

- **WHEN** beat 4's image was flagged and `image generate --beat 4 --reroll` runs
- **THEN** a new request is sent with the next seed

### Requirement: Flagged beats SHALL be named with their fix

The result of a run that fetched a flagged image SHALL list the flagged beats. Next steps SHALL name each beat whose image is missing or out of date because its request was flagged, with a step for the agent: change the beat's prompt (`beat set`), which needs the user's approval again, or reroll it. `draft render` and `draft check` SHALL name the same fix for such a beat.

#### Scenario: After the run

- **WHEN** `post show` runs on a post with a flagged attempt on beat 4 and no other image on it
- **THEN** its next steps name beat 4 as flagged, with `beat set` and `image generate --beat 4 --reroll --dry-run`

#### Scenario: An image that still fits

- **WHEN** beat 4's image still matches its prompt and seed, and a request for it with another model came back flagged
- **THEN** next steps don't name beat 4, and `draft render` uses its image
