# A clear, professional review page: one card per post

Builds on: signed-review

## Why

signed-review's review page works, but it reads like two pages stacked. Its inbox lists what waits ("demo: draft to review") with a link to "watch the draft below", and below it each post has its own section: the video, the notes, the checks, the strip of beats. To review a draft the user scrolls between the video and the decision, and to note a beat they type its number in a box ("3: too dark"), though pausing and pressing N already notes the beat on screen. With three posts the page repeats itself and grows long. A walk through it as a first-time user on 2026-12-12 found the user deciding in one place and looking in another.

## What Changes

- **One card per post.** Each post that waits on the user is one card: what waits on it, then the draft playing in the card, its beats, and its decisions at the end. No separate inbox list, and no second section repeating the post.
- **A board of the post's beats inside the card.** Each beat shows its picture, its words, and a note box of its own, saved at once on that beat; clicking a beat plays the draft from it. Beat notes no longer need a number typed in front.
- **What waits comes first.** Cards are ordered by what the user must do (scripts, then attempts, then drafts, then slides), and a post with nothing waiting folds to one line with its status.
- **One place for each decision.** The script's approval sits with the script and its prompts, the draft's review under the draft and its beats, an attempt's pick beside its beat. The batch, the summary and the passkey stay as signed-review made them.
- **A professional look built on Base UI.** The page becomes a small React app using Base UI's accessible, unstyled components (radio and toggle groups, checkboxes, fields, accordion, alert dialog, toast, tooltip), styled with the page's own design tokens in light and dark. The confirmation summary becomes a dialog, the receipt and refusals become toasts, and a progress line says how many decisions are made.
- **Less work for the user.** "Approve" sits next to what it approves, a beat's attempts are compared side by side at a useful size, unsent choices are counted where the user can see them, and a choice can be undone before confirming.

Not part of this change:
- plain words per mode, model and cost shown by mode, picking a look, and continuity between beats: creative-modes builds them on this board;
- the page on a phone over the network;
- new decisions or new ways to sign them: the page records exactly what signed-review records;
- a component library beyond Base UI, a CSS framework, or fonts fetched from the internet.

## Capabilities

### Modified Capabilities

- `review-decisions` (added by signed-review): the inbox becomes one card per post, with a board of its beats and a note per beat; what each decision sits beside.

## Impact

- The review page (`apps/cli/src/review-page/`): rewritten as React with `@base-ui/react`, bundled at build time into one script and one stylesheet that the binary carries, and one route serving a beat's current picture.
- New dependencies, added in their own commit first, as development dependencies of a new package (`apps/review-page`), since the bundle is built ahead: `react`, `react-dom` and `@base-ui/react` (MIT, npm provenance), with `@floating-ui/*`, `@base-ui/utils`, `use-sync-external-store`, `reselect` and `@babel/runtime` beneath them; `axe-core` for the accessibility checks; the flake's `pnpmDeps` hash.
- The page's Content Security Policy stays as strict as it is: nothing inline. The page renders only in the browser, where Base UI sets its inline styles through the DOM, which CSP doesn't restrict, and its `<style>` elements are turned off.
- `PostView` (`packages/usecases/src/review-page/view.ts`) gains each beat's words, frames, prompt and picture; the inbox's entries move into it, and `GET /api/inbox` goes.
- The verify skill's page flow and its screenshots.
- creative-modes: its beat board (task 5.1) becomes this board, extended; its `Builds on` line adds this change.
