# Spec Delta

## MODIFIED Requirements

### Requirement: Imported images SHALL be kept

When `image import` attaches an image to a beat, `image generate` SHALL keep that image unless the beat is rerolled. `image import` SHALL refuse, with `conflict`, a beat whose paid request is saved but not fetched, and while `image generate` runs on the post. Its fix SHALL say how to fetch the paid image first, and when that run also pays for a new image because the beat changed since its request.

#### Scenario: Generating the other beats

- **WHEN** beat 0 has an imported image and images are generated
- **THEN** only the other beats are sent to the provider

#### Scenario: The beat before is made

- **WHEN** beat 1 has an imported image and continues from beat 0, and beat 0 is made, fetched or rerolled
- **THEN** beat 1 keeps its image and nothing is sent for it

#### Scenario: The beat before is out of date

- **WHEN** beat 1 has an imported image, continues from beat 0, whose image is out of date, and `image generate --beat 1` runs
- **THEN** nothing is planned to be paid for

#### Scenario: Importing over a saved request

- **WHEN** beat 1 has a saved request
- **AND** `image import --beat 1` runs
- **THEN** it fails with `conflict`
- **AND** beat 1's saved request is still there
- **AND** the fix names `image generate --post <slug> --beat 1 --model <the model that sent it>`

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
- **AND** no message names `audio.tmp.m4a`

#### Scenario: Silence

- **WHEN** `source import` gets audio that is silent from start to end
- **THEN** it exits 2
- **AND** the post's audio is unchanged

#### Scenario: A WebP that didn't finish downloading

- **WHEN** a WebP shorter than its header says is imported onto beat 0
- **THEN** it exits 2, saying the file is cut off or damaged
