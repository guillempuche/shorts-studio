# Platform length limits

Builds on: nothing

## Why

Nothing checks a post's length against the platforms. A vertical YouTube video over 3 minutes isn't a Short, and Instagram doesn't recommend Reels over 3 minutes to new audiences. A post made from long audio is only found out when it's uploaded, after images and renders are paid for.

## What Changes

- **Limits as data** in `packages/domain/src/direction.ts`, with their source and the day they were checked, like model prices: YouTube Shorts 180 s, Instagram Reels 180 s for recommendation. TikTok's limit is added once checked against TikTok's own pages.
- **Warnings, not refusals.** `source import`, `post show` and `draft render` warn when the audio is longer than a platform's limit, naming the platform, the limit and how far over. Nothing is refused, because a longer post is still valid for some uses.
- **Early.** The warning appears at `source import`, before anything is spent on images.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `media-pipeline`: audio longer than a platform's limit is reported.

## Impact

- `packages/domain/src/direction.ts`, `source import`, `post show`, `draft render`; `docs/research/` for the sources.

Not part of this change: trimming audio, and limits for carousels.
