## ADDED Requirements

### Requirement: Caption fixes SHALL keep word timings

`caption fix` SHALL change a word's text and keep its start and end. It SHALL refuse empty text; `--drop` SHALL remove the word instead, and a caption left with no words SHALL be dropped. `caption break` SHALL end a caption after a word, or with `--join` take that break away. Fixes SHALL be stored apart from the transcript, keyed to its hash, and be part of the draft's input hash and `captions.srt`.

#### Scenario: A misspelt name

- **WHEN** `caption fix --word 41 --text Cristina` runs and the draft is rendered again
- **THEN** word 41 shows as "Cristina" at the same frames as before

#### Scenario: A filler word

- **WHEN** `caption fix --word 7 --drop` runs on "um"
- **THEN** no caption shows word 7

### Requirement: A fix SHALL move only its own caption

Captions SHALL be grouped from the transcript's own words, then the breaks and fixes applied, so a fix never regroups other captions. Every render and `draft check` SHALL apply all fixes and breaks together and report each caption over its reading limits.

#### Scenario: A longer word after a join

- **WHEN** a join puts two words into one caption and a fix then makes it 45 characters
- **THEN** `draft check` reports that caption as over the 42-character limit
- **AND** no other caption changes

### Requirement: Fixes SHALL never land on the wrong words

When a post's transcript changes, its caption fixes SHALL no longer apply. `post show` SHALL say how many there are, and the next fix SHALL replace them.

#### Scenario: New audio

- **WHEN** the audio is replaced and transcribed again
- **THEN** the old caption fixes no longer apply
- **AND** `post show` says how many there are

### Requirement: Fixes SHALL stop at the user's decision

Caption fixes and breaks SHALL be refused with `conflict` once the user approved the draft, or the post is finalized, published or archived, naming `post review --decision fix` as how the user reopens it.

#### Scenario: An approved draft

- **WHEN** the agent runs `caption fix` on a post whose draft the user approved
- **THEN** it exits 1 with `conflict`
- **AND** the captions are unchanged
