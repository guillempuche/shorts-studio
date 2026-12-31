# media-pipeline Specification

## Purpose

How audio becomes a draft ready for review. shorts-studio imports the audio and transcribes it with the time of each word. It splits the audio into beats and makes one image per beat. Then FFmpeg renders the draft with the captions burned in.

## Requirements

### Requirement: Imported audio SHALL be converted to one format

`source import` SHALL convert any audio or video file to AAC in `audio/audio-<hash>.m4a`, named from its content. It SHALL record the audio's path, duration and hash, its origin (`mine`, `others`, `ai`) and its kind (`speech`, `music`).

#### Scenario: A video file

- **WHEN** an MP4 is imported
- **THEN** only its audio track is kept, as AAC in the file `post.json` names

#### Scenario: The same file with another origin

- **WHEN** a file is imported again with another origin
- **THEN** the post's audio keeps its file and hash, and only the origin changes
- **AND** its draft and review still count

### Requirement: Transcripts SHALL hold the time of each word

`audio transcribe` SHALL store every word with its start and end. It SHALL detect the language itself unless one is given. It SHALL skip the work when the transcript is up to date.

#### Scenario: Running it again

- **WHEN** it runs again with the same audio and language
- **THEN** nothing is sent to the provider

### Requirement: Beats SHALL cover the whole audio and cut between phrases

`beat plan` SHALL cut speech into beats of about 1.5–3 s, at pauses or sentence ends. The beats SHALL run back to back from 0 to the end of the audio, never past it. A silence longer than a beat, before the first word, between words or before the last word, SHALL be cut into beats of its own, and the next beat SHALL start when speech starts again. Audio without words SHALL be cut into beats of equal length. Planning again over a plan that has prompts SHALL need `--force`.

#### Scenario: Steady speech

- **WHEN** beats are planned for steady speech
- **THEN** every beat but the last lasts 1.5 to about 3 seconds
- **AND** there are no gaps between beats

#### Scenario: Music before the first word

- **WHEN** the first word is spoken 10 seconds in
- **THEN** the first 10 seconds are cut into beats of about 1.5–3 s
- **AND** a beat starts when the first word does

#### Scenario: A short phrase before a long pause

- **WHEN** a one-word sentence is followed by 8 seconds of silence
- **THEN** no beat lasts longer than about 3 seconds
- **AND** a beat starts when speech starts again

#### Scenario: A word that ends after the audio

- **WHEN** the transcript's last word ends after the audio does
- **THEN** the last beat ends where the audio ends

### Requirement: Drafts SHALL stay in sync with the audio

`draft render` SHALL make a 1080×1920, 30 fps MP4 as long as the audio. Each beat SHALL get round(end·30) − round(start·30) frames. Captions of a few words each SHALL be burned in near the bottom of the safe zone. The command SHALL also write `captions.srt`.

#### Scenario: Frame counts

- **WHEN** a beat starts or ends between two frames
- **THEN** the frames still add up to the audio's length

### Requirement: Beat lengths SHALL follow the story moment

`beat plan --by-moment` SHALL cut the audio again so that each moment's beats fit that moment's length range. It SHALL still cut between words and cover the whole audio. It SHALL keep each beat's moment and drop its prompt.

#### Scenario: A vulnerable stretch

- **WHEN** a stretch of speech is marked `vulnerable` and cut again
- **THEN** its beats last about 4–6 seconds where the words allow

### Requirement: Motion SHALL follow the story moment

Each beat SHALL move the way its moment calls for, or the way its override says. Motions SHALL come from a fixed list. A beat SHALL never move past the image's edges.

#### Scenario: A twist

- **WHEN** a beat's moment is `twist`
- **THEN** it zooms in fast, within about half a second
- **AND** then holds still

#### Scenario: No moment

- **WHEN** a beat has no moment
- **THEN** it moves in slowly, in the same direction as the beats next to it

### Requirement: Captions SHALL stay within reading limits and safe zones

Each caption SHALL show at most 4 words, about 42 characters and about 17 characters per second. It SHALL stay on screen for at least 0.8 s. A single word SHALL never stand alone, unless it ends the audio or joining it would pass these limits or a pause. A caption SHALL never span a pause. Captions SHALL stay clear of the bottom 672 px and the right-hand 140 px of a 1080×1920 frame.

#### Scenario: A lone last word

- **WHEN** grouping would leave one word on its own mid-sentence
- **THEN** it joins the caption before it

#### Scenario: A lone word after four words

- **WHEN** a lone word follows a caption that already has 4 words
- **THEN** it doesn't join that caption

#### Scenario: A lone word after a pause

- **WHEN** a lone word follows a sentence after 5 seconds of silence
- **THEN** it doesn't join the caption before the silence
- **AND** no caption stays on screen through the silence

### Requirement: The CapCut export SHALL rebuild the draft with the same timing

`capcut export` SHALL work only on a draft whose current review approves it, also after the final video, and that is up to date with the post's beats, images, captions and audio. It SHALL write one clip per beat, in order, each with its motion and exactly the frames that beat has in the draft. It SHALL also write the audio, `captions.srt`, a clean draft (without burned-in captions) and a README with the steps to follow in CapCut.

#### Scenario: Audio from someone else's reel

- **WHEN** the post's audio origin is `others`
- **THEN** no audio file is exported
- **AND** the clean draft has no audio track

#### Scenario: Frame counts

- **WHEN** the clips are placed back to back
- **THEN** they have as many frames as the draft

#### Scenario: A draft that isn't approved

- **WHEN** the CapCut export runs on a draft the user hasn't approved
- **THEN** nothing is exported
- **AND** it fails with code `needs-approval`

#### Scenario: Beats changed after approval

- **WHEN** a beat's story moment changes after the draft was approved
- **AND** the CapCut export runs
- **THEN** nothing is exported
- **AND** it fails with code `stale`
- **AND** the fix names `draft render`

#### Scenario: Exporting again after the final video

- **WHEN** `capcut export` runs on a post that has a final video and whose current review approves the draft
- **THEN** the clips are exported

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

### Requirement: Beats SHALL be cut from the current transcript

