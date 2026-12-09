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

### Hints are part of the draft's own inputs

The hints each beat resolves to, not the world names, join `draftInputHash`. The field is added only when some beat has hints, so older hashes stay the same. A changed grade therefore makes an approved draft out of date and stops exports, so an export can never differ from what the user approved. _Alternative:_ the look half. Rejected: a reviewed draft would be kept and `capcut export` would bake the new grade into clips the user never saw.

### Fixed lists, drawn with ffmpeg's own filters

- **Grades:** `neutral`, `warm-film`, `cool`, `faded`, `mono`, built from `eq`, `colorbalance`, `curves` and `hue`. The values live in `direction.ts` and are settled on sample renders.
- **Grain and glow:** grain is `noise` with an explicit seed. Glow is `split → gblur → blend=screen`.
- **Ranges:** every filter is enabled over its own beats' frame range, one filter per run of beats that share a look, never a long summed `between()` list.
- **Order:** look → crossfades → text, so a grade never snaps at a boundary and text is never graded.
- **Why no LUT files:** they would bring licence questions.

### Cuts keep every beat's start

- **Dip to white:** a white fade-out over the outgoing beat's last 5 frames and a fade-in over the incoming beat's first 5, each with its own `enable` range.
- **Crossfade:** 0.3 s, starting at the incoming beat's start. An image beat that crossfades out gets 9 more zoompan frames, so its motion keeps going. A clip beat is padded with `tpad` clone.
- **No cut** on beat 0, on a beat shorter than the overlap, or in a one-beat render.

### Motion speed in one helper

`motionOf(moment, override, speed)`. Push and pull scale their rate. Pan and drift scale their travel around the centre, clamped to `NEAR`. Punch and hold are unchanged. Stills, covers and previews use the same helper.

### Render memory

Measure with `scripts/measure-render.ts` at 40 and 100 crossfading beats, record the result in render-memory.md, and count crossfades in the render-slot maths or cap them.

### CapCut

To decide while building: map grades and cuts to CapCut's filters and transitions, or bake grade, grain and glow into each beat's clip and list the cuts in the README. CapCut's filter ids aren't documented.
- If baked: the README says so (a CapCut filter on top grades twice), and says the clips don't match the draft frame for frame at crossfade and dip-white boundaries.
- Either way, check by hand whether CapCut transitions on clips with no spare frames move the voice.

## Risks / Trade-offs

- [Long posts crossfading every beat run out of memory] → Measured and capped, or counted in the slot maths. `cut` falls back to hard behind one constant.
- [A crossfade hides the first 0.3 s of a punch-in] → Documented in the story-direction skill.
