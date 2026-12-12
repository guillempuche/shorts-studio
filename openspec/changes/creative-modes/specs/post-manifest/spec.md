## ADDED Requirements

### Requirement: A fork SHALL start from another post's story

`post fork --from <slug> --post <new>` SHALL create a new post with the source's audio, transcript, script, beats (times, moments, motion, prompts, characters, worlds, continuity, seeds), brand and mode. It SHALL spend nothing, refuse a slug already taken, and record the source's slug in `post.json`. It SHALL accept an archived post as the source.

#### Scenario: Forking a liked post

- **WHEN** `post fork --from 2026-12-11-grandma --post grandma-night` runs
- **THEN** a new post exists with the same audio, transcript and beats, and its `post.json` names `2026-12-11-grandma` as its source

#### Scenario: A taken slug

- **WHEN** the new slug already exists
- **THEN** it fails with `conflict` and changes nothing

### Requirement: A fork SHALL carry what's on screen and in the captions

A fork SHALL carry each beat's clip (the user's own, or an AI clip as a 0-cost attempt from the source) with its focus and sound settings, and every caption fix and break, since its transcript is the same. It SHALL carry the audio as the post's audio, but not the voice-over's or music's earlier attempts.

#### Scenario: A post with footage and fixed captions

- **WHEN** the source's beat 6 shows the user's clip and its captions had a word fixed and a break moved
- **THEN** the fork's beat 6 shows the same clip and its captions read the same

#### Scenario: A voiced post

- **WHEN** the source's voice-over was made three times and the third was kept
- **THEN** the fork has the kept voice-over as its audio and no voice-over attempts

### Requirement: A fork SHALL carry no decisions

A fork SHALL NOT carry the source's script approval, picked look, draft, draft review, notes, page edits, carousel, covers, copy, publish records, stats or saved provider requests. Its script SHALL wait for the user's approval like any new post. A source with a request still waiting at a provider SHALL be refused until that request is fetched. A fork SHALL have its own per-post spending cap, like any new post.

#### Scenario: Forking an approved post

- **WHEN** the source's script and draft were approved and it was published
- **THEN** the fork's stage is `script-ready`, with no draft, review or platform records

### Requirement: A fork SHALL reuse the images it can

Each source beat's current image SHALL be copied into the fork as that beat's attempt, at no cost, marked as coming from the source. It SHALL be the fork's current image only while its prompt, seed, pictures and world still match the fork's beat (as for any image, the model that made it doesn't count); otherwise `image generate` SHALL treat the beat as out of date.

#### Scenario: Same story, same look

- **WHEN** a post is forked without `--world`, and its script is approved again
- **THEN** `image generate --dry-run` estimates 0 images

#### Scenario: A beat's prompt changed after the fork

- **WHEN** the fork's beat 3 gets a new prompt
- **THEN** beat 3 is out of date and the others still use the copied images

### Requirement: Copies in a fork SHALL NOT count twice in reports

`attempt report` and `post report` SHALL leave out attempts a fork copied from its source, so each paid attempt is counted once, on the post that paid for it, made and kept as there.

#### Scenario: A kept image forked twice

- **WHEN** a kept image was paid for on the source and copied into two forks, and `attempt report` runs across every post
- **THEN** it counts that image once, as made and kept, with its cost

### Requirement: A fork in another world SHALL change every beat's look

`post fork --world <name>` SHALL set the fork's world to that world and clear every beat's own world, so each beat is drawn in it. A world that doesn't exist SHALL fail with `usage`, suggesting the closest name, and create nothing.

#### Scenario: Same story, a dream look

- **WHEN** `post fork --from grandma --post grandma-dream --world dream` runs and beat 2 had its own world
- **THEN** every beat of the fork is in `dream`, and every image is out of date there
