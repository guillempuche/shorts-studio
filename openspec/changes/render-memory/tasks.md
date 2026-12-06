# Tasks

## 1. Measure

- [x] 1.1 `scripts/measure-render.ts`: drafts of 30, 60 and 90 s with 10, 25 and 40 beats, audio and captions on, both graphs; every job that holds a render slot; 1–4 drafts at once; results in `docs/research/render-memory.md`

## 2. Joined stills

- [x] 2.1 The draft and `draft-clean.mp4` render from each image read once and one `zoompan` (`ffmpeg-stills.ts`), in one ffmpeg run; motion and frame counts unchanged; a balanced expression tree, so long posts parse
- [x] 2.2 Test: fixtures rendered both ways give the same frames (`framemd5`): generated JPEGs; PNG, alpha, gray, WebP and odd sizes; clips between images with ASS; one beat; 1-frame beats in a row and animated images get their frames; 150 beats parse
- [x] 2.3 The `render.slots` default from 1.1: memory after 4 GiB kept back, per slot, capped by CPU cores; `doctor` says which limit set it
- [x] 2.4 The verify skill: the `render` flow measures peak memory before and after
- [x] 2.5 Clip beats keep their own inputs and `concat` pieces between stretches of image beats, split from the moving stills by frame range; a draft with 10 clip beats measured in the new graph
- [x] 2.6 The output cut with `-t` at the video's length instead of `-shortest`; test: video frames equal, audio equal but its end, in the post's audio format
