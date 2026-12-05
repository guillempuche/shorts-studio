## Context

Drafts are rendered by `MediaTools.renderVideo` today, with captions as an ASS file the use case writes. The draft's `inputHash` mixes the post's own inputs with the caption style and the renderer version, so any change to how captions look blocks `capcut export` of an approved draft. ASS times are written in rounded centiseconds, so a caption can show a frame after the frame its time falls on.

Group 1 of the tasks is the groundwork that brand-look, carousel, daily-loop, agent-previews and video-beats build on. Groups 2–4 add Takumi itself, in a pull request of their own; their decisions follow group 1's below.

## Goals / Non-Goals

**Goals:**
- One place in the domain for how a beat moves (`motionAt`) and what text shows (`textAt`), per whole frame.
- ASS captions on exactly the frames `textAt` gives.
- A `Renderer` port, and a draft that records its look apart from the post's own inputs.

**Non-Goals:**
- Takumi, its package and its frames (groups 2–4).
- Font file bytes in the look hash: ASS draws fonts by name today, and brand-look brings font files.
- Pop-in and slide-in lengths: `textAt` gives each text's `age` in frames, and the layouts that draw a pop-in say how long it lasts (group 2, brand-look).

## Decisions

### ASS times one centisecond before their frame

A caption shows from frame round(start·30). ffmpeg's subtitles filter hands libass each frame's time cut down to whole milliseconds, so frame 111 (3.7 s) arrives as 3.699 s. A time exactly on the frame, or rounded down onto it, then shows a frame late on about 2% of frames: in a probe with ffmpeg 9.0.2, `3.70` showed from frame 112 and `6.90` from 208. Times are written as `ceil(frame·100/30) − 1` centiseconds instead, which is still after the frame before (3.3 cs away). Starts, ends and karaoke `\k` boundaries all use it, and an integration test checks frames 99, 111 and 207 and a highlighted word on real ffmpeg output.

Word starts are made monotonic once, in `textTimeline`, so a transcript that lists a word starting before the one ahead of it highlights the same words, in order, in both renderers.

### Zoompan built from the domain's numbers

`motionCurve` holds each motion's numbers; `motionAt` evaluates them, and `motionExpressions` writes them as zoompan expressions that are byte for byte what earlier versions wrote, so no existing draft changes. A test evaluates the expressions on every frame and compares them with `motionAt` (within 1e-6: ffmpeg gets 6 decimals).

### Two versions: video and text

