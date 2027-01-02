# Tasks

## 1. The record

- [x] 1.1 Add `publishedCarousels` and a slide picture's `ai` to the Post schema, and run `pnpm schemas`; verify `post.test.ts`: a post from before reads with no unknown keys, and both fields round-trip
- [x] 1.2 Define "only a carousel" in the manifest as slides or a record of them with no video side, and have `stageOf` use it; verify `post.test.ts`: posted for a carousel-only post, also once its slides are removed, and the video's stage kept beside a recorded carousel

## 2. Whether AI made a slide's picture

- [x] 2.1 Record `ai` from each kind of picture, take it with a file in `carousel set` and `slide set`, recognise Midjourney's downloads with `inspectFile`, and keep it when the same picture is set again; verify `carousel-publish.test.ts`
- [x] 2.2 Work out which slides AI made and which aren't known, older slides included, in `ai-parts.ts`; verify `ai-parts.test.ts`

## 3. Recording and numbers

- [x] 3.1 Give `post publish` `--what`, the carousel's readiness, its refusals with the platform's own steps, and the label question; verify `carousel-publish.test.ts` and `lifecycle.test.ts`: each status, a slide changed under the lock, both on one platform, a video that isn't ready, a corrected address after the slides changed, every existing video test unchanged
- [x] 3.2 Give `post stats` `--what` and refuse the watch numbers for a carousel; verify `carousel-publish.test.ts` and `post-stats.test.ts`

## 4. What the user is told

- [x] 4.1 Steps after an approval, after recording and at the end, `what` on the video's steps beside a carousel, a platform to drop, and archiving held back while approved slides aren't recorded; verify `carousel-publish.test.ts`
- [x] 4.2 `post show`'s text for a posted carousel; verify `carousel-publish.test.ts`
- [x] 4.3 Leave posted slides out of the review page's inbox; verify `carousel-publish.test.ts`
- [x] 4.4 A carousel's row in `post report` and its properties in `note export`; verify `report.test.ts`, `carousel-publish.test.ts`, `note.test.ts`: two rows for one post, sums, sorting and filters by row, existing CSV columns in place

## 5. Guides and checks

- [x] 5.1 Update the `make-shorts` skill's carousel flow (then `pnpm skills:sync`), `docs/architecture.md`, `docs/research/carousels.md` and `changelog/finish-carousel.md`; verify `pnpm check` and `pnpm check-links`
- [x] 5.2 Walk it over MCP with the verify skill, wrong inputs included; the approval is the user's, so it and the steps after it are not walked, and tests cover them
- [x] 5.3 Review the diff with `REVIEW.md` and for Effect v4 idiom, then run every check
