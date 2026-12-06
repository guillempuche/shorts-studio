## ADDED Requirements

### Requirement: Covers SHALL keep the hook where each platform shows it

`cover render` SHALL draw a 1080×1920 cover with the hook over the chosen frame or image, using the brand's cover layout (`look.coverLayout`) or `--layout`. For Instagram, the hook SHALL sit inside the centred 3:4 crop (1080×1440) that the profile grid shows, or the cover SHALL be refused naming by how many pixels. For TikTok, text outside that crop SHALL be a warning.

#### Scenario: An Instagram cover

- **WHEN** a cover is rendered for Instagram
- **THEN** the cover is 1080×1920
- **AND** the hook's text lies inside the centred 1080×1440 area

#### Scenario: A layout reaching above the grid

- **WHEN** the cover layout's text would reach above y 240
- **THEN** an Instagram cover exits 1 with code `problems`, naming the pixels
- **AND** a TikTok cover is drawn, with a warning

### Requirement: A cover's picture SHALL have no other text

The picture under a cover's hook SHALL come from a beat's image (at its zoom for `--at`, as it is for `--beat`) or a beat's clip, never from `draft.mp4`, whose frames carry captions and the hook. With neither `--at` nor `--beat`, it SHALL be the picture of the platform's last cover, or a usage error naming both.

#### Scenario: A cover from 0:02

- **WHEN** `cover render --at 0:02` runs and the draft shows the hook and a caption at 0:02
- **THEN** the cover shows only its own hook over the picture

### Requirement: A cover SHALL know its hook

`cover render` SHALL take its text from `--text` when given, then the platform's copy hook (`copy set`), then the script's hook. With none of them it SHALL exit 2, naming all three.

#### Scenario: A music post with no hook

- **WHEN** a post has no copy hook and no script hook, and `--text` isn't given
- **THEN** `cover render` exits 2
- **AND** the fix names `copy set`, `script set --hook` and `--text`

#### Scenario: --text and a copy hook

- **WHEN** a post has a copy hook for Instagram and `cover render --platform instagram --text "…"` runs
- **THEN** the cover shows `--text`'s hook

### Requirement: Covers SHALL be recorded and kept

`cover render` SHALL record each cover in `post.json` (its file and hash, hook and where it came from, picture, layout and look). `post show` SHALL say why a recorded cover is out of date: its hook, its picture, its look or its file. A `covers/<platform>.png` that isn't the recorded cover SHALL be kept, refused with `conflict`, unless `--force`.

#### Scenario: The copy's hook changes

- **WHEN** a cover was drawn from the copy's hook and `copy set` gives the platform another hook
- **THEN** `post show` says the cover is out of date for its hook

#### Scenario: A cover made by hand

- **WHEN** `covers/instagram.png` was made in another app and `cover render --platform instagram` runs
- **THEN** it exits 1 with code `conflict` and the file is kept
- **AND** with `--force` the cover is drawn over it