`beat plan` SHALL refuse with `stale` while the post's transcript wasn't made from its audio, naming `audio transcribe`. Beats cut from the current transcript, or from the audio for music, SHALL count as up to date, also after a re-cut by moment, so `beat plan` without `--force` keeps them. `beat plan --by-moment` SHALL refuse while the beats aren't up to date.

#### Scenario: New audio

- **WHEN** `beat plan` runs after new audio was imported and before it was transcribed
- **THEN** the beats are unchanged
- **AND** it fails with `stale`, and its fix names `audio transcribe`

#### Scenario: A plain plan after a re-cut

- **WHEN** `beat plan` runs without `--by-moment` on beats re-cut by moment from the current transcript
- **THEN** it reports the plan up to date
- **AND** every beat and prompt is kept

#### Scenario: A transcript made again with other words

- **WHEN** `beat plan` runs on beats with prompts, after the transcript was made again with other words
- **THEN** the beats are unchanged
- **AND** it fails with `stale`, saying the beats were cut from an earlier transcript and how many prompts planning again drops

### Requirement: A draft SHALL be rendered only from up-to-date parts

`draft render` SHALL refuse with `stale`, naming what's out of date and with the post's next step as its fix, while the transcript or the beats are out of date, or a beat's image doesn't match its prompt and seed or has a request in flight. It SHALL refuse with `not-found`, naming the beat, when an image's file is gone.

#### Scenario: A prompt changed after its image

- **WHEN** beat 1's prompt changed after its image was made and `draft render` runs
- **THEN** nothing is rendered
- **AND** it fails with `stale`, naming beat 1

#### Scenario: An image file that's gone

- **WHEN** beat 1's generated image file was deleted and `draft render` runs
- **THEN** nothing is rendered
- **AND** it fails with `not-found`, and its fix names `image generate --post <slug> --beat 1 --dry-run`

#### Scenario: A request in flight

- **WHEN** beat 0 has an image request that was sent and not yet saved, and `draft render` runs
- **THEN** nothing is rendered
- **AND** it fails with `stale`, and its fix names `image generate`, which picks the request up without paying again

### Requirement: Transcription without words SHALL point at music

When the transcription provider finds no words in the audio, the error's fix SHALL say to import the audio again with kind `music` if it has no speech.

#### Scenario: An instrumental track imported as speech

- **WHEN** `audio transcribe` runs on an instrumental track imported as speech
- **THEN** it fails
- **AND** its fix names `source import` with `--kind music`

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

### Requirement: A beat SHALL show an image or a clip

When a beat has a clip, the draft SHALL show the clip from its start, cropped to 1080×1920 at its focus, with no zoom or pan, for exactly the beat's frames: round(end·30) − round(start·30). A beat with a clip SHALL need no image or prompt. A beat without a clip SHALL show its image as today.

#### Scenario: A clip on beat 3

- **WHEN** beat 3 has a clip starting at 2.5 s and the draft is rendered
- **THEN** beat 3 shows the clip from 2.5 s for exactly beat 3's frames
- **AND** the other beats show their images with their motion

#### Scenario: Footage only

- **WHEN** every beat has a clip and none has an image
- **THEN** `draft render` renders the draft

### Requirement: Images SHALL NOT be paid for on clip beats

`image generate` SHALL skip beats that have a clip, unless a beat is named with `--beat`.

#### Scenario: A post with some clips

- **WHEN** beats 2 and 5 have clips and `image generate` runs with `--yes`
- **THEN** no image is requested for beats 2 and 5

### Requirement: Imported clips SHALL be converted once

`clip import` SHALL convert a clip once into a working copy: upright, 30 fps at a steady rate, standard dynamic range, scaled so a 1080×1920 crop fits whole, from its start to at most 60 s later. HDR footage SHALL be converted with `zscale`; when ffmpeg lacks it, or can't convert it, the import SHALL fail with code `missing-tool` and its fix. A file with no video SHALL be refused.

#### Scenario: An iPhone clip in HDR

- **WHEN** an HLG clip recorded at 60 fps is imported
- **THEN** its working copy is SDR at 30 fps

#### Scenario: A landscape clip

- **WHEN** a 1920×1080 clip is imported
- **THEN** its working copy is at least 1080 wide and 1920 tall after scaling
- **AND** `clip import` reports that the crop keeps about a third of the width

### Requirement: A clip SHALL cover its beat

A clip SHALL last at least from its start to the end of its beat, unless `--hold` was given, which keeps its last frame for the rest of the beat. `clip import` and `draft render` SHALL refuse a clip that's too short, naming the beat and the fixes.

#### Scenario: A beat that grew

- **WHEN** a re-cut keeps beat 3's clip on a beat that now lasts 5 s, and the clip has 4 s left after its start
- **THEN** `draft render` exits 1
- **AND** the fix names an earlier start, a shorter beat or `--hold`

### Requirement: Cutting the beats again SHALL keep clips only where they still start

When beats are cut again, a clip SHALL stay on the new beat that starts on the same frame as its old beat, and every other clip SHALL be dropped, with the command naming them. Dropping a clip SHALL need `--force`, as dropping prompts does. Working copies SHALL stay in `clips/`.

#### Scenario: Re-cut by moment

- **WHEN** beat 3 had a clip and no new beat starts on beat 3's old first frame
- **THEN** `beat plan --by-moment --force` names beat 3's clip as dropped
- **AND** its working copy is still in `clips/`

#### Scenario: Re-cut without --force

- **WHEN** beat 3 had a clip, no new beat starts on beat 3's old first frame, and `beat plan --by-moment` runs without `--force`
- **THEN** it exits 1, naming beat 3's clip and `--force`
- **AND** the beats are as they were

### Requirement: A clip's own sound SHALL be muted unless asked for

A clip's sound SHALL be left out of the draft unless the beat says `under`, which mixes it under the post's audio at a fixed level. Sound from a clip with origin `others` SHALL never be used, and `capcut export --mute` SHALL leave out every clip's sound.

#### Scenario: Ambient sound

- **WHEN** beat 5's clip is set to `under`
- **THEN** its sound plays during beat 5, quieter than the voice

