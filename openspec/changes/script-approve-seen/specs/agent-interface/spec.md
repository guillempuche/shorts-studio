## ADDED Requirements

### Requirement: The terminal SHALL approve only the saved script

`script approve` SHALL refuse with `stale`, and record nothing, when the post's script file isn't the saved text or can't be read: before it asks the user, and again before it records. Its steps SHALL save the script first, then ask the user to approve it.

#### Scenario: The file was edited since it was saved

- **WHEN** script.md is edited by hand and the user runs `script approve`
- **THEN** it exits 1 with `stale` without asking them
- **AND** its steps are `script_set` with that file, then the user's `script approve`

#### Scenario: The file is edited while the terminal asks

- **WHEN** script.md is edited after the question opens, and the user says yes
- **THEN** nothing is recorded, and it exits 1 with `stale`

### Requirement: A script that can't be approved SHALL be refused before the question

`script approve` SHALL refuse a post with no script, an archived post, and a script whose characters' or worlds' pictures can't be approved, without asking the user.

#### Scenario: A character without pictures

- **WHEN** a beat names a character who has no pictures, and the user runs `script approve`
- **THEN** it exits 2 with `usage` without asking them

#### Scenario: One of several posts has no script

- **WHEN** the user runs `script approve` on three posts and the first has no script
- **THEN** the first fails with `not-found`, and they are asked once about the others

## MODIFIED Requirements

### Requirement: A decision in the terminal SHALL be recorded only on what the user was asked about

When what a decision is about changes while the terminal asks, `script approve`, `post review`, `carousel review`, `attempt pick` and `world pick` SHALL record nothing and fail with `stale`, saying what changed, what to look at and the command to decide again. A post archived meanwhile SHALL be refused too. A change to anything else, such as a note or the copy, SHALL NOT stop the decision.

#### Scenario: A prompt changes while the script's approval is asked

- **WHEN** the user runs `script approve`, the agent changes beat 3's prompt, and the user then says yes
- **THEN** nothing is approved, and it exits 1 with `stale`
- **AND** it says that the prompt of beat 3 changed, and where to read the script as it is now

#### Scenario: A picture or a voice changes while the script's approval is asked

- **WHEN** a character or a world of the post gets another picture, or a voice the script names changes in its brand, before the user says yes
- **THEN** nothing is approved, and it names that character, world or voice

#### Scenario: A change from before the question

- **WHEN** beat 1's prompt changed after the last approval, and beat 3's changes while the user is asked to approve again
- **THEN** the refusal names beat 3 only

#### Scenario: The draft is rendered again while the terminal asks

- **WHEN** the user runs `post review --decision approve`, the agent renders the draft again, and the user then says yes
- **THEN** nothing is recorded, and it exits 1 with `stale`
- **AND** it says to watch the new draft, then decide again

#### Scenario: The new draft isn't recorded yet

- **WHEN** a render has put its video in place of the draft, but not recorded it, and the user says yes
- **THEN** nothing is recorded, and it exits 1 with `stale`

#### Scenario: Notes typed with the command

- **WHEN** `post review` or `carousel review` is refused this way, and the user typed notes with it
- **THEN** it says they weren't kept

#### Scenario: A note arrives while the terminal asks

- **WHEN** a note is taken on the review page while `post review` asks, and the user says yes
- **THEN** the decision is recorded, and the note waits for the next review

#### Scenario: A marked beat is cut again

- **WHEN** the user runs `post review --decision fix --animate 1` and beat 1 is cut again before they say yes
- **THEN** nothing is recorded and no beat is marked

#### Scenario: A slide's picture changes

- **WHEN** a slide's picture on disk changes while `carousel review` asks
- **THEN** nothing is recorded, and it exits 1 with `stale`

#### Scenario: Another image arrives

- **WHEN** the user runs `attempt pick` and the beat gets another image before they say yes
- **THEN** the picked attempt is the beat's image, and the other stays in the post's history

#### Scenario: The picked image no longer fits its beat

- **WHEN** the attempt's beat is gone, or has another prompt, before the user says yes to `attempt pick`
- **THEN** it exits 1 with `conflict` and says why, instead of asking for the same pick again
