## ADDED Requirements

### Requirement: Carousel slides SHALL match the platform

`carousel render` SHALL make slides the right size: 1080×1920 for TikTok, and for Instagram 1080×1350 or 1080×1440 as `--aspect` says. Instagram without `--aspect`, and TikTok with one, SHALL be refused. The crop SHALL stay inside its picture. Text a layout lets reach under the platform's own interface SHALL be a warning, never a refusal.

#### Scenario: TikTok

- **WHEN** a carousel is rendered for TikTok
- **THEN** every slide is 1080×1920

#### Scenario: Instagram without a shape

- **WHEN** `carousel render --platform instagram` runs without `--aspect`
- **THEN** it exits 2
- **AND** the fix names `--aspect 4:5` and `--aspect 3:4`

#### Scenario: Text under TikTok's buttons

- **WHEN** a slide's layout puts text where TikTok shows its caption and buttons
- **THEN** `carousel check` passes with a warning naming the edge and how many pixels

### Requirement: Slide text SHALL stay within limits

A carousel SHALL have 5 to 10 slides, the first with the role `hook` and the last `cta`. Each title SHALL be one line of at most 8 words and 60 characters, and each body at most 25 words and 180 characters, counting characters as a reader sees them. `carousel set` and `slide set` SHALL refuse slides that break these, naming each one, and save nothing.

#### Scenario: A long title

- **WHEN** slide 3's title has 12 words
- **THEN** `carousel set` exits 2
- **AND** the error names slide 3 and the limit

#### Scenario: Japanese with no spaces

- **WHEN** slide 2's title is 70 Japanese characters with no spaces
- **THEN** `carousel set` refuses it for the character limit

### Requirement: Carousel checks SHALL report every problem at once

`carousel check --platform` SHALL measure every slide at that platform's size. It SHALL fail, listing every problem, when a slide's text doesn't fit its box or its picture is missing or changed, each problem naming the slide, what is wrong and by how much. Warnings SHALL NOT fail it.

#### Scenario: Two slides too long

- **WHEN** slides 2 and 5 have text taller than their boxes
- **THEN** `carousel check` names both, with how many pixels each is over
- **AND** it exits 1

### Requirement: Rendered slides SHALL come with their parts

`carousel render` SHALL write the slides as PNG, the same crops without text, and `slides.md` with each slide's text. It SHALL replace the platform's folder whole, so no slide from an earlier render is left, and SHALL refuse to replace a folder that holds files a render didn't write.

#### Scenario: Fewer slides than before

- **WHEN** a carousel of 10 slides is cut to 6 and rendered again
- **THEN** `carousel/<platform>/` holds exactly 6 slides

#### Scenario: A file of the user's in the folder

- **WHEN** the user saved their own picture in `carousel/tiktok/` and the slides are rendered again
- **THEN** nothing is rendered, the error names the file, and it is still there

### Requirement: Each slide SHALL own an upright copy of its picture

A slide's picture SHALL be a copy in the post's `images/`, made from a beat's image, a beat's clip frame, an image attempt or a file, turned upright by its orientation and at most 4096 px on its long side, and recorded with its hash. A picture that isn't whole SHALL be refused. When the copy is gone or changed, `carousel check` SHALL name the slide.

#### Scenario: A phone photo stored on its side

- **WHEN** a slide uses a JPEG stored landscape with EXIF orientation 6
- **THEN** its copy is portrait

#### Scenario: A copy deleted by hand

- **WHEN** slide 4's copy is deleted
- **THEN** `carousel check` reports slide 4's image as missing
