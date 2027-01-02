# Tasks

## 1. The rules

- [x] 1.1 Add the recording's numbers to `audio/numbers.ts`, and how far to raise and when to warn in `audio/recording-level.ts`; verify `recording-level.test.ts`

## 2. Measuring and raising

- [x] 2.1 Measure a voice and its background, and convert with a raise, in the `MediaTools` port and its ffmpeg provider; verify `ffmpeg-voice-level.test.ts`, and `ffmpeg-voice-level.integration.test.ts` on made-up recordings: loudness, peaks, timing, silence first, very short, noisy

## 3. The import

- [x] 3.1 Raise quiet speech in `source import`, warn, and ask before the paid step; pass the warning on from `source download`; verify `source.test.ts` and `source-download.test.ts`

## 4. Guides and checks

- [x] 4.1 Update `docs/research/sound.md`, `docs/architecture.md`, the `make-shorts` and `storyteller` skills (then `pnpm skills:sync`) and `changelog/quiet-recordings.md`; verify `pnpm check` and `pnpm check-links`
- [x] 4.2 Walk it with the verify skill, and measure the draft and the CapCut export before and after
- [x] 4.3 Review the diff with `REVIEW.md` and for Effect v4 idiom, then run every check
