# Platform length limits

Builds on: nothing

## Why

Nothing checks a post's length against the platforms. A vertical YouTube video over 3 minutes isn't a Short, and Instagram doesn't recommend Reels over 3 minutes to new audiences. A post made from long audio is only found out when it's uploaded, after images and renders are paid for.

## What Changes

- **Limits as data** in `packages/domain/src/direction.ts` (`PLATFORM_LENGTH`), with their source and the day they were checked, read on each platform's own help pages ([research](../../../../docs/research/platform-length.md)): YouTube Shorts 180 s, Instagram Reels 180 s for reaching new audiences, TikTok 600 s, its in-app recording cap.
- **Warnings, not refusals.** Every step that knows the post's length warns when it runs past a platform's limit, naming the platform, the limit and how far over. Nothing fails and `next` doesn't change, because a longer post is still valid for some uses.
- **Only the post's platforms.** A post with copy is checked against the platforms it has copy for; one with no copy yet, against all of them.
- **Early.** Where the audio lands (`source import`, `audio voice`, `audio music`, `attempt pick` of a voice-over or music), and before it's paid for: `script set` and `audio voice --dry-run` estimate a voice-over from the script's words, and `audio music --dry-run` from `--seconds`. Then again in `post show`, `draft check` (a warning, not a problem), `draft render` and `post finalize`, which measures the video that's published.
- **Self-healing.** Each warning carries the step that fixes it: the agent's when it's free and its own (a shorter script before approval, shorter music on a dry run), else the user's. The make-shorts skill says which to take.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `media-pipeline`: audio longer than a platform's limit is reported.

## Impact

- `packages/domain/src/direction.ts`, `platform-length.ts`, `spoken.ts`, `post.ts` (`final.durationSec`); `packages/usecases/src/length-warnings.ts` and the operations above; the make-shorts skill; `docs/research/platform-length.md` for the sources.

Not part of this change: trimming audio, and limits for carousels.
