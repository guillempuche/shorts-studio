# Long words that fit their box

Builds on: nothing

## Why

A word wider than its text box, such as a link, is drawn past both edges of a slide, and `carousel check` says nothing: it counts lines, never width. Covers, hooks and captions have the same gap, with both text renderers. Someone who only chats with an agent finds out when they look at the picture, and the agent has nothing to act on.

## What Changes

- **Takumi makes the word fit,** on slides, covers, hooks and captions. It shrinks the box's text by up to 10% if that keeps the word whole. Otherwise the word breaks where a reader expects: after `/`, `-`, `_` and the like, before a dot, between the words of a hashtag. Then the text shrinks, to 75% of its size at the least. Only what still doesn't fit is cut.
- **A cut word is a warning.** `carousel check`, `carousel render` and `cover render` name it and draw the picture anyway: the word is readable, and nothing leaves the frame. `draft check` lists it. The advice depends on the kind of word (a link, a hashtag, a handle or email, a number), and is said once for each kind.
- **Lines that don't fit are still refused** on slides and covers, now after shrinking. A very long link can take more lines than its box holds.
- **libass can't break or shrink a word,** so with `render.text` set to `ass`, every word wider than its box is reported, except in letters the caption font lacks, which can't be measured: the result says so. How libass draws doesn't change.
- **`draft render` reports text past its box and words too wide,** as `draft check` does. No next step led an agent to the check. An up-to-date draft lists them too, until the user reviews it.
- **Refusals and cut words give next steps:** one call for each kind of problem.
- **Looks.** Only a draft, cover or carousel with such a word counts as an old look. Text that fits draws as before.
- **`capcut export` gives a next step** when it leaves the styled captions out because the look changed: ask the user, render, review again.
- **Approved slides stay as they are** in `carousel render`, whatever a check would say about them now.
- **Captions are measured as they're drawn:** at the drawn size, and word by word.

Out of scope: hyphenating by language, shrinking other text that has too many lines, centring long words that Takumi already wraps by itself, and making Takumi the default.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `media-pipeline`: words wider than their box are made to fit, or reported.

## Impact

- `packages/providers/src/long-words.ts` (new), `takumi.ts`, `takumi-layout.ts`.
- `packages/usecases/src/render/ports.ts` (what a measurement takes and says), `render/wide-words.ts` (new), `render/freshness.ts`, `draft-problems.ts`, `carousel-checks.ts`, `carousel-steps.ts`, `covers.ts`, and the `cover`, `carousel-render`, `draft`, `draft-check` and `capcut` operations.
