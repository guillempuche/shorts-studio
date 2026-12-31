# Approve again on the page when a picture or a voice changed

Builds on: borrowed-sound

## Why

A character's picture, a world's pictures or a voice can change after the user approved the script. The next paid run then refuses until they approve again, but the review page shows nothing to approve, since `post.json` didn't change. The refusal names only the terminal. Someone who only chats with an agent has none, so they're stuck.

## What Changes

- **The page shows the script again** when a picture or a voice it was approved with changed, says what changed, and takes the approval.
- **It asks only when something waits on it.** When the next images or the voice-over need the approval, it counts as a decision like any other. When everything is made, it's a quiet line at the end of the card, which nothing counts.
- **It says what approving leads to:** which beats would then need new images, at a new cost.
- **The refusals send the user there,** when the page can confirm: a passkey, or the Mac asking its owner. The terminal stays as the other way.
- **An open page notices the change** without being reloaded.

Not part of this change: hearing the voice on the page, and sending the user to the page first for every other decision.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-decisions`: the script shown again, when it counts as waiting, what it says, and noticing the change.
- `agent-interface`: the refusals' next steps, and the page named where the Mac can ask.
- `spend-budget`: the dry run's first step after such a change.

## Impact

- Code: `packages/usecases/src/review-page/`, `packages/manifest/src/application/` (`characters.ts`, `worlds.ts`, `user-decisions.ts`), the operations `script`, `audio-voice` and `post`, `apps/review-page`.
- `post.json` is unchanged. Nothing costs more: approving spends nothing, and each paid run still shows its price first.
