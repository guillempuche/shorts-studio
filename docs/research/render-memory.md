# How much memory a render takes

What a draft's ffmpeg run holds at its peak, before and after the render-memory change, and what every job that holds a render slot takes, which sets the `render.slots` default (`packages/manifest/src/application/context.ts`). See [README.md](README.md) for the other notes. Measured on 2026-12-06 on a 10-core Mac with 32 GiB and ffmpeg-full 9.0.2, by [`scripts/measure-render.ts`](../../scripts/measure-render.ts), one run each. The peak is macOS's peak memory footprint (`/usr/bin/time -l`), which counts the memory macOS compresses; the resident size doesn't, and under pressure showed less than half of it.

## Drafts

`node scripts/measure-render.ts drafts`: generated-like JPEGs at 1344×2400, the post's audio, ASS captions. "Looping" is the graph before the change (one input looping at 30 fps per image beat, ended by `-shortest`); "joined" is the graph after it (each image read once, every still moved by one `zoompan`, the output cut to the video's length with `-t`).

| Draft | Image beats | Clip beats | Looping  | Joined  | Looping time | Joined time |
| ----- | ----------- | ---------- | -------- | ------- | ------------ | ----------- |
| 30 s  | 10          | 0          | 3.77 GB  | 1.12 GB | 79 s         | 20 s        |
| 30 s  | 25          | 0          | 5.10 GB  | 1.62 GB | 76 s         | 22 s        |
| 30 s  | 40          | 0          | 6.39 GB  | 2.06 GB | 77 s         | 23 s        |
| 60 s  | 10          | 0          | 6.64 GB  | 1.11 GB | 141 s        | 32 s        |
| 60 s  | 25          | 0          | 7.94 GB  | 1.63 GB | 145 s        | 41 s        |
| 60 s  | 40          | 0          | 9.21 GB  | 2.06 GB | 144 s        | 39 s        |
| 90 s  | 10          | 0          | 9.49 GB  | 1.14 GB | 209 s        | 46 s        |
| 90 s  | 25          | 0          | 10.77 GB | 1.66 GB | 213 s        | 55 s        |
| 90 s  | 40          | 0          | 12.05 GB | 2.06 GB | 215 s        | 62 s        |
| 66 s  | 23          | 0          | 8.34 GB  | 1.55 GB | 158 s        | 43 s        |
| 66 s  | 46          | 0          | 10.31 GB | 2.22 GB | 158 s        | 43 s        |
| 60 s  | 10          | 10         | 4.89 GB  | 1.50 GB | 78 s         | 24 s        |

What it shows:

- **Before, two costs grew.** Each image beat's looping input held about 85 MB for the whole run, and the peak grew by about 95 MB for every second of draft. With the joined graph, `-shortest` alone cost a steady 0.95 GB (below); how much of the looping graph's growth with length was `-shortest` wasn't separated.
- **After, only the stills.** The peak is about 0.8 GB plus about 31 MB per image beat, whatever the draft's length: each still is upscaled to 2496×4448 when it's read and held until `zoompan` reaches it. 46 beats peak 43 % above 23.
- **Clip beats cost no more than images.** Between clips, the one moving stream is split by frame range, and a stretch waiting behind a clip holds no frames.
- **3–5× faster,** since each still is upscaled once instead of 30 times a second.