### Requirement: A clip SHALL come off a beat on request

`clip remove` SHALL take a beat's clip off, so the beat shows its image again, and SHALL keep the working copy in `clips/`.

#### Scenario: Back to the image

- **WHEN** beat 2 has a clip and an image, and `clip remove --beat 2` runs
- **THEN** the draft shows beat 2's image again
- **AND** the working copy is still in `clips/`

### Requirement: Text SHALL be drawn only with font files

Text drawn by Takumi (captions, slides, covers, previews) SHALL use fonts loaded from files: the data folder's `fonts/` or the fonts shipped with shorts-studio. A font that isn't there SHALL never be looked up by name on the system or downloaded while drawing. Missing letters SHALL fall back through the look's families, then the shipped ones.

#### Scenario: Another machine

- **WHEN** the same post is drawn on two machines with the same `fonts/` and `brand.json`
- **THEN** both use the same font files

#### Scenario: A missing letter

- **WHEN** the brand's font has no Japanese letters and a caption is in Japanese
- **THEN** the caption uses the next font in the fallback list that has them

### Requirement: A draft's look SHALL cover the font bytes it was drawn with

Each font file SHALL be read once per render, and the draft's look SHALL hash the bytes read, for every file a fallback chain can reach and no other. `draft render` SHALL name the letters of the captions and hook that no font file has.

#### Scenario: A font the look doesn't name

- **WHEN** a font file of a family the look doesn't name is added to `fonts/`
- **THEN** no draft's look changes

#### Scenario: A brand font replaced

- **WHEN** the caption family's file in `fonts/` is replaced with `font add --replace`
- **THEN** a draft waiting for review renders again

### Requirement: A named font SHALL have a file or stop the drawing

When a valid `brand.json` names a font family that has no file in `fonts/` or among the shipped fonts, every command that draws text SHALL fail with code `missing-tool`, naming the family and `font add`. With `render.text` set to `ass`, the caption family SHALL need a file too.

#### Scenario: A font named but not added

- **WHEN** `brand.json` names "Lora" for captions and there is no Lora file
- **THEN** `draft render` exits 1 with code `missing-tool`, naming Lora and `font add`
- **AND** nothing is drawn in another font

### Requirement: The shipped font SHALL be the default

When neither `brand.json` nor `config.json` names a caption font, captions SHALL use the shipped Inter with both renderers.

#### Scenario: A fresh install

- **WHEN** no caption font is set and a draft is rendered with `ass`
- **THEN** the captions are drawn in Inter from the shipped file, which libass reads from a folder in the machine's cache through ffmpeg's `fontsdir`

### Requirement: Text SHALL use a layout from a fixed list

Every caption style, slide and cover SHALL name a layout from the shipped list or from the data folder's `layouts/`. Each layout SHALL declare its text boxes, as data: where each stack hangs, and each box's font role, size, style (`outline`, `boxed` or `plain`) and most lines. Commands SHALL refuse a layout name that isn't known, and a layout in `layouts/` SHALL NOT reuse a shipped layout's name. With `render.text` set to `ass`, the caption layout SHALL be `bold-outline`.

#### Scenario: An unknown layout

- **WHEN** a layout check names the layout `photo-left`, which doesn't exist
- **THEN** `layout check` exits 2
- **AND** the error lists the layouts there are

#### Scenario: Boxed captions with ASS

- **WHEN** brand.json's look names the caption layout `boxed` and `render.text` is `ass`
- **THEN** `draft render` exits 2, saying `boxed` needs `render.text` `takumi`

### Requirement: Music SHALL get beats from its rhythm

For audio of kind `music`, `beat plan` SHALL place beats at the start of each note or hit, or on the music's beat, when a detector for them is available. Otherwise it SHALL cut the audio into beats of equal length.

#### Scenario: No detector installed

- **WHEN** aubio isn't installed
- **THEN** the plan uses beats of equal length
- **AND** it says so

### Requirement: The script SHALL choose its voices

`audio voice` SHALL read each line with the voice the script names for it, from the voice library in `brand.json`. It SHALL refuse a voice that isn't in the library or doesn't list the post's language.

#### Scenario: Two speakers

- **WHEN** the script names `deep-narrator` and one line says `[voice: bright-young]`
- **THEN** that line is spoken by `bright-young` and the rest by `deep-narrator`

#### Scenario: Changing the voice after approval

- **WHEN** the script's voice changes after it was approved
- **THEN** the script needs approving again before any audio is made

### Requirement: An animated clip SHALL fill its beat

`clip animate` SHALL ask the model for the shortest length it offers that covers the beat plus one frame, convert the result like an imported clip, and save it as the beat's clip with origin `ai` and its sound muted. A result up to 0.5 s short SHALL be saved with `hold`. When no length covers the beat, it SHALL refuse before spending, naming the beat and the longest length.

#### Scenario: A 6-second beat

- **WHEN** a model offers 5 s and 10 s clips and beat 0 lasts 6 s
- **THEN** `clip animate` asks for 10 s
- **AND** the draft shows the clip's first 6 s on beat 0

#### Scenario: A clip that arrives short

- **WHEN** beat 2 lasts 4.9 s, the model is asked for 5 s, and the clip arrives at 4.8 s
- **THEN** it's saved with `hold`, and its last frame fills the rest of the beat

### Requirement: An AI clip SHALL go stale with its image

An AI clip SHALL record the hash of the image it was made from. When the beat's image changes, the clip SHALL count as out of date: `post show` SHALL say so and `draft render` SHALL refuse it until it's animated again or removed.

#### Scenario: A rerolled image

- **WHEN** beat 0 was animated and then `image generate --beat 0 --reroll` runs
- **THEN** `post show` says beat 0's clip is out of date
- **AND** `draft render` refuses with `conflict`, naming `clip animate` and `clip remove`

### Requirement: AI clips SHALL be kept as attempts

Every AI clip SHALL be kept in the post's history as an attempt with job `clip`, its video in a file of its own. `attempt pick` SHALL put an earlier clip back on its beat while the beat shows the image it was made from, and `post archive` SHALL keep the beat's current clip.

#### Scenario: Picking the first clip back

