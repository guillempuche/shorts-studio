# Agent previews and fixes

Builds on: renderer-text-layers, brand-look

## Why

An agent working on a post today can only render the whole draft (about 25 s) and read JSON. It can't see what it made, and to fix one word it changes inputs and renders everything again. A good feedback loop needs three things: a picture of exactly what's being judged in under a second, problems reported as data, and edits that touch only what the feedback names.

## What Changes

- **`draft preview`** draws pictures of the draft without rendering it:
  - `--at <time|frame>` (`12.3`, `0:12.3` or `370f`): the frame on screen then (`floor(t·30)`). The picture is the beat's image at its zoom and position (`motionAt`), or for a beat with a clip (video-beats) the clip's frame at that moment, taken by ffmpeg. The text (`textAt`) is drawn with the draft's own text renderer: Takumi for `takumi`, libass in a one-frame ffmpeg run for `ass`. So line breaks and outlines match the draft, and only scaling can differ, by a pixel. A time outside the audio is refused, naming the last moment shown;
  - `--sheet`: every beat's middle frame (or its clip's frame there), labelled with its number and start, in sheets of 12 cells. A sheet stays within 1.15 megapixels, the most Claude's API takes before scaling a picture down again, so its captions stay readable.

  A beat with neither an image nor a clip shows as a grey frame marked "no image", not as an error, so the agent can preview halfway through. Pictures are JPEG, 540 px wide; `--full` gives a 1080×1920 PNG of one frame. Each preview replaces the last one of its kind in the post's `previews/` folder, so the folder stays small without anything deleting it; sheets replace their folder whole, so two runs never leave a mix. The result says what a render would refuse that the preview drew anyway, such as an image that no longer matches its prompt.
- **The agent sees the picture.** `draft preview` is an operation like any other, defined once. An operation whose output names pictures says so (`pictures`), and the MCP server adds each picture to its result as image content after the JSON, by wrapping the `McpServer.addTool` its toolkit registers through, because the toolkit sends every result back as JSON text. `schema show` describes its output as it does any other. On the CLI it prints the paths.
- **One shape for problems.** `draft check` (new) and `layout check` report problems as a list of `{where, what, amount, unit}` (brand-look's `Problem`), and fail with the new code `problems` (exit 1), the list in the error, so `--json` stays one object. Captions are named by their word range and start time, for example `{where: "words 41–44 (0:12.4)", what: "too many characters", amount: 6, unit: "characters"}`, because caption numbers move when a break moves. Words and beats are numbered from 0. `draft check` covers:
  - captions over their words or characters limit, after every fix and break is applied together;
  - text outside its layout box, measured with Takumi for either text renderer (said to be skipped when Takumi doesn't load);
  - beats with neither an image nor a clip;
  - a caption that runs across a beat change at under 0.3 s from its start or end;
  - with `render.text` set to `ass`, emoji in captions or the hook, which ASS can't draw.

  `draft render` lists what it finds without measuring, and renders anyway.
- **Small fixes:**
  - `caption fix --word N --text "Cristina"` fixes a word's spelling and keeps its timing. Empty text, and characters captions can't show, are refused; `caption fix --word N --drop` removes a filler word instead, and a caption left with no words is dropped;
  - `caption break --after-word N` ends a caption after word N; `--join` takes the break after word N away, joining its caption with the next. Moving a break is a join then a split, so a join may leave a caption over its limits on the way: its result names it, and `draft check` fails until a split brings it back.

  Fixes are stored apart from the transcript, keyed to the hash of its bytes. If the transcript changes, they're no longer applied, `post show` says how many, and the next edit replaces them. A fix only moves its own caption: the captions are grouped from the transcript's own words, then the edits apply. Fixes are part of the draft's own inputs and of `captions.srt`. Once the user approved a draft, or the post is finalized, published or archived, fixes are refused: that decision covers its captions, and the user reopens it with `post review --decision fix`.

Not part of this change: judging pictures automatically (the agent judges), video previews (the draft is the video preview), fixes to images (`image generate --reroll` already does that), and slides and covers, which don't exist yet: carousel takes `carousel preview --slide`, `slide set` and `carousel check` in the same problem shape, and the cover change takes the cover's preview, both with this change's `pictures`.
