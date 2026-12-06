## ADDED Requirements

### Requirement: A draft's memory SHALL grow far less with each image beat

A draft SHALL be rendered in one ffmpeg run that reads each beat's image once and moves every still with one `zoompan`, so its peak memory grows far less with each image beat than with one looping input per beat. Clip beats SHALL keep their own inputs, between the stretches of image beats. Its motion and frame counts SHALL stay as they are.

#### Scenario: Twice as many beats

- **WHEN** the same 66 s draft is rendered with 23 beats and with 46
- **THEN** the second peak is at most 50 % above the first

#### Scenario: Clip beats between images

- **WHEN** a draft of 20 beats, 10 of them clips, is rendered
- **THEN** its peak is at most 10 % above the same draft's with images on every beat

#### Scenario: The post's audio

- **WHEN** a draft with the post's audio is rendered
- **THEN** its audio lasts exactly as long as its video, and is the same as before but for its end
- **AND** its peak is no higher than the same draft's without audio, give or take 10 %

#### Scenario: A long post

- **WHEN** a draft has more than 100 image beats
- **THEN** it renders, each beat with its own motion

### Requirement: A draft's frames SHALL stay the same when its graph changes

Rendering the same beats SHALL give the same frames as one looping input per beat gave, for generated and imported images of any format and size, with clip beats, and with ASS captions. Every beat SHALL get its own frames, also 1-frame beats in a row; every frame SHALL show the Takumi text layer's frame of the same number; and an animated image SHALL show its first frame.

#### Scenario: Generated and imported images

- **WHEN** a draft of generated JPEGs, and one of PNG, WebP and JPEG images of other sizes, is rendered both ways
- **THEN** every frame is the same

#### Scenario: Clip beats and captions

- **WHEN** a draft with clip beats between images, one of them held, and ASS captions is rendered both ways
- **THEN** every frame is the same

#### Scenario: Takumi's text after a cut

- **WHEN** a draft whose cuts fall between whole microseconds is drawn with Takumi
- **THEN** each frame shows the text layer's frame of its own number, also right after a cut

#### Scenario: 1-frame beats in a row

- **WHEN** three 1-frame beats sit between two longer ones
- **THEN** the draft has a frame for each of them

#### Scenario: An animated image

- **WHEN** a beat's image is an animated WebP or PNG
- **THEN** the draft shows its first frame for the whole beat, and the beats after it keep their frames
