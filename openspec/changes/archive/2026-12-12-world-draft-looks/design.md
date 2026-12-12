# Design

## Context

What the draft leans on today:
- Image beats are joined into one `zoompan` for memory (`ffmpeg-stills.ts`, docs/research/render-memory.md).
- Pieces are concatenated into `[vcat]`, and text is drawn over that.
- The draft hash has a post half (`draftInputHash`) and a look half (`lookOf`). A look-only change re-renders without blocking exports and keeps a reviewed draft.

Findings from planning image-worlds (2026-12-09), probed with ffmpeg 9:

- **Grades, grain and glow.** `eq`, `colorbalance`, `curves`, `hue`, `noise`, `gblur` and `blend` all exist in the Nix ffmpeg, and all support `enable=` on the timeline.
- **Dip to white needs a range on every fade.** A `fade=out:color=white` without `enable` whitens every frame after it, and `fade=in` every frame before it (YAVG 235 everywhere). With `enable='between(n,a,b)'` on each, only those frames change.
- **A plain xfade shortens the video.** 2 s + 2 s came out as 3.7 s, pulling every later beat earlier. Extending the outgoing piece by 0.3 s keeps 4.0 s and 120 frames.
- **Crossfades cost memory.** Splitting `[vcat]` for each crossfade adds about 20 MB per crossfading boundary at 1080×1920: 10 → 223 MB, 20 → 520 MB, 40 → 832 MB. At 100 crossfading beats that no longer fits the 4 GiB render slot alongside the stills.
- **Timebases.** Clip pieces keep their input's timebase, and xfade refuses the mismatch, so xfade must run after `settb=1/30`.
- **Motion speed.** `motionCurve` uses `ratePctPerSec` only for push and pull. Pans and drifts always travel `NEAR`, and `still-picture.ts` calls `motionOf` directly.
- **CapCut.** The export renders one clip per beat with motion baked in, and sets no CapCut filters or transitions today.

## Decisions

### Hints are a `draft` object in the world

```json
"draft": { "motionSpeed": 0.6, "grade": "faded", "grain": "fine", "glow": "soft", "cut": "crossfade" }
```

- **motionSpeed** is 0.5 to 2.
- **grade** is `neutral`, `warm-film`, `cool`, `faded` or `mono`.
- **grain** is `fine` or `heavy`.
- **glow** is `soft` or `strong`.
- **cut** is `hard`, `crossfade` or `dip-white`.

Every key is optional, and the object is read strictly like the rest of the world. `world add` sets each hint with `--motion-speed`, `--grade`, `--grain`, `--glow` and `--cut`. A flag left out keeps the hint, and an empty one clears it. A world's cut applies to every beat in it, including beats that follow a beat of the same world.

### Hints are part of the draft's own inputs

The hints each beat resolves to, not the world names, join `draftInputHash`. A beat's entry gains them only when it has some, so older hashes stay the same. A changed grade therefore makes an approved draft out of date and stops exports, so an export can never differ from what the user approved.

A world that can't be read gives unknown hints. They count as out of date only for a draft that recorded it was rendered with hints. A post in a broken world without hints keeps its state, and its next step names the world's fix.

_Alternative:_ the look half. Rejected: a reviewed draft would be kept, and `capcut export` would bake the new grade into clips the user never saw.

### Fixed lists, drawn with ffmpeg's own yuv filters

- **Grades** use `eq`, `hue` and `lutyuv`. `colorbalance`, `curves` and `colortemperature` were rejected: on a yuv420p graph ffmpeg inserts a format conversion for them over every frame, so frames outside a grade's range would change too.
- **Grain** is luma `noise` with a fixed seed. **Glow** is `split → gblur → blend`, a luma `screen` with the sharp frame first. The values live in `direction.ts`.
- **Ranges:** each grade, grain strength and glow strength in use is one filter chain over the whole draft. Its `enable` is a balanced `if(lt(n,…))` tree of its beats' frame ranges, so the number of filters depends on the lists, not on the number of beats.
- **Order:** look, then cuts, then text. A crossfade blends two graded beats, and text is never graded.
- **Why no LUT files:** they would bring licence questions.

### Cuts keep every beat's start, in one filter each

- **Crossfade:** 0.3 s (9 frames), starting at the incoming beat's start. The outgoing beat is 9 frames longer in the joined stream: an image's zoompan runs on, clamped to its edges and zoom limit, and a clip is read further or padded with `tpad` clone.
  - The stream is split once. Selecting without the extra frames gives the main picture, and selecting without the crossfading heads gives the tail. Both are exactly the draft's frames long.
  - One `maskedmerge` blends them for every crossfade. Its mask is a full-size `color` source through 9 constant `lutyuv` steps, each enabled on its window frame.
- **Dip to white:** the same with a white source, over the outgoing beat's last 5 frames and the incoming beat's first 5.
- **No cut** on beat 0, into or out of a beat shorter than its window, or in a one-beat render.
- **Measured (ffmpeg 9.0.2):**
  - An `xfade` per boundary added about 22 MB per crossfade: 1.73 → 2.62 GB at 40 beats.
  - The one-`maskedmerge` graph took 3.32 GB at 100 crossfading beats, against 3.25 GB with none.
  - A 2×2 mask scaled up had wrong weights on image-only drafts (3 % to 96 %), because `scale` converted its colour range. The `lutyuv` steps are exact in both ranges.

### Motion speed in one helper

`motionOf(moment, override, speed)` records the speed, and `motionCurve` applies it before both clamps:
- Push and pull scale their rate before the `MAX_ZOOM` cap.
- Pan and drift scale their travel around the centre, clamped to `NEAR`, so above 1 they travel as at 1.
- Punch and hold are unchanged.

Stills, covers and previews use the same helper.

### Render memory

`scripts/measure-render.ts crossfades` measures 40 and 100 beats, all crossfading, against none, and records the result in render-memory.md. No cap is needed, and the slot maths is unchanged.

### Covers and previews

A still with a finish (grade, grain or glow) applies the same filter chain after `format=yuv420p`, and one without keeps its command. A cover records its beat's finish, so changing it makes the cover out of date. A preview frame inside a cut window shows the incoming beat alone.

### CapCut

CapCut's filter and transition ids aren't documented. Each beat's clip has its grade, grain and glow baked in, and `draft-clean.mp4` has everything. `capcut/README.txt` lists each crossfade and dip by beat, and says:
- the clips laid end to end differ from the draft at those boundaries;
- a CapCut filter on top would grade twice.

## Risks / Trade-offs

- [A crossfade hides the first 0.3 s of a punch-in] → Documented in the story-direction skill.
- [An older release reads a world with `draft` as broken] → Said in the CHANGELOG.
