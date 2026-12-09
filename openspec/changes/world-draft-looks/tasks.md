# Tasks

## 1. Hints in worlds

- [ ] 1.1 Add motion speed, grade, grain, glow and cut to the `World` schema, from fixed lists; verify a bad grade is named by `world check` with the grades it takes
- [ ] 1.2 Add the resolved hints to `draftInputHash`, only when some beat has hints; verify a grade change after review makes the draft out of date and stops exports, images stay current, and drafts without hints keep their hash

## 2. The draft

- [ ] 2.1 Motion speed in `motionOf`, for push, pull, pan and drift, before the edge clamp; verify a `setup` beat at 0.5 moves half as fast and never leaves its image
- [ ] 2.2 Grades, grain and glow over each beat's frame range; verify drafts without hints keep identical ffmpeg arguments and frames outside a range are unchanged
- [ ] 2.3 `crossfade` and `dip-white` cuts; verify beat start frames don't move, a dip whitens only its frames, and the render-memory suite passes with every beat crossfading at 40 and 100 beats
- [ ] 2.4 Covers and previews show the beat's look; verify a graded beat's cover is graded

## 3. CapCut

- [ ] 3.1 Carry each beat's look in `capcut export`, listing the rest in `capcut/README.txt`; verify an unmatched grade or cut is named in the README

## 4. Integration

- [ ] 4.1 Run the verify skill: render with a grade, grain and crossfades, look at the frames; run every gate
