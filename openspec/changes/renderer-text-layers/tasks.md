# Tasks

## 1. Groundwork

- [x] 1.1 `motionAt` in the domain, with tests; ffmpeg's zoompan expressions built from the same numbers
- [x] 1.2 `textAt` in the domain: caption, pop-in and hook per whole frame, and the words spoken so far when highlight is on; tests at frames that fall on exact times (3.3 s) and between frames (3.316 s)
- [x] 1.3 `toAss` snaps every time to whole frames
- [x] 1.4 A `Renderer` port; `MediaTools` keeps `duration`, `extractAudio` and `copyAudio`
- [x] 1.5 Draft jobs carry caption groups, style and hook; the ffmpeg provider calls `toAss` itself
- [x] 1.6 `render.text` (`ass` or `takumi`, default `ass`) in settings and `config.schema.json`
- [x] 1.7 The draft records its text renderer, its version and look hash (layout, look values); font file bytes with fallbacks join the hash in brand-look (its task 1.8)
- [x] 1.8 Split the draft's input hash into the post's own inputs and the look; `capcut export` checks only the first

## 2. Takumi

- [x] 2.1 `@takumi-rs/core` at an exact version; draw each distinct text state once, from a layout
- [x] 2.2 Pipe raw frames into the draft's ffmpeg run; blend as `yuva420p` over `yuv420`, only in the layout's text band
- [x] 2.3 Exactly the draft's frame count; no Takumi when there's no text
- [x] 2.4 Words and the hook passed as text, never markup; test `<`, `&`, quotes and emoji
- [x] 2.5 Outline as its own layer under the letters
- [x] 2.6 `eof_action=endall`; fail when fewer frames were sent than the draft has; stop ffmpeg on cancel
- [x] 2.7 `capcut/text-overlay.mov` (ProRes 4444) only when renderer, version and look hash match the draft; otherwise leave it out and say why
- [ ] 2.8 Check that CapCut desktop imports the overlay with transparency
- [x] 2.9 Reference pictures for each caption layout, checked in tests and before any Takumi upgrade
- [x] 2.10 The overlay is made inside `capcut export`'s one render slot, never a second (parallel-stories, if archived first)

## 3. Languages

- [x] 3.1 Test captions in Catalan, Spanish, Arabic (right to left), Hindi and Japanese against libass; record what Takumi gets wrong
- [ ] 3.2 Make `takumi` the default only when 3.1 passes, in a later change

## 4. Packaging and checks

- [x] 4.1 Bun binaries: a direct `require` of the native file for each target platform
- [ ] 4.2 Nix: check the package renders on Linux with no network
- [x] 4.3 `doctor` checks Takumi always: a failure with `takumi`, a warning with `ass`
- [x] 4.4 Drawing commands fail with `missing-tool` when Takumi doesn't load
- [x] 4.5 Docs: architecture, providers, and the README's comparison table
- [x] 4.6 The verify skill: a `binary` flow that builds and runs the Bun binary through `scripts/smoke-binary.ts`, and a `render` step that compares one frame drawn by `ass` and by `takumi` and checks `text-overlay.mov` keeps transparency
