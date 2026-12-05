# Tasks

## 1. Previews

- [x] 1.1 `draft preview --at`: the beat's image at `motionAt`, or its clip's frame through ffmpeg; refuse times outside the audio
- [x] 1.2 Text drawn with the draft's own renderer: Takumi, or libass in a one-frame ffmpeg run
- [x] 1.3 Compare previews with the same frames of a rendered draft, with both renderers; record the largest difference
- [x] 1.4 `--sheet`: sheets of at most 12 labelled cells, grey cells for beats with no picture (`--slide` and `--cover` moved to carousel and cover)
- [x] 1.5 Sizes: 540 px wide JPEG by default, sheets within 1.15 megapixels, `--full` PNG; each preview replaces the last of its kind in `previews/`
- [x] 1.6 Operations whose output names pictures: registered from the same operation list, the MCP result carries the pictures; the CLI prints the paths

## 2. Problems as data

- [x] 2.1 One problem shape in the domain, used by every check; captions named by word range and time, everything numbered from 0; code `problems`, exit 1
- [x] 2.2 `draft check`: reading limits after all fixes, layout boxes, beats with no picture, captions across a beat change, emoji with ASS
- [x] 2.3 `layout check` uses the same shape and code (`carousel check` moved to carousel)

## 3. Fixes

- [x] 3.1 `caption fix --word N --text`, keeping the word's timing; refuse empty text
- [x] 3.2 `caption fix --word N --drop`; drop a caption left with no words
- [x] 3.3 `caption break --after-word N`, and `--join` to take a break away
- [x] 3.4 Fixes stored apart from the transcript; not applied and counted when it changes; included in `captions.srt`; refused after the user's decision
- [x] 3.5 `slide set --slide N` moved to carousel, with its slide schema
- [x] 3.6 The make-shorts skill: preview, check, fix, then render
- [x] 3.7 The verify skill: a `preview` flow that checks MCP returns the picture itself and looks at it, and walks `draft check`, `caption fix` and `caption break` on a sandbox post