- **WHEN** beat 0 was animated twice and the user picks the first clip
- **THEN** beat 0 shows the first clip again, and the history records it as kept

#### Scenario: A clip of another image

- **WHEN** beat 0's image was made again after its clip
- **THEN** `attempt pick` of that clip refuses with `conflict`

### Requirement: Audio made from the approved script SHALL NOT need approving again

A voice-over from `audio voice`, or music from `audio music`, SHALL record the script it was made from. While that script is the approved one, the new audio SHALL NOT count as a change to approve; the image prompts written after it still need the user's approval before images.

#### Scenario: Transcribing a voice-over

- **WHEN** the user approved a script with a voice, and `audio voice` made its voice-over
- **THEN** `post show`'s next step is `audio transcribe`, not `script approve`

### Requirement: Music under a voice-over SHALL sit beneath it

`audio music --under` SHALL make music a second longer than the voice-over, set `MUSIC.underVoiceLu` under the voice's loudness. The draft SHALL mix it beneath the voice, ducking it while the voice speaks, without changing how the pictures are rendered; the CapCut export SHALL write it as its own `music.m4a`.

#### Scenario: A post with a bed

- **WHEN** a post has a voice-over and a bed, and its draft is rendered
- **THEN** the draft's audio holds both, the bed ducked under the voice
- **AND** `capcut export` writes `audio.m4a` and `music.m4a`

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

### Requirement: Caption fixes SHALL keep word timings

`caption fix` SHALL change a word's text and keep its start and end. It SHALL refuse empty text; `--drop` SHALL remove the word instead, and a caption left with no words SHALL be dropped. `caption break` SHALL end a caption after a word, or with `--join` take that break away. Fixes SHALL be stored apart from the transcript, keyed to its hash, and be part of the draft's input hash and `captions.srt`.

#### Scenario: A misspelt name

- **WHEN** `caption fix --word 41 --text Cristina` runs and the draft is rendered again
- **THEN** word 41 shows as "Cristina" at the same frames as before

#### Scenario: A filler word

- **WHEN** `caption fix --word 7 --drop` runs on "um"
- **THEN** no caption shows word 7

### Requirement: A fix SHALL move only its own caption

Captions SHALL be grouped from the transcript's own words, then the breaks and fixes applied, so a fix never regroups other captions. Every render and `draft check` SHALL apply all fixes and breaks together and report each caption over its reading limits.

#### Scenario: A longer word after a join

- **WHEN** a join puts two words into one caption and a fix then makes it 45 characters
- **THEN** `draft check` reports that caption as over the 42-character limit
- **AND** no other caption changes

### Requirement: Fixes SHALL never land on the wrong words

When a post's transcript changes, its caption fixes SHALL no longer apply. `post show` SHALL say how many there are, and the next fix SHALL replace them.

#### Scenario: New audio

- **WHEN** the audio is replaced and transcribed again
- **THEN** the old caption fixes no longer apply
- **AND** `post show` says how many there are

### Requirement: Fixes SHALL stop at the user's decision

Caption fixes and breaks SHALL be refused with `conflict` once the user approved the draft, or the post is finalized, published or archived, naming `post review --decision fix` as how the user reopens it.

#### Scenario: An approved draft

- **WHEN** the agent runs `caption fix` on a post whose draft the user approved
- **THEN** it exits 1 with `conflict`
- **AND** the captions are unchanged

### Requirement: The CapCut export SHALL point to the copy

The CapCut export's README SHALL say that the text to paste for each platform is in the post's `copy.md`, which `copy set` writes, whether the copy is set before or after the export.

#### Scenario: Copy set after the export

- **WHEN** `capcut export` runs on a post with no copy yet
- **THEN** its README names `copy.md` and `copy set`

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

### Requirement: Audio longer than a platform's limit SHALL be reported

Every step that knows a post's length SHALL warn, without failing and without changing its next step, when the post runs past the limit of a platform it's for, naming the platform, the limit and the seconds over, with the step that fixes it. A post with copy SHALL be checked against the platforms it has copy for, and one without copy against every platform. A length within every limit SHALL bring no warning.

#### Scenario: A 200-second recording

- **WHEN** `source import` takes a 200 s recording into a post with no copy
- **THEN** it succeeds and warns that YouTube Shorts and Instagram Reels recommendation stop at 180 s, 20 s over, each fix the user's

#### Scenario: A 60-second recording

- **WHEN** `source import` takes a 60 s recording
- **THEN** no length warning is given

#### Scenario: Only the post's platforms

- **WHEN** a post with copy for TikTok only takes a 200 s recording
- **THEN** no length warning is given, since TikTok's limit is 600 s

#### Scenario: A script too long to read in 180 s

- **WHEN** `script set` saves a voice-over script of 600 words
- **THEN** it warns, marked as an estimate, that it runs about 45 s past 180 s, with `script set` as the agent's fix

#### Scenario: Music asked for too long

- **WHEN** `audio music --dry-run` is asked for 200 s of music as the post's audio
- **THEN** it warns before anything is spent, with a dry run of 180 s as the agent's fix

#### Scenario: A long draft is checked

- **WHEN** `draft check` checks a 200 s draft with nothing else wrong
- **THEN** it passes, exiting 0, with the length as a warning

#### Scenario: A finished video trimmed in CapCut

- **WHEN** a post with 200 s of audio is finalized as a 175 s video
- **THEN** `post show` gives no length warning, going by the final video

### Requirement: A CapCut project file SHALL be an experiment beside the plain export

`capcut export` SHALL write a CapCut desktop project only when its experiment flag (`--project`) is given, next to the plain export, which it SHALL always write too. A project file that can't be written SHALL be reported, and SHALL NOT fail the export.

#### Scenario: Without the flag

- **WHEN** `capcut export` runs without `--project`
- **THEN** no project is written, and the result says nothing of one

#### Scenario: The experiment fails

- **WHEN** `capcut export` runs with the experiment flag and the project file can't be written
- **THEN** the clips, audio, captions and README are written
- **AND** the result says why there is no project file
- **AND** nothing is left of a half-written project

### Requirement: The CapCut project SHALL hold the export's timeline

