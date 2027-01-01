# An image from another world is confirmed before the script

Builds on: nothing

## Why

Picking an image made in another world moves its beat to that world, and that takes the script's approval back. The review page let the user confirm such a pick and the script's approval at once. With the approval first, the page said "script approved" when it no longer was. With the pick first, the user approved a world that the script on the page never showed.

## What Changes

- **The page refuses the pair** before the user is asked to confirm, and says to confirm the image first, then approve the script. It already does this for a look.
- A pick that leaves its beat in its world is still recorded beside the approval.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `review-decisions`: which pick can't be confirmed together with an approval.

## Impact

- Code: `packages/usecases/src/review-page/apply.ts`, and `pickMovesBeat` in `packages/usecases/src/operations/attempt.ts`.
- Nothing stored changes, and nothing costs more.
