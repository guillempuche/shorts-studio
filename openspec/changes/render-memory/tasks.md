# Tasks

## 1. Measure

- [ ] 1.1 `scripts/measure-render.ts`: drafts of 30, 60 and 90 s with 10, 25 and 40 beats, audio and captions on; peak memory and time; results in `docs/research/`

## 2. Joined frames

- [ ] 2.1 The draft and `draft-clean.mp4` render from joined frames in one ffmpeg run; motion and frame counts unchanged
- [ ] 2.2 Test: a fixture rendered both ways gives the same frames (`framemd5`) and frame counts; a post mixing JPEG, PNG and WebP of other sizes renders
- [ ] 2.3 The `render.slots` default from 1.1, capped by CPU cores
- [ ] 2.4 The verify skill: the `render` flow measures peak memory before and after
- [ ] 2.5 Clip beats (video-beats) keep their own inputs and `concat` pieces next to the joined image frames; measure a draft with 10 clip beats in the new graph
