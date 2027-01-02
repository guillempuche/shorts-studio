# Finish a carousel like a video

Builds on: nothing

## Why

A post that is only a carousel stops at "post them from `carousel/<platform>/`". `post publish` records a platform only for an approved draft, a final video or a post already published, so approved slides can't be recorded. Without a record, `post stats` refuses their numbers and `post report` shows neither. And slides made from the user's own files never bring up the AI label, even when AI made the pictures.

## What Changes

- **`post publish` records a carousel** on Instagram or TikTok once the user approved that platform's slides as they are now. The record names the render that went up, and says how many slides it had and its first title.
- **A video and a carousel are kept apart,** on the same platform too. A new `--what video|carousel` says which one. It's needed only when the post could mean either; a post that is only a carousel never needs it.
- **The AI label is asked about for slides too,** once per platform, when AI made a slide's picture or nobody said whether it did. `carousel set` and `slide set` take `"ai": true` or `false` with a file, and recognise Midjourney downloads on their own.
- **`post stats` takes a carousel's numbers:** views, likes, comments, shares, saves and follows. The three watch numbers stay for videos.
- **`post report` gives a carousel a row of its own,** beside the videos, with new columns that say what the row is and how many slides it had. `note export` writes its address, label and numbers too.
- **`post show` leads through it:** post the slides, record where, save the numbers, archive. A post that is only a carousel reaches `posted`.

Out of scope: a clip inside a slide, slides without text, quote cards, more than 10 slides, scheduling, platforms other than Instagram and TikTok, taking back a recorded publication, and how many slides people saw (see the design).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `post-manifest`: the record of a posted carousel, the stage of a post that is only a carousel, whether AI made a slide's picture, the label decision and the numbers.
- `review-decisions`: posted slides don't come back to the inbox.
- `agent-interface`: `--what`, who acts next when slides aren't approved, the steps after an approval, and the report's and note's carousel.

## Impact

- `post.json` gains `publishedCarousels` and `carousel.slides[].photo.ai`, both optional. Posts from before read as they did. An older version still shows a post that has either, names the keys it doesn't know and refuses to change it, as it does for any newer field.
- Code: `packages/manifest/src/domain` (post, carousel, ai-parts), `packages/domain/src` (report, note), `packages/usecases/src` (`post-publish`, `post-stats`, `post-report`, `note`, `post`, `post-show`, `carousel-steps`, `slide-photos`, `review-page/inbox`), the post's JSON Schema, the `make-shorts` skill, `docs/architecture.md`.
- `post report`'s output: `attempts` and `spentUsd` are left out of a carousel's row when the post also has a video row, and CSV gets its new columns at the end. Scripts that read the existing columns keep working.
- Nothing costs money, and no decision moves: approving the slides stays the user's.
