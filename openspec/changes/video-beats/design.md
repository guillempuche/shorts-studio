## Context

Every beat is one image today. renderer-text-layers group 1 gave drafts a `Renderer` port, a draft hash split into the post's own inputs and its look, and every timing in whole frames. render-memory will later join the image beats into one stream to lower ffmpeg's memory. voice-music-animate will make AI clips. This change adds the clip slot they all fill, and the user's own footage as its first source.

## Goals / Non-Goals

**Goals:**
- One clip slot on a beat, the same for every source, used by the draft and the CapCut export.
- Phone video in any common form converted once, so drafts cut it frame for frame.
- Posts without clips render, hash and export exactly as before.

**Non-Goals:**
- Motion on clips, ducking, video carousel slides, stock footage, generating video.
- Stills of clip beats: nothing takes stills yet (agent-previews, carousel and daily-loop do).
- render-memory's joined-frames graph.

## Decisions

**A working copy, converted once.** Rendering straight from the original would repeat the costliest work (4K decoding, the HDR float pipeline) on every draft and export, and frame exactness on variable-rate video would depend on the draft's graph. The copy starts at the clip's start, so the draft reads it from 0. It's named by the original's hash, the start frame and `ClipTools.convertVersion`: the same clip from the same start is converted once, and a fix to the conversion makes new copies instead of reusing bad ones. The start is snapped to a whole frame first, so starts a hair apart share a copy.

**A port of its own.** `ClipTools` (probe, convert, count frames) sits beside `MediaTools`, which is audio. The use case reads the probe (size, length, sound, colours) and decides; the ffmpeg provider probes again when converting, so the port carries no ffmpeg stream indexes or tags.

**What counts as video.** ffprobe's first video stream that isn't cover art (`attached_pic`), in a format that isn't a single image (`image2`, `*_pipe`). The working copy maps exactly that stream and the first audio stream, so the probe and the conversion judge the same streams. The video stream's own length is used, not the file's, which can be longer.

**Colours.** HLG and PQ by their transfer tag; Dolby Vision by its base layer's compatibility id (1: HDR10, 4: HLG, 2: SDR); anything else with Dolby Vision (profile 5), and wide-gamut primaries with no transfer tag, are refused with `missing-tool`, since a guess gives wrong colours silently. HDR is scaled and linearised in one `zscale`, after `fps=30`, so the float stage runs on as few and as small frames as it can, then tone-mapped with `mobius` at 100 nits, which kept SDR-range colours as they were on a synthetic HLG and PQ test. Every copy is tagged BT.709 limited range with `setparams`: encoder options alone lost to the frames' own unknown tags. A failed HDR conversion is `missing-tool` too, as the spec asks for HDR `zscale` can't convert.

**Size.** `workingSize` (domain) gives the smallest even size at which a 1080×1920 crop fits whole, and the provider scales to exactly that, so what `clip import` reports (the share of the width kept, the enlargement) is what the copy is. A 1920×1080 clip becomes 3414×1920: it keeps about a third of its width and is enlarged 1.8×.

**Covering the beat, in frames.** The import checks before converting, from the probe, so nothing is converted for a clip that can't fit, and again after, from the copy's counted frames, since converting can give a frame fewer than the probe suggests. The draft checks again from the recorded frames, because beats can grow after a re-cut.

**Rendering.** Each clip beat is its own input (read for its frames and 0.1 s more, or whole when held) and its own filter piece: `tpad` to hold, `trim` to exactly the beat's frames, `crop` at the focus. They join the image beats in the same `concat`. With no clip sound, the arguments are byte for byte those of the version before, so `RENDERER_VERSION` stays 2 and approved drafts still export; a test pins them. render-memory replaces only the image beats' inputs and pieces, so clip beats need no rework there.

**Sound.** A clip's own sound plays only when set to `under`, the clip has sound, and it isn't someone else's (`soundOf`). It's cut to its beat, lowered by `CLIP.underDb` (−14 dB), delayed to the beat's start and mixed with `amix normalize=0` (which keeps the voice's level), then `alimiter`, so the sum never clips. A job without the post's audio (a CapCut clip) mixes over silence as long as the video. In `capcut export`, only `--mute` silences clip sounds: the post's audio being someone else's says nothing of the user's own footage.

**Hashes.** `draftInputHash` adds a `clip` key per beat only when there is one, so posts without clips keep their hash. A draft from before the look split has a hash that can't see clips, so a clip on any beat makes it out of date.

**Re-cuts.** `carryClips` runs inside `beat plan`'s write to post.json, so a clip imported while the plan was being cut counts. Dropping a clip needs `--force`, as dropping prompts does; next steps that offer a re-plan say it may drop clips, and the re-cut by moment isn't offered over clips.

**Imports and concurrency.** Converting holds the post's render lock and one render slot. The clip is attached only if its beat still has the start and end it was checked against; otherwise `conflict`, and the copy stays for the next try.

## Risks / Trade-offs

- [Real iPhone footage, Dolby Vision above all, was not converted in testing] → the parsing is tested on ffprobe's output shape; the PR says a real clip is untested.
- [A 1080p HDR conversion peaked near 2 GB in a spike] → it runs in a render slot; measured below.
- [`clips/` only grows: every new start is a copy of up to 60 s] → said in the architecture doc; no clean-up in this change.
- [Lane conflicts with Takumi's changes to `ffmpeg-render.ts` and `capcut.ts`] → clip handling sits in named helpers (`clipInput`, `clipPicture`, `soundMix`, `renderBeatOf`).

## Measurements

On a 10-core Mac, ffmpeg-full 9.0.2, through `bin/shorts-studio` in the verify sandbox (`/usr/bin/time -l`; peak memory is the largest process, which is ffmpeg). Today's graph, before render-memory.

| Run                                                            | Beats | Time   | Peak memory |
| -------------------------------------------------------------- | ----- | ------ | ----------- |
| `draft render`, 30 s of music, image beats (1080×1920 PNG)     | 14    | 15.7 s | 3.03 GB     |
| `draft render`, the same, clip beats (portrait working copies) | 14    | 9.1 s  | 2.18 GB     |
| `clip import`, 3 s landscape SDR (copy 3414×1920)              | 1     | 5.5 s  | 1.85 GB     |
| `clip import`, 3 s landscape HLG at 60 fps (copy 3414×1920)    | 1     | 9.1 s  | 2.11 GB     |

A clip beat costs less than an image beat today: it's decoded at its size, with no 2496×4448 upscale or `zoompan`. Converting is what costs, and it's done once, in a render slot.
