# Design

## Context

See proposal.md, Why. What it leans on: signed-review's page keeps the user's choices in a model outside the page's elements (`inbox-model.ts`), builds and signs one batch for every choice on the page, and shows the terminal commands when it can't sign. None of that changes here; this change moves what the page shows and where the user makes each choice.

## Goals / Non-Goals

**Goals:**
- The user looks and decides in the same place: a post's draft, its beats and its decisions in one card.
- A note on a beat is typed beside that beat.
- A professional, calm look that makes deciding quick, as accessible as signed-review's page (WCAG 2.2 AA) or more.
- The binary keeps carrying the page: no fetch from the internet when it's served.

**Non-Goals:**
- Plain words by mode, and what creative-modes adds to the board.
- Client-side routing, server rendering, or a component library beyond Base UI.

## Decisions

### React with Base UI, bundled into the binary

The page becomes a React app using `@base-ui/react` (MIT, npm provenance, v1.9.0 on 2026-12-12), imported per component (`@base-ui/react/radio-group`, `/alert-dialog`, `/toast`, …) so only what's used is bundled. It lives in a package of its own, `apps/review-page`, whose React and Base UI are development dependencies: nothing loads them at run time. Base UI ships no CSS: the page styles each part through `className` and its data attributes (`[data-checked]`, `[data-pressed]`) with its own design tokens, in light and dark. `apps/review-page/build.ts` bundles the app with rolldown and the styles with lightningcss, both pinned and already installed through vitest, into one script and one stylesheet, written to a generated module (`apps/cli/src/review-page/page.generated.ts`) that's committed, like `skills.generated.ts`, so the CLI runs from source without a build, and the binary and the Nix package carry it as any module. Its test builds the module again and compares it byte for byte, on every OS in CI; `binaries.yml` checks it before each compile, and the binary's smoke test and the Nix package's install check fetch the page. The build refuses a package whose licence isn't permissive and puts every bundled package's notice at the top of the script. signed-review's pure model (`inbox-model.ts`) becomes a TypeScript module the app imports, and a fixture captured from it proves the batch it signs is unchanged.

What Base UI brings, and what it replaces in signed-review's page:
- **Radio Group and Toggle Group** for approve, fix or reject, and pick or reject per attempt, with arrow-key movement as the WAI-ARIA practices describe;
- labelled text boxes for notes and edits (plain elements: Base UI's `Field.Control` renders only an `<input>`);
- **Alert Dialog** for the summary above the passkey prompt: focus moves in and returns on close;
- **Toast** for the receipt and for refusals ("nothing was recorded: the draft was rendered again"), updated in place by id;
- **Accordion** for folded posts (with `hiddenUntilFound`, so the browser's find opens one), **Progress** for how many waiting decisions are made. No Tooltip: Base UI's guidelines say tooltips don't reach touch or screen reader users, so terms like "hook" are explained in visible text.

The page's CSP stays as it is, `script-src 'self'; style-src 'self'`, with nothing inline. The page renders only in the browser, where React and Base UI set inline styles through the DOM (the CSSOM), which CSP doesn't restrict; `style-src-attr` governs style attributes parsed from HTML, which a server-rendered page would have (Base UI's CSP Provider docs say the same). Base UI's two `<style>` elements (Scroll Area, Select) are turned off with `CSPProvider disableStyleElements`. A spike under today's exact header placed a tooltip, opened a dialog and a toast with no violation.

_Alternatives:_ keep plain JavaScript (signed-review's page; it grows by hand-written widgets for every control, each needing its own accessibility work); Radix UI or React Aria (both fine; Base UI was the user's choice, and its unstyled parts and data attributes suit a page with its own look).

### The look

Design tokens for type (a system font stack and a 4-step scale), spacing (a 4 px grid), radius, and colours in light and dark that pass WCAG AA contrast. Cards on a quiet background; the draft in a 9:16 frame beside the board on wide screens and above it on phones; one primary button per card and one sticky bar with the count of choices and **Review and confirm**. Motion only where it explains (a toast arriving, a card folding), and none with `prefers-reduced-motion`.

### A post is one card, its state from one read

`GET /api/posts` returns, per post, what the inbox and the post's section return today in two answers: its entries waiting, its draft and beats, its notes and checks. The page builds one card per post from it. A card's parts update on the change stream as today (draft, sheets, slides), so a render while the user reads keeps their place and their choices.

_Alternative:_ keep the inbox and link each entry to its post's section. It's what signed-review does, and the walk showed the user scrolling between the two.

### The board is the draft's beats

The board lists the draft's beats in order (`DraftBeat`: index, words, first and last frame), each with its prompt and current picture from a new route, `files/:slug/beats/:n?h=<hash>`, looked up in `post.json` as every served file is and cacheable for good, since the hash names the picture. Before a draft exists, the beats come from the post's beats with their prompts. Clicking a beat seeks the draft to its first frame. A beat's note box saves a waiting note at once through the route signed-review's page already used, at the paused moment when the draft is paused inside the beat, else at the beat's first frame, so the server records it on that beat; the draft's review takes it in. A note survives a reload this way, and the server receives nothing new. While the script waits, the tile holds the beat's image prompt instead, which the batch's `edit-prompt` carries.

### Order and folding

Cards come in the order of what the user must do: a script to approve, attempts to judge, a draft to review, slides to review; then posts with nothing waiting, folded to their title and status. A folded card opens on a click and stays open while the page refreshes.

### Accessibility

Each card is a region named by the post's title. The board is a list; each beat is a list item with its picture's alt text from its words, a "Play from here" button and a labelled note box. Base UI's components bring keyboard support and ARIA from the WAI-ARIA practices; the page styles their focus with `:focus-visible`, and is walked with the keyboard and checked with axe and VoiceOver before it ships.

## Risks / Trade-offs

- [A long card on a phone] → The board scrolls sideways on narrow screens, with the draft above it; the decisions stay at the card's end.
- [More pictures load at once] → Beat pictures load lazily and decode off the main thread, with their size set, and the browser keeps them under their hash. They're the full images: no thumbnail of a beat exists, and a thumbnail cache is a follow-up if a long post feels slow.
- [creative-modes was planned against the old page] → Its board becomes this one; its tasks are reworded when it's planned.
- [More dependencies to trust] → Each is MIT with npm provenance where published, pinned exactly, under the one-day release age; the bundle is built and checked in CI. React and Base UI update every month or two: a bump is its own commit.
- [A bigger page] → Measured in the build; a budget of 150 KB gzipped fails the build when crossed (the page is about 116 KB).

## Migration Plan

Nothing is stored differently: the batch, the receipt and `review wait` are unchanged. Reverting this change restores signed-review's page.

## Open Questions

None left. The tab's title counts the decisions waiting ("(2) Review"); the budget is 150 KB gzipped; rolldown writes the module, since Bun isn't in the flake and two Bun versions would write different bytes.
