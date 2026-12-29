# Pick the look that was shown

Builds on: creative-modes

## Why

`world offer` shows a story's opening in two or three worlds, and the user picks one with `world pick` or on the review page. The pick took the last look _drawn as an offer_ in that world, which isn't always the one shown:

- an opening drawn by `image generate` and then offered was shown, and `world pick` said it wasn't offered;
- a world offered with model A, then B, then A again showed A's picture, and `world pick` took B's;
- a look paid for earlier and fetched by an offer of other worlds was never shown, and `world pick` took it.

Someone who only chats sees the pictures in the chat and says "that one", so they got another picture or a refusal.

## What Changes

- Every real run of `world offer` records which attempt it showed for each world, as a line of its own in the post's `history.jsonl`.
- `world pick`, the review page and `post show` read the same thing: each world's look last shown, unless it was flagged or drawn from another prompt.
- While looks wait for a pick, the page lists each picture once, as a look, and `attempt pick` leaves it to `world pick`.
- `world pick` saves only the look the user confirmed, and refuses one whose file is gone.
- `world offer` says how to pick, also when the opening already has an image.
- `world offer` says before the price is accepted what a pick undoes: the script's approval, pictures to pay for again, and, after a first pick, that the next one needs the user's terminal.
- `post history` marks the looks that can be picked now, and the terminal shows the look's model and picture before the user confirms.
- When a world's last look was flagged, `world pick` says so instead of "wasn't offered", and never takes an older look in its place.
- An older shorts-studio can't read a history with the new line, so machines that share posts update together, as with earlier additions to that file.

Not part of this change: what an offer draws, sends or costs, and `post show`'s next step for a post whose opening already has an image.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `image-worlds`: which look a pick takes, and which looks the page and `post show` list.

## Impact

- `packages/domain/src/attempts.ts`: the `offer` line, and one rule for each world's last look.
- `packages/usecases/src/operations/world-offer.ts`: records what it shows; picks by that rule.
- `packages/usecases/src/review-page/inbox.ts`: lists looks by the same rule.
- `packages/usecases/src/review-page/view.ts`, `packages/usecases/src/operations/attempt.ts`: leave a look waiting for a pick to `world pick`.
- `packages/usecases/src/images/freshness.ts`, `packages/usecases/src/operations/post.ts`, `packages/usecases/src/operations/post-history.ts`: what a pick undoes, and which looks are on offer.
- `docs/architecture.md`, `changelog/pick-shown-looks.md`. No change to `post.json`, spending or who decides.
