# Tasks

Tests sit next to the module they test and follow the test-bdd skill. The page's pure functions are tested under Node, as signed-review's are.

## 0. Dependencies and the build

- [x] 0.1 Add `react`, `react-dom` and `@base-ui/react` pinned exactly in their own commit, with the flake's `pnpmDeps` hash; verify `pnpm install --frozen-lockfile` and `nix build`
- [x] 0.2 Add the build script that bundles the page into `page.generated.ts` (one script, one stylesheet, a size budget), and a test that fails when it's out of date; run it in CI and before `build-binary.ts`; verify the binary's smoke test loads the page
- [x] 0.3 Keep the page's CSP unchanged (nothing inline), and wrap the app in `CSPProvider disableStyleElements`; verify with a guard test pinning the header and a console free of CSP errors

## 1. One read per post

- [x] 1.1 Fold the inbox's entries into `PostView`, with each draft beat's words, frames and current picture, and drop `GET /api/inbox`; verify with view tests that a post with a script and a draft lists both
- [x] 1.2 Serve a beat's current picture as a thumbnail at `files/:slug/beats/:n`, looked up in `post.json` and kept inside the post's folder; verify with route tests, another post's beat refused

## 2. The look

- [x] 2.0 Add the design tokens (type, spacing, radius, light and dark colours passing AA) and style Base UI's parts through their data attributes; verify contrast with axe and screenshots in both themes

## 3. The card and the board

- [x] 3.1 Build one card per post, ordered by what waits, folding posts with nothing waiting; verify the order and folding in the page's model tests and a screenshot walk
- [x] 3.2 Build the board: each beat's picture, words, "Play from here" and note box, saving a waiting note on that beat at once; verify in the model tests that the note is placed on its beat, and in the verify walk that the review takes it in
- [x] 3.3 Use Alert Dialog for the summary, Toast for the receipt and refusals, Radio and Toggle Groups for decisions, Accordion for folded posts and Progress for decisions made; verify each with the keyboard in the verify walk
- [x] 3.4 Keep choices, focus and an open card through a refresh on the change stream; verify by rendering while a note is typed, in the verify walk
- [x] 3.5 Lay the card out for a phone: the draft above, the board scrolling sideways, the decisions at the end; verify at 375 px with no sideways scroll of the page

## 4. Accessibility and checks

- [x] 4.1 Walk the page with the keyboard and VoiceOver, and run axe against it in the sandbox; fix what they find; verify with the walk's notes in the PR (keyboard and axe walked; VoiceOver is the user's, with its steps in the PR)
- [x] 4.2 Update the verify skill's page flow, `docs/getting-started.md`'s review section and the make-shorts skill; run `pnpm skills:sync` and `pnpm check-links`
- [x] 4.3 Reword creative-modes' board task to extend this board, and add this change to its `Builds on` line
- [x] 4.4 Run every gate: `pnpm check`, `pnpm check-types`, `pnpm test`, `pnpm check-links`, `openspec validate --all --strict`