Probes on the way, on a 60 s draft of 10 beats: with neither audio nor captions the joined graph peaked at 1.08 GB at 30 and at 60 s; ASS captions added nothing; `-shortest` added 0.95 GB, cutting the output with `-t` added none (cutting the audio input did too, but changed the mixed audio's sample rate on a real post). libass loads every file in its font folder, which cost 0.6 GB when a first version of the script pointed it at the media folder; drafts give it a folder of their own. Variants of the joined graph, without audio or captions, at 23 and 46 beats: normalising every image to 1344×2400 before one shared upscale took 1.33 and 1.81 GB (but resampled imported images twice, changing their frames); a joined chain per stretch of images between clips took 1.61 GB at 23 beats with 7 clips, against 1.58 for one chain split by range; `movie=` sources took 1.57 and 2.34 GB; one-thread decoders changed nothing.

## Cuts between worlds

`node scripts/measure-render.ts crossfades`: 90 s drafts of 40 and 100 image beats with the post's audio and ASS captions, cut hard, with every beat crossfading in, and with every beat crossfading and every other one finished (faded, fine grain, soft glow). Measured on 2026-12-11, on the same Mac, one run each.

| Draft | Beats | Cuts                                            | Peak    | Time |
| ----- | ----- | ----------------------------------------------- | ------- | ---- |
| 90 s  | 40    | hard                                            | 2.06 GB | 74 s |
| 90 s  | 40    | every beat crossfades                           | 2.15 GB | 77 s |
| 90 s  | 40    | every beat crossfades, every other one finished | 2.20 GB | 77 s |
| 90 s  | 100   | hard                                            | 3.64 GB | 64 s |
| 90 s  | 100   | every beat crossfades                           | 3.71 GB | 78 s |
| 90 s  | 100   | every beat crossfades, every other one finished | 3.78 GB | 84 s |

What it shows:

- **Cuts cost almost nothing, whatever their number.** One `maskedmerge` does every crossfade and another every dip. Each grade, grain and glow in use is one filter for the whole draft, switched on over its frames. The two streams the crossfades split into are never more than 9 frames apart.
- **An `xfade` per crossfade would not have fit.** In a probe during planning, an `xfade` chain added about 22 MB per crossfade and held it to the end: 40 crossfading beats went from 1.73 to 2.62 GB. At 100 beats, that would have pushed a draft past the 4 GiB slot.
- **No change to the slots.** The costliest draft here takes 3.78 GB, inside the 4 GiB a slot keeps for it, so neither the slot maths nor a cap on cuts changed.

## Jobs that hold a render slot

`node scripts/measure-render.ts slots`: each job through its provider, in a process of its own, as the operations run it. The node process and its ffmpeg are measured apart; together is the most the job can hold at once.

| Job                                                | Node    | ffmpeg  | Together | Time |
| -------------------------------------------------- | ------- | ------- | -------- | ---- |
| `draft render`, 90 s, 40 beats, ASS captions       | 0.12 GB | 2.12 GB | 2.24 GB  | 62 s |
| `draft render`, the same, Takumi captions          | 0.19 GB | 2.11 GB | 2.30 GB  | 63 s |
| `capcut export`'s text overlay, 90 s (ProRes 4444) | 0.19 GB | 0.69 GB | 0.88 GB  | 25 s |
| `clip import`, 10 s of 4K HLG at 60 fps            | 0.12 GB | 2.64 GB | 2.76 GB  | 10 s |

Then the same 60 s draft of 25 beats, several at once:

| At once | Wall time | Drafts per minute |
| ------- | --------- | ----------------- |
| 1       | 41 s      | 1.47              |
| 2       | 77 s      | 1.57              |
| 3       | 120 s     | 1.50              |
| 4       | 151 s     | 1.59              |

One draft already keeps all 10 cores busy: more at once finish no sooner in all, each just takes longer.

## The `render.slots` default

The smaller of:

- **Memory:** one slot per 4 GiB of the memory left after 4 GiB kept for the system, agents and a browser. The costliest job above takes 2.76 GB; 4 GiB leaves room for a longer post (about 100 image beats) or a longer 4K clip.
- **Cores:** one slot per 5 cores. Past one render per 5 cores, more at once only slows each one, so a story waits for a slot instead.

At least one either way. This Mac (32 GiB, 10 cores) gets 2, set by its cores; before, one per 8 GB of memory gave it 4. A 16 GB machine with 8 cores gets 1, and 64 GiB with 16 cores gets 3. `doctor` shows the number and which limit set it, and `render.slots` in config.json sets any other.
