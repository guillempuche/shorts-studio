# media-pipeline

## ADDED Requirements

### Requirement: Quiet speech SHALL be raised when it comes in

`source import` SHALL raise speech that is whose voice is more than 1 LU under a voice-over's loudness (`VOICE.lufs`) to it, whoever made it, in the file it keeps. The file the user gave SHALL stay as it was. The raise SHALL be the same over the whole recording, with peaks held at −1 dBTP, and no sound SHALL move against another.

#### Scenario: A recording made from far away

- **WHEN** speech at −43 LUFS with little noise is imported
- **THEN** the post's audio is at −14 LUFS, give or take 1
- **AND** the draft and the CapCut export play that file

#### Scenario: A recording that starts with silence

- **WHEN** quiet speech comes after six seconds of silence
- **THEN** the speech is raised as if the silence weren't there, and starts when it did

#### Scenario: A knock on the table

- **WHEN** a quiet recording has one knock or laugh so loud that the whole recording reads as loud enough
- **THEN** the voice is still raised, to within 4 LU of a voice-over, and the knock is held at −1 dBTP

#### Scenario: The same file with another origin

- **WHEN** quiet speech is imported again with only another origin
- **THEN** the post's audio keeps its file and hash

### Requirement: Sound that is right already SHALL come in as it was

Speech within 1 LU of a voice-over's loudness, or above it, SHALL be converted exactly as it would be without this check. So SHALL music, whatever its level. Audio, drafts and approvals already in a post SHALL NOT change until something is imported.

#### Scenario: A recording at the right level

- **WHEN** speech at −14 LUFS is imported
- **THEN** the file is the one a plain conversion gives

#### Scenario: Quiet music

- **WHEN** a track at −30 LUFS is imported as music
- **THEN** it stays at −30 LUFS

#### Scenario: Silence

- **WHEN** speech whose loudest point counts as silent is imported
- **THEN** it's refused as silent, and nothing is raised

### Requirement: Background noise SHALL stop the raise

A raise SHALL stop where the recording's background would be 15 LU under a voice-over's loudness. The background is the quietest part of the recording, where it stays steady, leaving out silence at either end.

#### Scenario: A noisy room

- **WHEN** speech at −43 LUFS with a background 14 LU under it is imported
- **THEN** it's raised until the background is at −29 LUFS, and the voice ends near −15

#### Scenario: Only a room's hiss

- **WHEN** a recording of a quiet room with no voice is imported as speech
- **THEN** the hiss is raised to −29 LUFS at most

### Requirement: A recording better made again SHALL be reported

`source import` SHALL return `recordingWarning` when the user's own speech has a background less than 15 LU under the voice, or is too faint to measure. It SHALL say so in plain words, with what to do. The first next step SHALL ask the user whether to record again, before any step that spends. It SHALL NOT change the exit code.

#### Scenario: Almost as much noise as voice

- **WHEN** the user's own speech is imported with a background 10 LU under it
- **THEN** it exits 0 with a `recordingWarning`
- **AND** the first next step is the user's, and `audio transcribe` comes after it

#### Scenario: Quiet but clean

- **WHEN** the user's own speech at −43 LUFS with little noise is imported
- **THEN** there is no `recordingWarning`

#### Scenario: Pauses cut out

- **WHEN** the user's own clean speech, with every pause cut out, is imported
- **THEN** there is no `recordingWarning`, and it's raised all the way

#### Scenario: Someone else's, or an AI's

- **WHEN** noisy speech is imported with origin `others` or `ai`
- **THEN** there is no `recordingWarning`

## MODIFIED Requirements

### Requirement: Downloading one link SHALL pass on the import's warnings

`source download --url` SHALL return the `lengthWarnings`, the `soundWarning` and the `recordingWarning` of the import it runs.

#### Scenario: A long reel

- **WHEN** a 200-second reel is downloaded into a post
- **THEN** the result warns about its length and about its sound

#### Scenario: The user's own noisy video

- **WHEN** the user's own noisy video is downloaded into a post with `--origin mine`
- **THEN** the result has a `recordingWarning`
