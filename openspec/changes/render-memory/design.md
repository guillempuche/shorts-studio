## Context

A draft is one ffmpeg run (`packages/providers/src/ffmpeg-render.ts`). Until now each image beat was an input looping at 30 fps for its beat, upscaled to 2496×4448 and moved by its own `zoompan`, and all inputs stayed open for the whole run: about 130 MB per image beat. Clip beats (video-beats) are inputs of their own, cut and cropped, joined with the images by one `concat`; the text (ASS or a Takumi layer on stdin) and the audio mix (clip sound, the music bed) work on what that `concat` gives.

## Goals / Non-Goals

**Goals:**
- A draft's peak memory grows far less with each image beat.
- Every frame stays the same, for every image, with clip beats and both text renderers.
- A `render.slots` default from measurements of every job that holds a slot.

**Non-Goals:**
- Changing how slots are taken (parallel-stories), the audio chain, or `clip import`'s conversion.
- Pictures that look different in any way.

## Decisions

**Each image read once, upscaled on its own, then joined.** An image beat's input is the image with no `-loop`; `trim=end_frame=1` keeps only its first frame (an animated image would otherwise push every later still along), and it is scaled straight to 2496×4448, exactly as before, then `setsar=1`. The stills are joined by one `concat`. _Alternative:_ normalise every image to the generated size first and upscale the joined stream once: about 7 MB less per beat (21 against 28), but an imported image of another size is resampled twice and its frames change.

**One zoompan for every still.** zoompan takes one frame per still and makes `d` frames from it; `in` counts its input frames from 0 and `on` every frame it has made. Each still's `z`, `x`, `y` and `d` are its beat's own expressions, with `on` shifted by the frames before it (`motionExpressions(motion, frames, firstFrame)`), picked by `in`. ffmpeg's expression parser refuses about 97 nested `if`s, and about 100 terms summed, so the pick is a balanced tree of `if(lt(in,m),…)`, ⌈log₂ n⌉ deep; it parses at 5,000 stills. An expression every still shares is written once.

**Clip beats split the moving stills by frame range.** The moving stills hold only image beats' frames. With clips between them, `split` hands each stretch of images its own range (`trim=start_frame:end_frame`), labelled by its first beat, and the final `concat` takes the stretches and the clips in beat order. Concat pulls one piece at a time, so a stretch waiting behind a clip holds no frames: with 10 clip beats out of 20, the peak didn't grow. _Alternative:_ a joined chain per stretch: it cost more (1.62 against 1.41 GB) and, since each stretch negotiates its own pixel format, a PNG in a stretch with a WebP changed.

**Same inputs, same indices.** Still one input per beat, then the audio, the Takumi layer and the music bed, so `soundMix`, the text filter and CapCut's one-beat jobs are untouched.

**`RENDERER_VERSION` stays 2.** The export checks the post's inputs and that version, not the arguments. The frames are the same, proven by rendering fixtures with a frozen copy of the old graph (`packages/providers/src/test/legacy-render.ts`) and the new one, frame by frame. The only differences are the two fixes below, which only hand-set 1-frame beats and animated images meet.

**The fixes.** zoompan's frames carry no duration, so several 1-frame pieces in a row landed on one timestamp and the 30 fps output dropped one; one zoompan gives each its own. `concat` put each beat's piece on a microsecond clock, rounding down, so after some cuts a frame came a microsecond before the Takumi layer's frame of the same number, and the overlay drew the layer's frame before it: on a 60 s draft, 44 frames showed their text a frame late. The joined video now gets whole-frame timestamps after `concat` (`settb=1/30,setpts=N`), so each frame gets its own text frame, after image and clip cuts alike. ASS drafts don't change: their times sit a centisecond before their frame, where a microsecond can't move a caption. An animated WebP or PNG failed (`-loop` isn't an option of their demuxers); it now shows its first frame.

**The output cut to the video's length, not by `-shortest`.** With the joined stills, `-shortest` was the largest cost left: about 0.95 GB in every draft with audio, whatever its length, while ffmpeg lines the streams up. The output gets `-t` with the video's length instead. The video frames are the same; the audio is the same but its last frame, which `-shortest` cut 15 ms short, and with clip sound mixed the one before it too, since the limiter looks 5 ms ahead. _Alternative:_ `-t` on the post's audio input, which saved as much, but on a real post with a phone clip's sound mixed under it the draft's audio came out 48 kHz stereo instead of the post's 44.1 kHz mono; ffmpeg negotiated the mix's format differently. A small fixture didn't reproduce that, so the verify walk compares a real-shaped post's audio format before and after. `RENDERER_VERSION` stays 2 for this too: an export renders its clips and `draft-clean.mp4` afresh and copies the post's audio file as it is, so the pictures and the words an approval covered stay the same.

**Render slots.** The default is the smaller of (memory − 4 GiB kept for the system) ÷ the memory per slot, and the cores ÷ the cores per slot, at least one. The memory per slot covers the costliest job that holds one (a draft with ASS or Takumi, the CapCut overlay, a 4K HLG `clip import`), with room to spare; the cores per slot are where more drafts at once stopped finishing sooner. Both numbers come from `scripts/measure-render.ts` and are in `docs/research/render-memory.md`. Cores come from `availableParallelism`, which follows a container's share where the runtime reads it. `doctor` says which limit set the number.

## Risks / Trade-offs

- [A pixel-format mix the fixtures miss negotiates differently, and frames shift] → fixtures cover yuvj420p, rgb24, rgba, gray, yuv420p, odd sizes and non-square pixels; the verify walk compares a real-shaped post's frames before and after.
- [Memory still grows about 28 MB per image beat, about 3 GB at 110 beats] → the spec bounds growth (46 beats at most 50 % above 23); posts that long are rare, and the slot size covers a 90 s draft of 40 beats.
- [The default gives a small machine fewer slots than before, held by its cores] → renders there were sharing cores anyway; `render.slots` sets any number, and `doctor` shows why.
- [The frozen old graph lives on in test helpers] → only the identity test and the measuring script use it; a change that means to alter pictures deletes both.

## Migration Plan

Nothing to migrate: drafts and their hashes are unchanged, and `render.slots` set in config.json keeps its value. To roll back, revert the change.
