# A flagged image doesn't wait for an approval

Builds on: `approve-again` (archived)

## Why

`image generate` skips a beat whose unchanged request the provider's safety checker flagged: it needs a new prompt or a reroll first. The review page still counted such a beat as an image to make. So when a picture changed after the script's approval, the page said an approval was holding up a run that would in fact send nothing.

## What Changes

- **A flagged beat holds nothing up.** The approval again is then a line at the end of the card, as when every image is made.
- **The card names the beats after a flagged one.** Approving with new pictures makes the flagged beat's request another one, so the next run sends it, and makes again the beats that carry on from it. Those with an image are now named.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-decisions`: when an approval again counts as waiting, and which beats it names.

## Impact

- Code: `packages/usecases/src/images/freshness.ts`.
- Nothing stored changes, and nothing costs more.
