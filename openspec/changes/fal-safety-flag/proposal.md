# Images the safety checker flagged

Builds on: nothing

## Why

FAL image requests are sent with `enable_safety_checker: true`, and FAL's response reports `has_nsfw_concepts` per image. `packages/providers/src/fal.ts` reads only the image URL, so a flagged image is downloaded and put on the beat like any other, and nothing tells the user or the agent why it looks wrong. What FAL returns for a flagged image (a blank picture or the real one) isn't confirmed yet; either way it's paid for and shouldn't reach a draft unseen.

## What Changes

- **The flag is read.** The FAL provider returns the image together with whether FAL flagged it. A model whose response has no flag counts as not flagged.
- **Kept, not placed.** A flagged image is kept as an attempt marked `flagged` (it's paid, and "A fetched image SHALL never be dropped" still holds), but it doesn't become the beat's image. The beat stays without a new image.
- **A step to fix it.** The run's result and `post show` name each flagged beat, with a step for the agent: rewrite the prompt (which needs the user's `script approve` again), or reroll.
- **First, find out.** A task records what FAL returns for a flagged request, in `docs/research/`, before the provider change is written.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `spend-budget`: a fetched image that the provider flagged is kept as an attempt but not placed on its beat.

## Impact

- `packages/providers/src/fal.ts` (result schema), the `ImageMaker` port's collect result, `image generate`, attempts (`history.jsonl`), next steps.

Not part of this change: turning the safety checker off, and rewriting prompts automatically.