`Renderer.videoVersion` (today's `RENDERER_VERSION`, still 2) covers motion, cutting and encoding. The CapCut clips reproduce those, so it stays in the post's own inputs: a new one blocks exporting older approvals, as today. `Renderer.textVersion` (`ass-1`; Takumi's version later) covers how text is drawn and goes in the look, which never blocks an export. It's an Effect, so a text renderer that doesn't load fails only when asked; the look reads it as `unavailable` instead of failing `post show`.

### The split draft hash

- `inputHash` hashes a keyed object of the own inputs (audio, transcript, beats, images, hook, video version). Absent optional fields drop out of JSON, so later inputs (clips, caption fixes) don't change older posts' hashes.
- `look` records the text renderer, its version and a hash of the caption style, `CAPTION_LAYOUT`, `CAPTION_LIMITS` and `HOOK_LAYOUT`.
- Freshness has a fourth draft value, `look`: own inputs current, look changed. Next steps render it again at stage `draft`, and at `needs-fix`, because the fix asked for may be the look itself. At `approved` and `rejected` it counts as current, because rendering would clear the decision (`currentReview` compares the draft's hash).
- `draft render` keeps an approved or rejected draft whose look alone changed, and says `--force` renders it (`keepsReviewedDraft`).

### Drafts from before the split

They have no `look`. Their `inputHash` is checked with the formula of that time (`legacyDraftInputHash`), with that time's caption defaults written out (`"Arial"`, 80, no highlight) and renderer version 2. So brand-look's new default font can't break their approvals, and drafts from renderer version 1 stay refused, as today. Their look counts as changed, so only those still waiting for review render again; a `needs-fix` draft from before keeps its notes until its own inputs change.

### `render.text`

`ass` (default) or `takumi`. With `takumi`, a job with text fails with `missing-tool` and the fix to set `ass`, and `doctor` shows a failing `takumi` row. A job without text (CapCut clips, `draft-clean.mp4`, music with no hook) never needs the text renderer.

An invalid value in config.json drops the whole file to its defaults, like any invalid setting there; an invalid `SHORTS_RENDER_TEXT` drops only itself.

### Takumi as a provider-side service

`TextLayers` (`packages/providers/src/takumi.ts`) is an Effect service the ffmpeg renderer depends on, not a use-case port: only the renderer needs it today. Carousels and covers add a port when they draw pictures. Its version is read from a constant a test pins to `package.json`, never by loading the native module, so reading a draft's look never starts Takumi; the module loads once (`Effect.cached`), when text is drawn or `doctor` checks it.

### Each text state once, repeated in a stream

`textRuns` (domain) turns the timeline into runs of one state, with each age clamped to its entrance animation, so a caption is drawn once per pop-in frame and once per highlighted word. The stream draws a run, repeats it for its frames and lets it go: keeping every state would hold about 1 GB for a 66 s post. Each picture's byte length is checked, since raw video has no framing.

### Frames into ffmpeg, judged by ffmpeg's exit

The pictures are straight RGBA (a 50 % yellow comes back as `255,255,0,128`), so the overlay keeps ffmpeg's default straight alpha; a probe found opaque yellow at Y 210 and half white over grey at 181, as expected. `-shortest` can end ffmpeg, with exit 0, before it reads every frame when the audio is shorter than the beats: the writing then stops quietly, and only a failed stream or a non-zero exit fails the render. ffmpeg runs under `Effect.acquireRelease`: a failed or cancelled render stops it and waits for it before the slot frees. A write waits for `drain`, or for the pipe to close or ffmpeg to exit, so a dead ffmpeg never hangs it.

### Fonts from `captions.fontsDir` until brand-look

Takumi needs font files. Until brand-look's `fonts/`, the chain is every font in `captions.fontsDir`, `captions.font` first, then Takumi's built-in Geist (Latin only). With Takumi, the look hash covers their bytes (hashed once per size and time). libass sizes a font by its OS/2 win height and CSS by its em, so the layout reads each font's own ratio; with the built-in font it uses Arial's. Characters no font draws are named once per render.

### The text band

From the hook's slide-in start to below the caption block, counted at a full em per size unit so a larger `captions.fontSize` never gets cut off; even top and height for the 4:2:0 blend.

### Bun binaries embed one native file

Takumi's loader finds its native file by package name, which fails in a compiled binary. `scripts/build-binary.ts` imports the target's `.node` file `with { type: "file" }`, sets `TAKUMI_CORE_TARGET` to it, and starts the CLI; `--external @takumi-rs/core-*` keeps the other platforms out. The release runner installs every platform's package with `pnpm install --os --cpu --libc` (the lockfile already lists them). Each binary grows 8–10 MB. Nix checks Takumi in `installCheckPhase`, offline.

### Languages

Catalan, Spanish, Arabic, Hindi and Japanese drew with every character, shaped as libass shapes them, from one font file (docs/research/text-rendering.md). Takumi lays separate text nodes out left to right even in Arabic, so the layout reverses the word row for text whose first letter reads right to left. Words stay flex items, so each can be highlighted, which means lines wrap greedily, where libass balances them. libass itself, with the highlight on, lays Arabic words out left to right and can highlight a word early (a zero-length `\k` syllable): follow-ups for ASS.

## Risks / Trade-offs

- [Rollback] After a revert, drafts rendered by this version have an own-inputs-only `inputHash`, which the old code reads as changed: their approvals can't export until rendered and reviewed again. → Said in the CHANGELOG; one user, and a revert is unlikely.
- [Look hash misses an ASS template change] The template's own numbers (outline, shadow) aren't hashed. → `ASS_VERSION` covers them; its comment says to change it with the template.
- [Drafts waiting for review render again once] The ASS timing changed. → Free, and the user reviews what the renderer makes now.

## Migration Plan

No migration: `look` is optional, and drafts without it are read with the old formula. Deploy as one release.
