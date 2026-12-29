# The price before the approval

Builds on: nothing

## Why

People ask what a video will cost before they approve its script: in 8 of 9 test conversations that reached it. Today `image generate` and `audio voice` refuse even a dry run until the script is approved, so the agent can only guess from the price list or say "after you approve".

## What Changes

- **A dry run works before the approval.** `image generate`, `audio voice` and `audio music` price the post as it is now and say what the real run waits for: the user's approval, or prompts not written yet. Their next step is that, not the paid run.
- **The price counts what approving would send.** Reference pictures cost extra on some models, and a post lists them only once it's approved. The dry run counts them as approving now would.
- **The price shows by itself.** When the approval is the next step, `post show`, `script set`, `beat set`, `post fork` and `review wait` say the price with it. An agent doesn't have to think of asking. What keeps it from being known or paid comes before the approval.
- **What can't be counted yet is named, not guessed.** A script read by an AI voice has no beats until it's recorded, so its answer prices the voice and gives the price of one picture.
- **A prompt changed mid-run isn't paid for.** A beat that carries on from one made in the same run is planned again once that image is there. The approval is now checked again then.
- **Everything else stays.** A real run without the approval is refused as today, with the same code, and its fix now says to tell the user the price first. So is a run without `--yes` (`yes` over MCP). Approving is never a yes to spending: the estimate and `--yes` still come after it.

Not part of this change: the price on the review page or in `script approve`'s own question, a rough number of images for a story not recorded yet, clips (only beats the user marks after the draft are animated), and any change to the caps.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `spend-budget`: dry runs before the approval, and what they count.
- `agent-interface`: the price with the approval step.
- `image-worlds`: a dry run prices a world whose pictures changed since the approval.

## Impact

- `packages/usecases/src/operations`: `image.ts`, `image-requests.ts`, `paid-audio.ts`, `audio-voice.ts`, `audio-music.ts`, `script.ts`, `beat.ts`, `post.ts`, `post-show.ts`, `post-fork.ts`, `review.ts`, `audio.ts`.
- `packages/usecases/src`: `operation.ts` and `confirm.ts` (how a dry run was asked for), a new `manifest/post-price.ts` and `post-price.ts`, `manifest/user-decisions.ts` and `ledger.ts` (words), `app-ports.ts`, `packages/providers/src/index.ts`, and one line each in `apps/cli/src/cli.ts` and `apps/mcp/src/mcp.ts` (not its instructions).
- The `make-shorts` and `storyteller` skills, `docs/architecture.md`, `CHANGELOG.md`. No change to post.json, the ledger, the caps or who decides.
