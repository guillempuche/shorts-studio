# Design

## Context

The page (`beatsToRequest`) and the run (`planOf`) each work out which images are made. The page can't ask the run: it has neither the image provider nor its model.

## Decisions

- **Reuse `flaggedFor`,** which `post show` and `draft render` already follow, rather than add a third rule.
- **A test compares the two** over posts at different points, so they can't drift apart unnoticed. One shared function waits for step 10.5 of `bounded-contexts`, which moves both.

## Risks

- `flaggedFor` doesn't see the model, the world or the style. After one of them changes, a run sends the flagged beat again, while the page, like `post show`, still takes it as skipped. The approval is then offered as a line instead of counted, and the run says it needs it.
