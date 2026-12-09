# A world's look in the draft

Builds on: image-worlds

## Why

Worlds (image-worlds) give a post's pictures a named style, but the draft still moves and cuts every world the same way. A dream sequence wants slower motion, a softer grade and a crossfade in. A daylight scene wants none of that. Today the user has to do it by hand in an editor after every render.

## What Changes

- **Draft hints in a world:** a motion speed (0.5 to 2 times the moment's speed), a colour grade from a short list, grain or glow, and how its beats are cut into (hard cut, crossfade, dip to white).
- **The draft follows each beat's hints,** drawn with ffmpeg's own filters. A beat with no hints renders exactly as before, and every beat still starts where the audio put it.
- **The hints are part of the draft's own inputs:** changing them makes the draft out of date and needs a new review, and never touches the images.
- **Covers and previews** show a beat's grade, grain and glow, so they match the video.
- **The CapCut export** keeps each beat's look where it can, and lists the rest in its README.

Not part of this change: LUT files, free-form filter strings, per-beat hints outside a world.

## Capabilities

### Modified Capabilities

- `media-pipeline`: the draft, covers, previews and the CapCut export follow each beat's world hints.

## Impact

`World` gains the hint fields. Affected code:
- the renderer: `ffmpeg-render.ts`, `ffmpeg-stills.ts`, motion in `direction.ts`;
- the draft hash: `draftInputHash` and its callers;
- covers and previews: `still-picture.ts`;
- `capcut export`;
- the render-memory research and its measurements.