The project SHALL hold every beat's clip in order, the audio and music each on a track from 0, and the captions as text. When the export has the text overlay, it SHALL go on a track above the clips, with the captions hidden under it. Each export SHALL name its project after the post and the time, so a new one never replaces a project the user already copied into CapCut.

#### Scenario: With the flag

- **WHEN** `capcut export` runs with `--project`
- **THEN** the clips, audio, captions, clean draft and README are written
- **AND** `capcut/project/<slug>-<yyyymmdd-hhmmss>/` holds the project, its media at their absolute paths in the export
- **AND** the README's first step says how to copy it into CapCut's projects folder

### Requirement: The CapCut project SHALL warn about another CapCut version

When the installed CapCut desktop is another release than the one the project is written for, the result SHALL warn, and the project SHALL still be written.

#### Scenario: Another CapCut version is installed

- **WHEN** `capcut export --project` runs where the installed CapCut desktop is another release than the one the project is written for
- **THEN** the project is written
- **AND** the result warns, naming both versions and the plain export as the way back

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

### Requirement: A beat SHALL name only characters that have pictures

`beat set` SHALL accept a list of character names per beat and SHALL refuse with `usage`, saving nothing, a name with no reference pictures in the data folder, suggesting the closest name.

#### Scenario: An unknown character

- **WHEN** `beat set` names character "mara" and only "maria" has pictures
- **THEN** it fails with `usage`, suggesting "maria", and saves nothing

### Requirement: Reference pictures SHALL be sent only to models that take them

`image generate` SHALL send a beat's reference pictures with its request, in the field the model declares. For a beat with characters and a model that declares no reference field, it SHALL refuse before reserving anything, naming the models that take references.

#### Scenario: A model without references

- **WHEN** `image generate` runs with `flux-schnell` on a post whose beat 2 names a character
- **THEN** it fails before reserving, naming beat 2 and the models that take references

#### Scenario: More pictures than the model takes

- **WHEN** a beat's approved pictures outnumber the model's `maxPictures`, or pass 8 MB
- **THEN** `image generate` fails with `usage` before reserving, naming the beat

### Requirement: Reference pictures SHALL be part of what the user approves

A beat's characters and the hash of each of their reference pictures SHALL be part of the approved script, and a run SHALL send exactly the approved pictures, plus, for a beat that continues from the one before, that beat's current image. Changing a beat's characters SHALL need `script approve` again, an approved picture that is gone or changed SHALL stop the run with `needs-approval` before anything is reserved, and an image made from other references SHALL be out of date.

#### Scenario: A new angle added

- **WHEN** a picture is added to a character that an approved beat names
- **THEN** `image generate` still sends only the approved pictures, and `post show` says the new one goes once the user approves again

#### Scenario: An approved picture changed by hand

- **WHEN** an approved picture's file is overwritten
- **THEN** `image generate` fails with `needs-approval`, naming the file, and nothing is reserved

#### Scenario: A continuing beat

- **WHEN** beat 4 continues from beat 3 and names an approved character
- **THEN** `image generate` sends the character's approved pictures and beat 3's current image, and nothing else

### Requirement: Nano Banana 3 SHALL be the default image model

FAL SHALL offer `nano-banana-3`, which makes 9:16 images at 2K and takes up to 14 reference pictures. When neither `config.json`'s `image.model` nor `SHORTS_IMAGE_MODEL` names a model, images SHALL be made with `nano-banana-3`. A model either of them names SHALL still be used.

#### Scenario: No model configured

- **WHEN** `image generate --dry-run` runs with no `image.model` in `config.json` and no `SHORTS_IMAGE_MODEL`
- **THEN** it prices each image at `nano-banana-3`
- **AND** `models list` marks `nano-banana-3` as the image model in use

#### Scenario: A model the user chose

- **WHEN** `config.json` sets `image.model` to `flux-schnell`
- **THEN** images are still made with `flux-schnell`

### Requirement: The draft SHALL follow each beat's world hints

A beat's world MAY set a motion speed (0.5 to 2 times its moment's speed), a colour grade, grain and glow from fixed lists, and a cut into each of its beats (hard cut, crossfade, dip to white). The draft SHALL apply them to that beat only, and SHALL change no frame outside that beat's frames and its cut. A beat with no world, or a world without hints, SHALL render as before. A beat SHALL still never move past its image's edges.

#### Scenario: A slower world

- **WHEN** a beat's moment is `setup` and its world sets motion speed 0.5
- **THEN** the beat moves at half the speed `setup` gives

#### Scenario: Cutting into another world

- **WHEN** beat 4 is in a world that cuts with a crossfade and beat 3 is in another world
- **THEN** the draft crossfades from beat 3 into beat 4, and the beats' start times don't move

#### Scenario: No hints

- **WHEN** no beat has a world with hints
- **THEN** the draft's frames are the same as before this change

### Requirement: The CapCut export SHALL keep each beat's world look

`capcut export` SHALL bake each beat's grade, grain and glow into that beat's clip, and SHALL list in `capcut/README.txt` each beat whose cut it couldn't carry.

#### Scenario: A crossfade in the export

- **WHEN** a beat's world cuts with a crossfade
- **THEN** the export still succeeds, that beat's clip carries its grade, and the README names the beat and its cut

### Requirement: A world's draft hints SHALL be part of the draft's own inputs

A world MAY hold a motion speed, a grade, grain, glow and a cut, and the World schema SHALL refuse other values. A world that can't be read SHALL NOT make out of date a draft rendered without hints. The hints each beat resolves to SHALL join the draft's own inputs, so a change to them makes the draft out of date, needs a new review, and stops exports until then, while its images stay current.

#### Scenario: A new grade after review

- **WHEN** the grade of the post's world changes after the draft was approved
- **THEN** the draft is out of date, the post waits for a new render and review, and its images are not out of date

### Requirement: Imported images SHALL leave their metadata behind

The copy `image import` keeps SHALL hold no text, EXIF, XMP or IPTC metadata (prompts, names, GPS, camera data), without being re-encoded. It SHALL keep colour profiles, and a JPEG's rotation. The result SHALL say when metadata was removed.

