## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: Imported images SHALL leave their metadata behind

The copy `image import` keeps SHALL hold no text, EXIF, XMP or IPTC metadata (prompts, names, GPS, camera data), without being re-encoded. It SHALL keep colour profiles, and a JPEG's rotation. The result SHALL say when metadata was removed.

#### Scenario: A phone photo

- **WHEN** a JPEG with GPS and a rotation of 90° is imported
- **THEN** the kept copy has no GPS, still shows upright, and has the same pixels

#### Scenario: A Midjourney download

- **WHEN** a PNG with its prompt and the user's Midjourney name written into it is imported
- **THEN** the kept copy holds neither
