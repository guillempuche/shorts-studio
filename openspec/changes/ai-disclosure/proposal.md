# AI disclosure at publish time

Builds on: nothing

## Why

TikTok, YouTube and Instagram ask creators to label realistic content made with AI, and on 2026-12-02 Instagram started holding back unlabelled realistic AI posts, still images included, from recommendations. A shorts-studio post is mostly AI images, yet nothing reminds the user to turn the label on, and the post doesn't record whether they did.

## What Changes

- **The post knows what AI made.** It's worked out, never stored, from what the post already records: beats with a `generated` image, clips with origin `ai`, and audio with origin `ai`. `post show` lists them.
- **Publishing asks for a decision.** `post publish` on a post with AI-made parts needs `--ai-label on|off`, and records it with the platform. Without it, it refuses with `usage`, naming the parts and the flag. Whether content looks realistic is the user's call, so the CLI never decides it; `off` is recorded as the user's choice.
- **Next steps name the label.** While a post with AI-made parts waits to be published, `post show`'s step for `post publish` says to turn on the platform's AI label when the images look real.
- **The make-shorts skill** asks the user about the label before recording a platform.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `post-manifest`: a published platform records the AI label decision; the post reports its AI-made parts.

## Impact

- `packages/domain/src/post.ts` (published entries), `packages/usecases/src/operations/lifecycle.ts` (`post publish`), next steps, `pnpm schemas`.
- Posts published before this change keep their entries; their label is unknown, not `off`.

Not part of this change: detecting realism, C2PA Content Credentials in the video, and setting the label through a platform's API.
