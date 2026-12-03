# Tasks

## 1. Clips on beats

- [x] 1.1 A beat's clip in `post.json`: working copy, original's hash, start, focus, sound, hold, origin
- [x] 1.2 `clip import --beat N --file`, with `--from`, `--focus`, `--sound`, `--origin` and `--hold`; refuse files with no video; `clip remove`
- [x] 1.3 Convert once: upright, 30 fps steady, SDR, scaled so a 1080×1920 crop fits, at most 60 s from the start; report landscape and enlarged clips; share copies with the same original and start
- [x] 1.4 HDR to SDR with `zscale`; `missing-tool` without it or when it can't convert; `doctor` warns when ffmpeg lacks it
- [x] 1.5 Refuse a clip shorter than its beat, naming the fixes; check again in `draft render`
- [x] 1.6 Clip beats need no image or prompt: draft, export and next step; `image generate` skips them unless named
- [x] 1.7 Re-cutting keeps clips on beats with the same first frame, names the dropped ones (only with `--force`), keeps their copies
- [x] 1.8 Refuse `beat set --motion` on clip beats

## 2. Drafts and export

- [x] 2.1 The renderer takes clip beats: start, crop at the focus, exactly the beat's frames
- [x] 2.2 Sound: muted by default, `under` at a fixed level, never from origin `others`, none with `--mute`
- [x] 2.3 Clips in the draft's input hash
- [x] 2.4 The CapCut export writes clip beats frame for frame; its README names clips from others
- [x] 2.5 `post show` names beats with clips from others
- [x] 2.6 Stills of clip beats (previews, sheets, covers, slides) from the clip's frame: nothing on `main` takes stills yet, so agent-previews (1.1), carousel (1.4) and daily-loop build it, as their proposals say

## 3. Checks

- [x] 3.1 Test clips: rotated, 60 fps, variable frame rate, HDR (HLG, PQ), landscape, 720p, a 10-minute 4K file, shorter than the beat. Dolby Vision 8.4 and 5 can't be made without an iPhone, so they're tested through ffprobe's output only; a real Dolby Vision clip is still untested
- [x] 3.2 Measure a draft with 10 clip beats against 10 picture beats: time and memory
- [ ] 3.3 The verify skill: a `clips` flow on the test clips of 3.1, added to its `sample-media.sh`, that looks at the crop of each clip beat and checks the `missing-tool` error with an ffmpeg without `zscale` first on `PATH`
- [x] 3.4 `clip import` holds the post's render lock and a render slot while it converts (parallel-stories); clip beats are their own inputs joined by `concat`, which render-memory keeps, and render-memory measures them in its graph (its task 2.5)
