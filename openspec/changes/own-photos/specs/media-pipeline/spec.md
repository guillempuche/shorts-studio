# media-pipeline

## ADDED Requirements

### Requirement: A photo SHALL fill the frame and keep its shape

`image import` SHALL accept a photo of any shape. One more than 2% from 9:16 SHALL be cropped to 9:16 in the draft, never stretched, around its focus: two fractions, x from the left and y from the top, set with `--focus` and at the centre by default. The focus SHALL be stored with the beat's image, and the beat's motion SHALL stay inside the crop.

#### Scenario: A landscape photo

- **WHEN** a 4032×3024 photo is imported onto beat 1 and the draft is rendered
- **THEN** beat 1 shows the photo's full height and the middle 42% of its width, with circles still round

#### Scenario: A photo turned by its camera

- **WHEN** a JPEG stored 4032×3024 with EXIF orientation 6 is imported
- **THEN** its crop is worked out from 3024×4032, as it's shown

#### Scenario: An image made at 9:16

- **WHEN** a post's images are all 9:16
- **THEN** its draft has the same frames as before, and an approval given before still stands

#### Scenario: Focus on a 9:16 image

- **WHEN** a 9:16 image is imported with `--focus 0.2,0.5`
- **THEN** it's imported without a focus, and the answer says all of it shows

### Requirement: The answer SHALL say what a crop leaves out

When an imported photo is cropped, `image import` SHALL say what percentage of it is left out and from which sides, and give the `image crop` call that moves it. It SHALL NOT tell the person to crop the photo themselves.

#### Scenario: Told over the chat

- **WHEN** an agent imports a 4:3 photo onto beat 1 over MCP
- **THEN** the answer says 58% is left out, 29% at the left and 29% at the right
- **AND** its `nextSteps` hold `image_crop` with the post and the beat

### Requirement: The user SHALL move a photo's crop without importing it again

`image crop --beat <n> --focus <x,y>` SHALL set which part of a beat's image shows and answer with what is left out. It SHALL refuse, changing nothing, a beat with no image, one that shows a clip or has an AI clip being made, an image that is already 9:16, and a focus that isn't two fractions. A moved crop SHALL make the draft out of date.

#### Scenario: Someone at the left edge

- **WHEN** beat 1 shows a 4:3 photo and `image crop --beat 1 --focus 0,0.5` runs
- **THEN** the draft shows the photo from its left edge, and the answer says 58% is left out at the right

#### Scenario: The same crop again

- **WHEN** `image crop` runs with the focus the beat already has
- **THEN** nothing changes, and an approved draft stays approved

#### Scenario: A beat with a clip

- **WHEN** beat 2 shows a clip and `image crop --beat 2` runs
- **THEN** it exits 2 and names `clip remove`

### Requirement: Every picture of a beat SHALL show the same crop

`draft preview`, `cover render`, `capcut export` and the review page's board SHALL show a beat's photo cropped as the draft does. A slide made from a beat's image SHALL start at the beat's focus. A recorded cover SHALL be out of date for its picture once the crop under it moves.

#### Scenario: A cover of a moved photo

- **WHEN** a cover was drawn from beat 1 and beat 1's crop then moves
- **THEN** `post show` says the cover is out of date for its picture

### Requirement: A photo stretched by an earlier version SHALL stay until it's cropped

An image imported before crops existed SHALL be drawn as it was, and a draft approved with it SHALL stay approved. `draft check` SHALL list it as stretched, with the `image crop` call that fixes it, and say to ask the user first when they approved the draft.

#### Scenario: An approved draft with a stretched photo

- **WHEN** the user approved a draft whose beat 1 shows a 4:3 photo imported by an earlier version
- **THEN** `capcut export` still runs, with the photo as approved
- **AND** `draft check` lists beat 1, and its steps name `image_crop`

### Requirement: An iPhone photo SHALL be taken wherever a picture file is

`image import` on a beat, a slide's `file`, `character add` and `world add` SHALL take a HEIC photo as an upright JPEG with no place, names or camera data. The copy SHALL have the size the photo's header gives, or that size reduced, so part of a photo never passes for the whole.

#### Scenario: A photo from an iPhone

- **WHEN** a HEIC stored 4032×3024 and turned a quarter is imported onto beat 0
- **THEN** beat 0 has an upright 3024×4032 JPEG with no GPS position

#### Scenario: No beat named

- **WHEN** `image import --file photo.heic` runs without `--beat`
- **THEN** it exits 2 and asks which beat it goes on

### Requirement: A photo this computer can't read SHALL come with a way on

When neither ffmpeg nor macOS can read a whole HEIC, the command SHALL fail with `missing-tool`, change nothing, and say how the person saves it as a JPEG on the iPhone.

#### Scenario: An ffmpeg that reads only one tile

- **WHEN** ffmpeg on Linux turns a 4032×3024 HEIC into a 512×512 picture
- **THEN** nothing is imported, and the fix says to share the photo with Most Compatible

### Requirement: An AI clip SHALL be made from the part of the photo that shows

`clip animate` SHALL send the provider the beat's picture as the draft crops it, never the part left out. An AI clip in the history SHALL be picked back only while the beat shows the image and the crop it was made from; otherwise the refusal SHALL give the `image crop` call that moves the crop back.

#### Scenario: A person cropped out

- **WHEN** beat 1's photo is cropped to its left edge and `clip animate --beat 1` sends a request
- **THEN** the picture sent shows only that part

## MODIFIED Requirements

### Requirement: Imported files SHALL be checked by what they hold

`image import` SHALL take only a file whose content is a readable, still JPEG, PNG, WebP or HEIC image, whatever its name, refusing animated images and cut-off files with their reason. `source import` SHALL refuse with `usage` a folder, a file ffmpeg can't read, a file with no audio track, and audio that is silent throughout. Each refusal SHALL name the file given, never a temporary file, and change nothing.

#### Scenario: Text named as an image

- **WHEN** `image import --beat 0 --file notes.png` runs and notes.png holds text
- **THEN** it exits 2
- **AND** beat 0 keeps the image it had

#### Scenario: An animated WebP

- **WHEN** `image import --beat 0 --file loop.webp` runs and loop.webp is animated
- **THEN** it exits 2, saying only a still image can show on a beat

#### Scenario: A landscape photo

- **WHEN** a 4:3 photo is imported onto beat 1
- **THEN** it is imported, cropped to 9:16 at its centre, and the answer says what is left out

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

### Requirement: Imported images SHALL leave their metadata behind

The copy `image import` keeps SHALL hold no text, EXIF, XMP or IPTC metadata (prompts, names, GPS, camera data). Only a HEIC photo SHALL be encoded again, as a JPEG. The copy SHALL keep colour profiles, and a JPEG's rotation. The result SHALL say when metadata was removed.

#### Scenario: A phone photo

- **WHEN** a JPEG with GPS and a rotation of 90° is imported
- **THEN** the kept copy has no GPS, still shows upright, and has the same pixels

#### Scenario: A Midjourney download

- **WHEN** a PNG with its prompt and the user's Midjourney name written into it is imported
- **THEN** the kept copy holds neither
