# Render memory

Builds on: renderer-text-layers, video-beats, voice-music-animate

## Why

A draft's ffmpeg peak grows with its beats: every beat's image is a separate input, looping at 30 fps and upscaled to 2496×4448 on every frame, and all of them stay open for the whole run. On a 10-core Mac, a 66 s draft of generated images peaked at 3.08 GB with 23 beats and 6.15 GB with 46; the user measured 4–6 GB on a real 66 s post. parallel-stories limits how many renders run at once (one render slot per 8 GB); this change lowers each one, so more can run.

The upscale itself isn't the cost: what costs memory is each open, looping input, about 130 MB a beat.

## What Changes

- **Each image read once, every still moved by one zoompan, still one ffmpeg run.** Each image beat's image is an input read once; its first frame is upscaled on its own, exactly as before. The stills are joined into one stream, and one `zoompan` moves each for its beat's frames, picking its motion by the still's index through a balanced expression tree. Between clip beats, that one moving stream is split by frame range into one piece per stretch of images, and the pieces and the clips are joined in beat order as before. Captions (ASS or Takumi), clip sound, the music bed and every input index stay as they are.
- **Same pictures.** Every frame is the same as before, for generated and imported images of any format and size, with clip beats and ASS captions, but for the fixes below; a test renders fixtures both ways and compares every frame. `RENDERER_VERSION` stays 2, so approved drafts still export.
- **Measured, then set.** Peak memory and time for drafts of 30, 60 and 90 s with 10, 25 and 40 beats, with audio and captions, before and after, and for every job that holds a render slot, in `docs/research/render-memory.md`. The `render.slots` default follows from it: memory after some kept back for the system, per slot, capped by CPU cores.
- **The output cut to the video's length.** `-shortest` held about 1 GB of frames to line the streams up, in every draft with audio. The output is now cut with `-t` at the video's length: the same video frames, the same audio but its end, which now reaches the video's end instead of stopping 15 ms short.
- **Three fixes on the way.** Several 1-frame beats in a row (set by hand) lost a frame, because their pieces stacked on one timestamp; after some cuts, Takumi's text showed a frame late, because `concat` rounded the timestamps a microsecond down; an animated WebP or PNG failed the draft. The joined stills give every beat its frames and an animated image its first frame, and whole-frame timestamps after `concat` give each frame its own text frame.

Rejected:
- Normalising every image to the generated size, then one shared upscale: about 7 MB less per beat, but imported images of another size are resampled twice and their frames change.
- One joined chain per stretch of images between clips: costs more, and a stretch mixing pixel formats changes frames.
- One `zoompan` per beat on one frame (14 % less); `movie=` sources (more: every image decoded up front); ffmpeg's concat demuxer (fails when a post mixes JPEG, PNG and WebP); several ffmpeg runs (the text layer and the one-encode rule need one).
- A flat chain of `if`s or a sum of terms picking each still: ffmpeg refuses about 97 nested `if`s or 100 terms, fewer than a long post's beats.

Not part of this change: how slots are taken and waited for (parallel-stories), and `clip import`'s own conversion, which is only measured.
