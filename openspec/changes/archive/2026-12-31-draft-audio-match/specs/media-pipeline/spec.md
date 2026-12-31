# media-pipeline Delta

## MODIFIED Requirements

### Requirement: Imported audio SHALL be converted to one format

`source import` SHALL convert any audio or video file to AAC in `audio/audio-<hash>.m4a`, named from its content. It SHALL record the audio's path, duration and hash, its origin (`mine`, `others`, `ai`) and its kind (`speech`, `music`).

#### Scenario: A video file

- **WHEN** an MP4 is imported
- **THEN** only its audio track is kept, as AAC in the file `post.json` names

#### Scenario: The same file with another origin

- **WHEN** a file is imported again with another origin
- **THEN** the post's audio keeps its file and hash, and only the origin changes
- **AND** its draft and review still count

### Requirement: Imported files SHALL be checked by what they hold

`image import` SHALL take only a file whose content is a readable, still JPEG, PNG or WebP image, whatever its name, refusing HEIC, animated images and cut-off files with their reason. It SHALL warn when an image isn't 9:16 and will be stretched. `source import` SHALL refuse with `usage` a folder, a file ffmpeg can't read, a file with no audio track, and audio that is silent throughout. Each refusal SHALL name the file given, never a temporary file, and change nothing.

#### Scenario: Text named as an image

- **WHEN** `image import --beat 0 --file notes.png` runs and notes.png holds text
- **THEN** it exits 2
- **AND** beat 0 keeps the image it had

#### Scenario: An animated WebP

- **WHEN** `image import --beat 0 --file loop.webp` runs and loop.webp is animated
- **THEN** it exits 2, saying only a still image can show on a beat

#### Scenario: A landscape photo

- **WHEN** a 4:3 photo is imported onto beat 1
- **THEN** it is imported with a warning that it will be stretched to 9:16

#### Scenario: A folder

- **WHEN** `source import --file <folder>` runs
- **THEN** it exits 2

#### Scenario: A video with no sound

- **WHEN** `source import` gets a video file with no audio track
- **THEN** it exits 2
- **AND** the message says the file has no audio track
- **AND** no message names a temporary file, and none is left in `audio/`

#### Scenario: Silence

- **WHEN** `source import` gets audio that is silent from start to end
- **THEN** it exits 2
- **AND** the post's audio is unchanged

#### Scenario: A WebP that didn't finish downloading

- **WHEN** a WebP shorter than its header says is imported onto beat 0
- **THEN** it exits 2, saying the file is cut off or damaged

## ADDED Requirements

### Requirement: An audio file SHALL never be replaced

Imported audio, AI voice-overs and AI music SHALL each be kept in a file named from its content, and no command SHALL write other audio over it. A file already there with the same content SHALL be left as it is; a damaged one SHALL be replaced by the good one. A track that is silent or fails SHALL leave no file. Audio from before this SHALL be read where `post.json` says it is.

#### Scenario: Two imports at once

- **WHEN** two files are imported into one post at the same time
- **THEN** both succeed
- **AND** `post.json` names one of them, with that one's hash and origin

#### Scenario: New audio over an older post's

- **WHEN** audio is imported into a post whose audio is `audio/audio.m4a`
- **THEN** that file stays as it was

#### Scenario: A copied post's music made again

- **WHEN** a fork's bed is made again and comes out different
- **THEN** it's kept in a file of its own, and the copied bed stays as it was

### Requirement: A draft SHALL match its record

A draft SHALL play the audio it records, whatever is imported while it waits or renders. `draft render` SHALL replace `draft.mp4` and `captions.srt` only together with the `post.json` update that records them. When it fails, the draft, its captions and its review SHALL stay as they were. When the post got other audio or music meanwhile, it SHALL return `earlierAudio`, and its next steps SHALL go on from the post as it is now.

#### Scenario: Audio imported while a render waits

- **WHEN** new audio is imported while `draft render` waits for a slot
- **THEN** the draft plays the earlier audio, and records that audio's hash and origin
- **AND** the answer has `earlierAudio`, and its next step is `audio transcribe`

#### Scenario: A render that fails

- **WHEN** an approved draft is rendered again and the render fails, no slot frees, or `post.json` can't be written
- **THEN** `draft.mp4`, `captions.srt` and the approval are as they were

#### Scenario: Problems in a draft with earlier audio

- **WHEN** a draft with problems finishes after new audio came in
- **THEN** the problems are listed
- **AND** no step is `draft check`

### Requirement: A transcript SHALL match its record

`audio transcribe` SHALL record the audio it transcribed, whatever is imported meanwhile, and SHALL replace `transcript.json` only together with the `post.json` update that records it.

#### Scenario: Audio imported during a transcription

- **WHEN** new audio is imported while the earlier one is transcribed
- **THEN** the transcript holds the earlier audio's words and records its hash
- **AND** the next step is `audio transcribe`

#### Scenario: A transcript that can't be recorded

- **WHEN** `post.json` can't be updated after a transcription
- **THEN** `transcript.json` still holds the words `post.json` records
