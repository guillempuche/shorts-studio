# Spec Delta

## ADDED Requirements

### Requirement: A world that can't be read SHALL be fixed before the step that needs it

When a next step needs a world whose file is gone or can't be read, `nextSteps` SHALL give the world's fix directly before it: a step by `user` naming the world, its beats, what's wrong and its file. After a broken world's SHALL come `world_check`; after a missing one's, marked `or`, `beat_set` for another world, naming what it costs. Steps that don't need the world SHALL NOT change.

#### Scenario: A broken world before the draft

- **WHEN** `post show` runs on a post ready for its draft, and the world of beat 1 has a misspelt key
- **THEN** its first step is by `user`, naming the world, beat 1, the key and the file
- **AND** the steps after it are the tools `world_check` and `draft_render`

#### Scenario: A deleted world

- **WHEN** `post show` runs on a post whose script waits for approval, and the file of the world its beats use is gone
- **THEN** its first step is by `user`: restoring that file
- **AND** the step after it, marked `or`, is the tool `beat_set`, with a note that names those beats, the shape of each item, the new approval, that images made in the old world are made and paid for again, and when one the user picked stays
- **AND** with a draft, the note says that a changed image or draft hint needs a new render and review
- **AND** `script approve` comes after them

#### Scenario: An approved draft

- **WHEN** the user approved the draft, made with or without the world's draft hints, and the world is then deleted
- **THEN** the first step is the world's, and `post_finalize` is still among the steps after it
- **AND** once the same file is back, the first step is `capcut_export` again

#### Scenario: Images in another world

- **WHEN** only beat 2 needs an image, and the broken world is beat 0's
- **THEN** the first step is `image_generate` with `beat: "2"`

#### Scenario: An image already paid for

- **WHEN** beat 0 has an image request in flight, beat 1 needs an image and doesn't carry on from beat 0, and both are in a world that's gone
- **THEN** the first step is `image_generate` with `beat: "0"`, then the world's steps, then the images still to make

#### Scenario: An image already paid for whose prompt changed

- **WHEN** beat 0 has no image, its request in flight was sent for an earlier prompt, and its world is gone
- **THEN** the world's steps come before `image_generate`, which would send a new request for it

#### Scenario: Fixes asked

- **WHEN** the user's review asks for fixes, a fix changed the draft's inputs, and a world the post uses is broken
- **THEN** the user's notes come first, then the world's steps, then `draft_render`

#### Scenario: Steps that don't need the world

- **WHEN** a world is gone and the post still needs its transcript, its prompts or the user's review of an up-to-date draft, or is published or archived
- **THEN** its steps are what they'd be with the world there

#### Scenario: A storyteller post

- **WHEN** a world is gone on a storyteller post
- **THEN** the steps' notes call it a look and the first beat the opening, in the plain-words table's words

#### Scenario: Exporting a draft that needs fixes

- **WHEN** `capcut_export` runs on a post whose review asks for fixes and whose world is broken
- **THEN** the error's steps give the notes, then the world's steps, then `draft_render`

#### Scenario: Several posts

- **WHEN** `post show --day today` runs and one post's world is broken
- **THEN** that post gets the world's steps, every other post gets its own, and the batch succeeds

#### Scenario: An approved storyteller draft

- **WHEN** a storyteller's draft made without draft hints is approved, and its world is then deleted
- **THEN** its step is `post_finalize`, as with the world there

#### Scenario: A rejected draft

- **WHEN** the user rejected the draft and a world the post uses is then deleted
- **THEN** the step is the user's, asking whether to rework the post or archive it

#### Scenario: A flagged image

- **WHEN** the safety checker flagged beat 1's image and beat 1's world is broken
- **THEN** the note about the flag comes first, then the world's steps, then `beat_set` with the reroll marked `or` directly after it

#### Scenario: Two worlds

- **WHEN** one world the post uses is gone and another is broken
- **THEN** each has its own step by `user`, with `beat_set` after the missing one's and `world_check` after the broken one's

#### Scenario: A file that can't be opened

- **WHEN** the world's file is there and can't be opened
- **THEN** the step by `user` says to make that file readable, and `post show` still works

### Requirement: A broken world's error SHALL start with the user's fix

A command that stops because a world's file is broken SHALL give, as its first step, one by `user` naming the file and what's wrong, then `world_check`. One that stops because the file is gone or can't be opened SHALL also start with the user's step, naming the file.

#### Scenario: Rendering over MCP

- **WHEN** `draft_render` runs on a post whose world has a misspelt key
- **THEN** its first step is by `user`, naming the file and the key
- **AND** the step after it is the tool `world_check`
