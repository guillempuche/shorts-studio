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

The page becomes a React app using `@base-ui/react` (MIT, npm provenance, v1.9.0 on 2026-12-12), imported per component (`@base-ui/react/radio-group`, `/alert-dialog`, `/toast`, …) so only what's used is bundled. Base UI ships no CSS: the page styles each part through `className` and its data attributes (`[data-checked]`, `[data-open]`) with its own design tokens, in light and dark. A build script bundles the app with Bun into one script and one stylesheet, written to a generated module (`page.generated.ts`) that's committed, like `skills.generated.ts`, so the CLI runs from source without a build and a test fails when the module is out of date. signed-review's pure model (`inbox-model.ts`) becomes a TypeScript module the app imports.

What Base UI brings, and what it replaces in signed-review's page:
- **Radio Group and Toggle Group** for approve, fix or reject, and pick or reject per attempt, with arrow-key movement as the WAI-ARIA practices describe;
- **Field, Fieldset and Form** for labelled notes and edits;
- **Alert Dialog** for the summary above the passkey prompt: focus moves in and returns on close;
- **Toast** for the receipt and for refusals ("nothing was recorded: the draft was rendered again"), updated in place by id;
- **Accordion** for folded posts, **Tooltip** for terms like "hook", **Progress** for how many waiting decisions are made.

The page's CSP keeps `script-src 'self'` and gains `style-src-attr 'unsafe-inline'`: Base UI places popups with inline style attributes, and its two `<style>` elements (Scroll Area, Select) are turned off with `CSPProvider disableStyleElements`. Inline styles can't run code, and the page shows no HTML from anywhere, so the token and the decisions keep the protection they have today.

_Alternatives:_ keep plain JavaScript (signed-review's page; it grows by hand-written widgets for every control, each needing its own accessibility work); Radix UI or React Aria (both fine; Base UI was the user's choice, and its unstyled parts and data attributes suit a page with its own look).

### The look

Design tokens for type (a system font stack and a 4-step scale), spacing (a 4 px grid), radius, and colours in light and dark that pass WCAG AA contrast. Cards on a quiet background; the draft in a 9:16 frame beside the board on wide screens and above it on phones; one primary button per card and one sticky bar with the count of choices and **Review and confirm**. Motion only where it explains (a toast arriving, a card folding), and none with `prefers-reduced-motion`.

### A post is one card, its state from one read

`GET /api/posts` returns, per post, what the inbox and the post's section return today in two answers: its entries waiting, its draft and beats, its notes and checks. The page builds one card per post from it. A card's parts update on the change stream as today (draft, sheets, slides), so a render while the user reads keeps their place and their choices.

_Alternative:_ keep the inbox and link each entry to its post's section. It's what signed-review does, and the walk showed the user scrolling between the two.

### The board is the draft's beats

The board lists the draft's beats in order (`DraftBeat`: index, words, first and last frame), each with its current picture from a new route, `files/:slug/beats/:n`, looked up in `post.json` as every served file is. Before a draft exists, the beats come from the post's beats with their prompts. Clicking a beat seeks the draft to its first frame. A beat's note box feeds the batch's `beatNotes`, so the server receives exactly what it does today.

### Order and folding

Cards come in the order of what the user must do: a script to approve, attempts to judge, a draft to review, slides to review; then posts with nothing waiting, folded to their title and status. A folded card opens on a click and stays open while the page refreshes.

### Accessibility

Each card is a region named by the post's title. The board is a list; each beat is a list item with its picture's alt text from its words, a "Play from here" button and a labelled note box. Base UI's components bring keyboard support and ARIA from the WAI-ARIA practices; the page styles their focus with `:focus-visible`, and is walked with the keyboard and checked with axe and VoiceOver before it ships.

## Risks / Trade-offs

- [A long card on a phone] → The board scrolls sideways on narrow screens, with the draft above it; the decisions stay at the card's end.
- [More pictures load at once] → Beat pictures load lazily, at the size of a thumbnail the server already writes (`previews/`), not the full image.
- [creative-modes was planned against the old page] → Its board becomes this one; its tasks are reworded when it's planned.
- [More dependencies to trust] → Each is MIT with npm provenance where published, pinned exactly, under the one-day release age; the bundle is built and checked in CI. React and Base UI update every month or two: a bump is its own commit.
- [A bigger page] → Measured in the build; a budget (for example 150 KB compressed) fails the build when crossed.

## Migration Plan

Nothing is stored differently: the batch, the receipt and `review wait` are unchanged. Reverting this change restores signed-review's page.

## Open Questions

- Whether a folded card should count in the browser tab's title (for example "(2) Review").
- The bundle budget, and whether Bun's bundler or esbuild writes the generated module.
