# The preview flow

Read this when `pnpm verify:flows` prints `preview`: a change to `draft preview`, `draft check`, caption edits, or how MCP returns pictures. Walk it in the sandbox's shell (SKILL.md step 2), with the sample media only. Every picture stays in `$SANDBOX`.

## 1. A post to look at

With `fake-services.sh` started: `post create`, `source import` of `tone.wav` as speech, `audio transcribe`, `beat plan`, then `image import` of `image.png` on every beat (free: no script approval needed). `sample-media.sh clips` and `clip import` put a clip on one beat. Leave one beat without an image, or delete its file, to see the empty case.

## 2. One frame

1. `time bin/shorts-studio draft preview --post <slug> --at <t>` on an image beat: under a second, `previews/frame.jpg`, 540×960. Look at it: the beat's picture at its zoom, the caption and the hook where the draft puts them.
2. The same with `SHORTS_RENDER_TEXT=takumi` and `--full`: `previews/frame.png`, 1080×1920, the same words in the same place.
3. `--at` on a clip beat, on a caption's first frame, on the beat with no image (a grey frame, `picture: none`), and past the end (exit 2, naming the last time shown).
4. `draft render`, then extract the same frame (`ffmpeg -ss <t> -i draft.mp4 -frames:v 1`): it's the preview's picture, but for scaling noise.

## 3. Sheets

On a post of 30 beats (`beat plan` on a long `tone.wav`, or a post built in memory): `draft preview --sheet` writes `previews/sheets/sheet-1.jpg` to `sheet-3.jpg`, 12 labelled cells each, within 1.15 megapixels. Look at each: every beat's number and start under its cell, `no image` on the empty one. Draw it again on 5 beats: only `sheet-1.jpg` is left.

## 4. Problems and fixes

1. `draft check` on the post as it is: exit 0, or each problem with where, what and by how much.
2. `caption fix --word <n> --text <a long word>`, then `draft check`: exit 1 with code `problems`, naming the caption by its words and start time. `draft render` lists the same problems and renders. `--json` has the same list in `error.problems`.
3. `caption break --after-word <n>` splits that caption; `--join` after its last word joins it with the next and lists what it leaves over the limits; `draft check` again.
4. `caption fix --text "🔥"` with `render.text` ass: `draft check` names the emoji. With `SHORTS_RENDER_TEXT=takumi` it doesn't.
5. `draft render`: it renders, and its result lists what the edits left over the limits.
6. Build in memory a post whose draft the user approved: `caption fix` refuses with `conflict`, its fix saying the user reopens it with `post review --decision fix`.

## 5. Over MCP

`tools/list` has `draft_preview`, `draft_check`, `caption_fix` and `caption_break`. `tools/call draft_preview` with `at`: the result's content is its JSON, then an `image` block (JPEG); save it and look at it. With `at` past the end: an error and no image. `tools/call draft_check` with problems: `isError` and the same `problems` as the CLI.
