# Mixed-direction text in reading order

Builds on: nothing

## Why

Takumi draws each word on its own, so it can take the highlight colour, and shorts-studio puts the words in order. Today it only reverses the whole row when a text starts in a right-to-left script. Text that mixes directions comes out wrong: "New York" inside Arabic reads "York New", an Arabic phrase inside English runs backwards, and a right-to-left sentence's last mark lands inside it. It also counts one line that takes letters from two fonts as two, so `draft check`, slides and covers report text past its box that isn't. Both must be right before Takumi can draw captions by default.

## What Changes

- **Order.** Captions, hooks, slides and covers drawn by Takumi put the words of each line in the order Unicode's bidirectional rules give (UAX 9). Lines still break where they do today, and each word keeps its colour.
- **Line count.** A line counts once, whichever fonts its letters come from.
- **Looks.** Only the look of text that has right-to-left letters and something else (other letters, digits, punctuation, emoji) changes. Any other draft, cover or carousel stays up to date.
- **A dependency:** `bidi-js` 1.1.0 (MIT) works out the order.

Out of scope: making Takumi the default, warning about letters no font has, balanced lines, and libass's own order of highlighted right-to-left captions.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `media-pipeline`: Takumi draws mixed-direction text in reading order, and measures lines that use two fonts.

## Impact

- `packages/providers/src/text-order.ts` (new), `takumi-layout.ts`, `takumi.ts`; `packages/domain/src/text-direction.ts` (new).
- The looks recorded by drafts, covers and carousels: `packages/usecases/src/render/freshness.ts`, `covers.ts`, `carousel-checks.ts`.
- `packages/providers/package.json`, the lockfile and `flake.nix`'s `pnpmDeps` hash.
