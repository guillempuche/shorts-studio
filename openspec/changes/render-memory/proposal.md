# Render memory

Builds on: renderer-text-layers

## Why

A draft's ffmpeg peak grows with its beats: every beat's image is a separate input, looping at 30 fps and upscaled to 2496×4448 on every frame, and all of them stay open for the whole run. On a 10-core Mac with synthetic images and no audio or captions, a 66 s draft peaked at 1.72 GB with 23 beats and 2.72 GB with 46; the user measured 4–6 GB on a real 66 s post. parallel-stories limits how many renders run at once (one render slot per 8 GB); this change lowers each one, so more can run.

The upscale itself isn't the cost: with no upscale at all, the 23-beat draft still peaked at 1.43 GB. What costs memory is each open, looping input, about 40 MB a beat.

## What Changes

- **Joined frames, still one ffmpeg run.** Each beat's image is read once, normalised to the generated image size, and the beats are joined into one stream of one frame per beat. One upscale and one `zoompan`, which picks each beat's motion and frame count by the beat's index, make every frame. A spike gave 0.98 GB for 23 beats and 1.21 GB for 46, about 20 % faster, with frames bit-identical to today's for generated images. An imported image of another size is resampled twice: SSIM 0.998, no visible change.
- **Measured, then set.** Peak memory and time for drafts of 30, 60 and 90 s, with 10, 25 and 40 beats, with audio and captions, before and after, in `docs/research/`. The default for `render.slots` follows from it, capped by CPU cores.
- **Same pictures.** Motion and frame counts stay exactly as they are; a test compares a fixture's frames with today's render.

Rejected: enlarging each image only as much as its zoom needs (at most 17 % less, and it changes pixels); one `zoompan` per beat on one frame (14 % less); ffmpeg's concat demuxer (fails when a post mixes JPEG, PNG and WebP); several ffmpeg runs (the text layer and the one-encode rule need one).

Not part of this change: video clip beats (video-beats measures them against this graph), and the render slots themselves (parallel-stories).