#### Scenario: A phone photo

- **WHEN** a JPEG with GPS and a rotation of 90° is imported
- **THEN** the kept copy has no GPS, still shows upright, and has the same pixels

#### Scenario: A Midjourney download

- **WHEN** a PNG with its prompt and the user's Midjourney name written into it is imported
- **THEN** the kept copy holds neither

### Requirement: A still SHALL need only its own beat's world

`cover render` and `draft preview --at` SHALL read only the world of the beat they draw, and SHALL work while another beat's world can't be read; the preview SHALL then say so in `stale` and leave out `inputHash`. When the beat's own world can't be read they SHALL stop, naming its fix. `draft preview --sheet` draws every beat, so it SHALL stop when any world in use can't be read.

#### Scenario: Another beat's world is broken

- **WHEN** beat 3's world is broken and `cover render --beat 0` or `draft preview --at 0:00` runs, beat 0 being in another world
- **THEN** the picture is drawn with beat 0's look
- **AND** the preview's `stale` names the broken world, and it gives no `inputHash`

#### Scenario: Its own world is broken

- **WHEN** beat 3's world is broken and `cover render --beat 3` runs
- **THEN** nothing is drawn, and the error names the world's fix

#### Scenario: A sheet

- **WHEN** beat 3's world is broken and `draft preview --sheet` runs
- **THEN** nothing is drawn, and the error names the world's fix

### Requirement: Takumi SHALL draw each line in reading order

Captions, hooks, slides and covers drawn by Takumi SHALL show the words of each line in the order Unicode's bidirectional algorithm gives for the whole text. Punctuation and brackets SHALL follow the same rules, and a highlighted word SHALL keep its colour. Lines SHALL break where they would in reading order. A word too long for a line SHALL be broken by Takumi, on lines of its own.

#### Scenario: An English name in Arabic

- **WHEN** Takumi draws the caption "أحب New York كثيرا"
- **THEN** the Arabic runs from the right
- **AND** "New" is on the left of "York"

#### Scenario: An Arabic phrase in English

- **WHEN** Takumi draws "Say مرحبا بالعالم, ok?"
- **THEN** the phrase's first word is on its right
- **AND** the comma is on the phrase's right, before "ok?"

#### Scenario: A phrase over two lines

- **WHEN** an English title inside an Arabic caption breaks over two lines
- **THEN** its words read in order on both
- **AND** the caption takes no more lines than before

#### Scenario: A link too long for a line

- **WHEN** an Arabic slide title holds a link that takes two lines by itself
- **THEN** the lines before and after the link still run from the right

#### Scenario: A boxed caption over two lines

- **WHEN** a boxed Hebrew caption takes two lines
- **THEN** its box is as wide as that of an English caption of two lines

### Requirement: Takumi SHALL count a line once, whatever its fonts

Text measured with Takumi SHALL count as many lines as it's drawn on, also when a line takes letters from more than one font.

#### Scenario: A Hebrew font with Inter

- **WHEN** a caption of Hebrew and English words fits on one line, and its letters come from two fonts
- **THEN** it's measured as one line
- **AND** `draft check` reports no text past its box

### Requirement: Text order SHALL change only the looks it applies to

How Takumi orders text SHALL be part of a draft's, cover's or carousel's look only when one of its texts has right-to-left letters and something else: other letters, digits, punctuation or emoji. Captions that can't be read SHALL NOT count as a changed look.

#### Scenario: A cover in Catalan

- **WHEN** a cover with a Catalan hook was drawn before this change
- **THEN** `post show` still says it's up to date

#### Scenario: A cover with Arabic words alone

- **WHEN** a cover whose hook is Arabic words and spaces, with no mark or digit, was drawn before this change
- **THEN** `post show` still says it's up to date

#### Scenario: An approved draft that names a city in Arabic

- **WHEN** an approved draft with the hook "أحب New York" was drawn by Takumi before this change
- **THEN** it stays approved
- **AND** `capcut export` leaves out the text overlay, says how text is ordered may have changed, and names the render that brings it back

#### Scenario: A transcript that's gone

- **WHEN** `draft render` runs on an up-to-date draft with Arabic captions whose transcript file is missing or damaged
- **THEN** the draft is kept as it is

### Requirement: A word wider than its box SHALL be made to fit

On slides, covers, hooks and captions drawn by Takumi, a word wider than its box SHALL stay whole if its box's text at 90% of its size or more holds it. Otherwise it SHALL break at its separators, before a dot or before a hashtag's capital, and the text SHALL shrink if needed, to no less than 75%. A word that needs more SHALL be cut at 75%. No letter SHALL be drawn past the box's sides. Text whose words all fit SHALL be drawn as before.

#### Scenario: A link in a slide's title

- **WHEN** a title is "Morning guide: https://www.example.com/morning-walks-guide"
- **THEN** the link takes several lines inside its box, each ending after a separator or before a dot
- **AND** the title takes no more lines than its box holds

#### Scenario: A price slightly too wide

- **WHEN** a cover's hook holds "$1,250,000,000.50", slightly wider than its box
- **THEN** the hook is drawn slightly smaller, with the price on one line

#### Scenario: A long German word

- **WHEN** a title holds "Geschwindigkeitsbegrenzung", 15% wider than its box
- **THEN** the title is drawn smaller, with the word whole

#### Scenario: A handle

- **WHEN** a title holds "@morningwalksguideforever", wider than its box
- **THEN** the "@" stays on the line of the letters after it

#### Scenario: A link inside Arabic

- **WHEN** an Arabic title holds a link wider than its box
- **THEN** the link breaks inside its box, and the lines around it still run from the right

#### Scenario: A Hebrew hashtag

- **WHEN** a Hebrew title holds a hashtag wider than its box, its words joined by "_"
- **THEN** it breaks after a "_", and its "#" stays at the right end of its first line

### Requirement: A word that can't fit its box SHALL be reported

`carousel check`, `carousel render` and `cover render` SHALL warn about each word that has to be cut. `draft check` and `draft render` SHALL list it. Advice SHALL suit the kind of word, and be said once for each kind. With `render.text` set to `ass`, both SHALL list every word wider than its box, except in text they can't measure, which they SHALL name. Text with more lines than its box holds SHALL still be refused on slides and covers, naming the word.

