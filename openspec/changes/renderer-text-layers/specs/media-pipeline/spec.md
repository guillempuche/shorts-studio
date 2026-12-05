## ADDED Requirements

### Requirement: Every renderer SHALL move a beat the same way

The zoom and position of a beat at each frame SHALL come from one function in the domain. Every renderer SHALL use it, so changing renderer never changes how a beat moves.

#### Scenario: Two renderers

- **WHEN** a draft is rendered with `render.text` set to `ass` and again with `takumi`
- **THEN** each beat has the same zoom and position on every frame

### Requirement: Text SHALL be timed in whole frames

What text shows on a frame SHALL come from one function in the domain, working in whole frames. A caption SHALL show from frame round(start·30) up to, but not including, frame round(end·30). The hook and highlighted words SHALL follow the same rule. ASS captions SHALL snap their times to these frames too.

#### Scenario: A start that falls exactly on a frame

- **WHEN** a caption starts at 3.3 s and the one before it ends at 3.3 s
- **THEN** frame 98 shows the earlier caption and frame 99 the new one
- **AND** no frame shows both

#### Scenario: A start between two frames, with ASS

- **WHEN** a caption starts at 3.316 s and `render.text` is `ass`
- **THEN** the caption first shows on frame 99, as it does with `takumi`

### Requirement: Highlighted words SHALL be the words spoken so far

When `captions.highlight` is on, every word of the caption on screen whose start frame has been reached SHALL take the highlight colour, with both renderers. When it is off, no word SHALL be highlighted.

#### Scenario: Highlight off

- **WHEN** `captions.highlight` isn't set
- **THEN** every caption's words keep one colour

### Requirement: Text layers SHALL go into the draft in one encode

With `render.text` set to `takumi`, Takumi SHALL draw the captions and hook, and ffmpeg SHALL blend them over the beats in the same run that makes the beats, motion and audio. The text layer SHALL have exactly the draft's frame count. A post with no captions and no hook SHALL start no Takumi. The command SHALL still write `captions.srt`.

#### Scenario: A draft with text layers

- **WHEN** `draft render` runs with `render.text` set to `takumi`
- **THEN** the draft is 1080×1920, 30 fps and as long as the audio
- **AND** `captions.srt` is written

#### Scenario: Music with no words or hook

- **WHEN** a music post has no transcript words and no hook
- **THEN** the draft is rendered without starting Takumi

### Requirement: Caption and hook text SHALL never be read as markup

Transcript words, caption fixes and the hook SHALL reach Takumi as text. Characters such as `<`, `&` and quotes SHALL show as themselves.

#### Scenario: A word with an ampersand

- **WHEN** a transcript word is `R&D` and `render.text` is `takumi`
- **THEN** the caption shows `R&D`

### Requirement: A text layer that stops early SHALL fail the render

When Takumi stops before it has drawn the last frame, `draft render` SHALL fail with code `failed`, keep the previous draft, and leave no partial file.

#### Scenario: Takumi crashes halfway

- **WHEN** the text layer stops at frame 900 of 1986
- **THEN** `draft render` exits 1
- **AND** `draft.mp4` is the draft from before

### Requirement: The same input SHALL give the same draft

Rendering the same post twice with the same settings, look, font files and Takumi version SHALL give identical frames.

#### Scenario: Two renders

- **WHEN** a draft is rendered twice without changes, the second time with `--force`
- **THEN** both drafts decode to identical frames

### Requirement: A look change SHALL NOT block exporting an approved draft

The draft SHALL record its text renderer, Takumi's version when it was used, and one hash of the look: layout, look values and the bytes of every font file the text could use. `capcut export` SHALL check only the post's own inputs (audio, transcript and fixes, beats, images, clips, hook), not the look.

#### Scenario: New brand colours after approval

- **WHEN** the brand's accent colour changes after a draft was approved
- **THEN** `capcut export` still exports that draft
- **AND** the next `draft render` renders with the new colour

### Requirement: The CapCut export SHALL keep styled text only when it matches

When Takumi drew the draft's text, `capcut export` SHALL also write `text-overlay.mov`: the captions and hook alone, with transparency, as long as the clips laid end to end. It SHALL be drawn in the export's one render slot. It SHALL do so only while the renderer, version and look hash match what the draft recorded. Otherwise it SHALL leave the overlay out and say why.

#### Scenario: Styled captions

- **WHEN** an approved draft rendered with `takumi` is exported, with the same look
- **THEN** `capcut/text-overlay.mov` has as many frames as the clips laid end to end
- **AND** everything but the text is transparent

#### Scenario: A font file replaced after approval

- **WHEN** the caption font file was replaced after the draft was rendered
- **THEN** the export has no `text-overlay.mov`
- **AND** its output says the look changed since the draft

#### Scenario: Exported where Takumi doesn't load

- **WHEN** an approved draft rendered with `takumi` is exported on a machine without Takumi
- **THEN** the clips, audio and captions are exported without `text-overlay.mov`
- **AND** its output names the fix

### Requirement: Takumi SHALL draw text only in fonts the settings name

With `render.text` set to `takumi`, the text SHALL be drawn in the font files of `captions.fontsDir`: `captions.font` first, the folder's other fonts for letters it lacks, then Takumi's built-in font. Without `captions.fontsDir`, it SHALL use the built-in font. Fonts that can't be used SHALL fail with `missing-tool`, never fall back to another font in silence.

#### Scenario: No fonts folder

- **WHEN** `captions.fontsDir` isn't set
- **THEN** Takumi draws the text in its built-in font

#### Scenario: A family the folder doesn't have

- **WHEN** `captions.font` is "Arial" and `captions.fontsDir` holds only Inter
- **THEN** `draft render` exits 1 with code `missing-tool`
- **AND** the message names the families the folder has

### Requirement: Takumi SHALL draw a font size as large as libass

A size in `captions.fontSize` SHALL draw as large with `takumi` as with `ass`, whatever the font, so changing renderer never rewraps a caption.

#### Scenario: A font taller than Arial

- **WHEN** the caption font's height is 1.39 em, as Arial Unicode's is
- **THEN** both renderers draw a caption at the same size and wrap it at the same word

### Requirement: Missing characters SHALL be named

When no font in the chain draws a character of the captions or hook, `draft render` SHALL still render, and say which characters show as boxes.

#### Scenario: An emoji no font draws

- **WHEN** a caption has 🔥 and no font in the chain draws it
- **THEN** the draft renders
- **AND** `draft render` says which characters show as boxes