#### Scenario: A word with nowhere to break

- **WHEN** a slide's title is one word of 50 letters
- **THEN** `carousel check` exits 0 with a warning that names the slide and the word, and says to shorten it or add a hyphen or a space

#### Scenario: A hashtag with no capitals

- **WHEN** a slide's title holds a hashtag of 32 small letters that has to be cut
- **THEN** the warning says to start each of its words with a capital, and not to add a hyphen or a space

#### Scenario: A link with libass

- **WHEN** `render.text` is `ass`, the hook holds a link wider than its box, and the draft is rendered
- **THEN** the render succeeds, and its problems name the link
- **AND** its first next step is `draft check`, before the user's review

#### Scenario: A cut word in a title that's refused

- **WHEN** a slide's title has a word that has to be cut, and still takes more lines than its box holds
- **THEN** `carousel check` fails, naming the lines and the word

#### Scenario: Japanese with libass

- **WHEN** `render.text` is `ass` and a caption is in Japanese, which the caption font has no letters for
- **THEN** `draft check` lists no width or line problem for that caption
- **AND** it says the caption wasn't measured, and which letters the font lacks

#### Scenario: A long word with hyphens with libass

- **WHEN** `render.text` is `ass` and a caption holds "well-known-and-much-loved-walks", wider than its box
- **THEN** `draft check` lists it, though Takumi would wrap it without help

#### Scenario: A price or an email that's too wide

- **WHEN** a hook holds "$1,250,000,000,000.50" or "hello@mymorningwalksguide.com", and a check lists it
- **THEN** the price's advice is to write it shorter, and the email's to put it in the post's text
- **AND** neither is told to add a hyphen or a space

### Requirement: A report about a word SHALL lead an agent to the fix

A refusal of `draft check`, `carousel check`, `carousel render` or `cover render` SHALL give one next step for each kind of problem. After a cut word on a slide or cover the user hasn't decided on, the step that changes it SHALL come first. `draft render` SHALL list a draft's problems also when it's up to date, until the user reviews it. `draft check` SHALL say that a problem the user has seen and is happy with can stay.

#### Scenario: Several links in a draft's captions

- **WHEN** `draft check` finds three captions with a link that's too wide
- **THEN** its next steps name `caption fix` once, then `draft render`

#### Scenario: Rendering an up-to-date draft again

- **WHEN** a draft with a link that's too wide is rendered twice, before the user's review
- **THEN** the second answer has the same problems, and `draft check` as its first next step

#### Scenario: A draft the user approved

- **WHEN** the user approved a draft with such a link, and it's rendered again
- **THEN** the answer lists no problems

#### Scenario: Slides that rendered before

- **WHEN** a slide's link takes more lines than its box holds
- **THEN** the refusal says that earlier versions let the word run off the edges, and that the slide isn't drawn until it fits

### Requirement: Fitting a word SHALL change only the looks it's in

The look of a draft drawn by Takumi, a cover or a carousel SHALL change when one of its words is wider than its box, and SHALL NOT change otherwise. When that can't be measured, the look SHALL NOT count as changed. `carousel render` SHALL leave approved slides as they are, unless forced or changed since.

#### Scenario: A cover with a link

- **WHEN** a cover whose hook holds a link wider than its box was drawn before this change
- **THEN** `post show` says its look is out of date

#### Scenario: A cover with a long word that fits

- **WHEN** a cover whose hook has long words that fit their box was drawn before this change
- **THEN** `post show` still says it's up to date

#### Scenario: No Takumi on this machine

- **WHEN** `post show` runs where Takumi doesn't load, on a carousel with a long link
- **THEN** it answers, and doesn't say the look changed

#### Scenario: Approved slides with a link too long for its box

- **WHEN** slides approved before this change hold a link that would now take too many lines, and `carousel render` runs
- **THEN** it says they're kept, and draws nothing

### Requirement: A CapCut export without its styled captions SHALL give a next step

When `capcut export` leaves the text overlay out because the draft's look changed, its next steps SHALL tell the agent to ask the user whether they want the styled captions, then give the `draft render` call that draws them, and say that the user reviews the draft again.

#### Scenario: The look changed since the draft was approved

- **WHEN** an approved draft that Takumi drew has a link now drawn differently, and `capcut export` runs
- **THEN** the export succeeds without the overlay
- **AND** its next steps ask the user first, then name `draft render` with `force`

### Requirement: A beat SHALL be able to continue from the beat before

`beat set` SHALL take `continues` (true or false) per beat. A continuing beat SHALL send the previous beat's current image as one of its reference pictures. Beat 0 SHALL refuse it with `usage`. Changing `continues` SHALL need `script approve` again.

#### Scenario: Turning it on for one beat

- **WHEN** `beat set --post p --beat 4 --continues true` runs on an approved script
- **THEN** beat 4 continues from beat 3 and the script waits for the user's approval again

#### Scenario: The first beat

- **WHEN** `beat set` sets `continues` on beat 0
- **THEN** it fails with `usage` and saves nothing

### Requirement: The user SHALL approve the link, not the picture

The approved script SHALL record which beats continue, not the hash of the previous beat's image. A run SHALL send the previous beat's image as it is when the run starts, without a new approval when that image changes.

#### Scenario: A new pick on the earlier beat

- **WHEN** the user picks another attempt for beat 3 and beat 4 continues from it
- **THEN** `image generate` makes beat 4 again from the new image without asking for approval

### Requirement: A continuing beat SHALL go out of date with the beat before

A continuing beat's image SHALL record the hash of the image it continued from, and SHALL be out of date when the previous beat's current image differs. Being out of date SHALL pass down the chain, one beat at a time, as each is made again.

#### Scenario: A reroll at the start of a chain

- **WHEN** beats 3, 4 and 5 continue one from another and beat 2 is rerolled
- **THEN** beat 3 is out of date, and beats 4 and 5 go out of date once beat 3 is made again

### Requirement: A run SHALL make a chain in beat order

A run that makes or resumes a beat SHALL also make the beats that continue from it, even when `--beat` names only the first, except a beat that shows a clip and wasn't named, or one that shows an imported image and isn't rerolled. It SHALL make each continuing beat only after the one before has its image, never in parallel. When an earlier beat fails, the later ones SHALL be skipped, named in the result, with nothing reserved for them.

#### Scenario: Naming only the first beat

- **WHEN** `image generate --beat 3 --reroll --yes` runs and beats 4 and 5 continue from beat 3
- **THEN** beats 3, 4 and 5 are made, in that order

#### Scenario: The earlier beat fails

- **WHEN** beat 3 fails at the provider and beats 4 and 5 continue from it
- **THEN** beats 4 and 5 are reported as skipped, and no money is reserved for them

### Requirement: A run SHALL make an out-of-date earlier beat first

A run that makes a continuing beat whose earlier beat is out of date SHALL make that earlier beat first, so a picture that no longer fits its own beat is never sent.

#### Scenario: The earlier beat is out of date

- **WHEN** `image generate --beat 4 --dry-run` runs, beat 4 continues from beat 3, and beat 3's prompt changed
- **THEN** it counts beats 3 and 4, naming beat 3 as needed by beat 4

### Requirement: A chain SHALL never pay for a beat its dry run didn't count

When a run finds, while it runs, a beat to pay for that its plan didn't count, it SHALL stop with `needs-confirmation` before reserving anything for it.

#### Scenario: A free resume changes the next beat

- **WHEN** `image generate` runs without `--yes`, its dry run cost nothing because beat 3 only resumes a saved request, and the fetched image puts beat 4 out of date
- **THEN** the run stops before reserving for beat 4, with `needs-confirmation`

### Requirement: The dry run SHALL count the whole chain

`image generate --dry-run` SHALL count every beat a run would make, including continuing beats that go out of date because an earlier beat in the same run is made or fetched again, and earlier beats made because a later one needs them, and SHALL name those beats. Each continuing beat SHALL be priced with the previous image among its pictures.

#### Scenario: Rerolling the start of a chain

- **WHEN** `image generate --beat 3 --reroll --dry-run` runs and beats 4 and 5 continue from beat 3
- **THEN** it estimates 3 images and names beats 4 and 5 as following beat 3

### Requirement: Continuity SHALL step aside where it can't be sent

A continuing beat SHALL be made without the previous image, with a warning naming the beat, when the model takes no reference pictures, when its approved pictures already fill the model's limit or the previous image would pass the size limit for reference pictures, or when the previous beat shows a clip the user imported or has no image. It SHALL NOT fail the run, and an image made so SHALL stay current whatever model the next run uses.

#### Scenario: A model without references

- **WHEN** a post with continuing beats is generated with a model that takes no references
- **THEN** every beat is made from its prompt alone and the result warns that continuity was not sent

#### Scenario: The beat before shows the user's footage

- **WHEN** beat 3 has an image but shows a clip the user imported, and beat 4 continues from it
- **THEN** beat 4 is made without beat 3's image, since it isn't what's on screen, and the result says so

### Requirement: An imported picture SHALL not be sent as continuity

A continuing beat whose previous image was imported SHALL be made without it, with a warning: an imported picture reaches a provider only as an approved picture of a world or a character.

#### Scenario: The beat before shows an imported picture

- **WHEN** beat 3's image was imported and beat 4 continues from it
- **THEN** beat 4 is made without beat 3's image, and the warning says to add that picture to the world or a character to send it

### Requirement: Continuity SHALL stop where the world changes

A continuing beat whose world differs from the previous beat's SHALL be made without the previous image, so one look doesn't leak into another. This SHALL be reported in the result and on the board, not as a warning.

#### Scenario: A dream beat in a daylight post

- **WHEN** beat 5 is in `dream`, beat 4 in `daylight`, and beat 5 continues
- **THEN** beat 5 is made without beat 4's image
- **AND** beat 6, back in `daylight`, is made without beat 5's image too

### Requirement: A storyteller post SHALL continue by default

When `beat plan` plans a storyteller post, every beat after the first SHALL continue from the one before. In other modes no beat SHALL continue unless set. `beat set` SHALL change it in any mode.

#### Scenario: Planning a storyteller post

- **WHEN** `beat plan` cuts a storyteller post into 12 beats
- **THEN** beats 1 to 11 continue from the beat before, and beat 0 doesn't

### Requirement: Someone else's sound SHALL be reported before the draft is used

`source import` and `source download --url` SHALL return `soundWarning` when the audio they bring in has origin `others`, and `draft render` and `post show` when the draft plays someone else's sound, or, with no draft, when the post's audio is someone else's. It SHALL say what may happen, what the user can do when posting, and that this silences their own voice too. It SHALL NOT change the exit code.

#### Scenario: A saved reel's sound

- **WHEN** `source import --origin others` runs
- **THEN** it exits 0 with a `soundWarning`

#### Scenario: The user's own recording, or an AI's

- **WHEN** a post's audio has origin `mine` or `ai`
- **THEN** no result carries a `soundWarning`

#### Scenario: A storyteller's post

- **WHEN** a storyteller's draft plays someone else's sound
- **THEN** the warning doesn't mention CapCut

#### Scenario: A creator's or an explorer's post

- **WHEN** their post's audio is someone else's
- **THEN** the warning adds that the CapCut export leaves the sound out
- **AND** it doesn't when only an earlier draft plays it, since the export goes by the audio there is now

#### Scenario: A video that is final

- **WHEN** `post show` runs on a post whose final video plays someone else's sound
- **THEN** only the step to publish says so, not `soundWarning`

#### Scenario: A new draft after the final video

- **WHEN** a post with a final video gets a new draft over someone else's sound, which the user hasn't approved
- **THEN** `draft render` and `post show` return `soundWarning`

### Requirement: Downloading one link SHALL pass on the import's warnings

`source download --url` SHALL return the `lengthWarnings` and the `soundWarning` of the import it runs.

#### Scenario: A long reel

- **WHEN** a 200-second reel is downloaded into a post
- **THEN** the result warns about its length and about its sound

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
