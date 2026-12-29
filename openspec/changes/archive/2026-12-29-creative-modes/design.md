# Design

## Context

See proposal.md for why. What the design leans on:

- **Approval is recorded per beat in `post.script`:** `approvedPrompts`, `approvedCharacters`, `approvedWorlds`, and the pictures' hashes. Each list is absent when no beat used it, so scripts approved before that list existed still hold (`packages/domain/src/post.ts`). Nothing is reset when a beat changes: `changesSinceApproval` compares on every read.
- **An image still fits its beat** when its prompt, seed, reference pictures and world match (`fitsBeat` in `packages/usecases/src/image-look.ts`). The model that made it doesn't count, so nothing paid for is made again for a new model. Seven places judge fit: `imageWhy` and `flaggedFor` in `freshness.ts`, `imageFits` and `savedRequestFits` in `image-requests.ts`, `keepsPicked` in `image.ts`, `planTries` in `image-try.ts` and `checkPickable` in `attempt.ts`. The references a beat sends come from `approvedReferences`: its characters', then its world's.
- **A beat's seed** is `beat.seed`, else one derived from the post's slug and the beat's index (`seedOf` in `packages/usecases/src/freshness.ts`).
- **`image generate`** plans every beat's references and request hash up front (`planOf`), then runs three beats at a time, each beat's own requests one after another, reserving per request (`runPlan`). A saved request that no longer fits is still fetched and kept as an attempt, so nothing paid for is lost.
- **`image generate --try --world`** draws a beat in several worlds beside its current image, but only on an approved script, with approved pictures.
- **signed-review and review-page-layout** add the review page: one card per post with a board of its beats, signed decisions, `review serve`. This change adds to that page. It is archived only after both of them.

## Goals / Non-Goals

**Goals:**
- A mode only ever reads as a default or a choice of words. No gate, cap or confirmation looks at it.
- Continuity, forks and offers reuse the existing freshness, attempt and ledger rules instead of adding parallel ones.
- Posts and approvals made before this change read and behave exactly as before.

**Non-Goals:**
- Translating the words on the page into other languages. Plain words are English, like the rest of the CLI.
- Any new provider or model capability. Continuity uses the reference pictures models already declare.

## Decisions

### A mode only picks words, defaults and the next step

`Mode` is a literal in the domain (`storyteller | creator | explorer`). `config.json` and `post.json` each take an optional `mode`, and a missing value reads as `creator` (`modeOf`). `config.json`'s mode is read only by `post create`. A post's mode is read for three kinds of thing only:
1. words: `post show` and the review page choose plain words, and the page hides model, seed and cost;
2. defaults: `beat plan` turns continuity on;
3. the next step: `nextStepsOf` in `packages/usecases/src/operations/post.ts` picks what `post show` suggests.

No approval check, ledger reservation, cap or `--yes` confirmation takes the mode as an input. A test runs the gated commands (unapproved `image generate`, a run over a cap, a spend without `--yes`, `world pick` from an agent's shell) once per mode and expects identical results. That tests the promise itself; counting the mode's readers wouldn't.

_Alternative:_ a strategy object per mode. Rejected: it invites behaviour to grow per mode, which is exactly what the specs forbid.

### Plain words live in one domain table

A new `packages/domain/src/plain-words.ts` maps each `Moment` and `MotionType` (and "continues from the beat before") to its plain words. It imports `direction.ts` for types only, so it brings no Effect into whatever imports it. `direction.ts` stays the home of numbers.

The table is read on the server: `post show`'s text, the next step's notes, the review page's view and a `words` field in `post show --json` and `beat plan --json`. The page receives the words already chosen, as it receives every other string, so its bundle doesn't grow. The agent reads `words` instead of a copy in a skill, so a word changes in one place.

`draft check` isn't one of the readers: its text names no moments.

### Continuity is one more reference picture

`Beat` gains `continues?: boolean`, and the approved script gains `approvedContinues`, absent when no beat continues. `Reference` gains a third kind, `{beat, hash}`. `continuityOf(post, beat, world)` in the domain gives the previous beat's current image as a reference, or why it steps aside. `referencesFor(post, beat, world)` is the approved references plus that one. The seven places that judge fit call it instead of `approvedReferences`, so a new image on the earlier beat makes the later one out of date with no rule of its own. That is the "image made from other references is out of date" rule the specs already have.

The previous image steps aside, and the beat's references are what they would be without continuity, when:
- it can't be known from the post that it is what's on screen or approved: the earlier beat has no image, shows a clip the user imported, its image was imported, or its image no longer fits its own beat. The first three give a warning; an imported picture reaches a provider only as an approved world or character picture;
- the two beats are in different worlds, so one look doesn't leak into another (reported, not a warning);
- the model can't take it: it takes no references, the approved pictures fill its limit, or the picture would pass the size limit. These are known only when sending, so the reason is recorded on the saved request, the attempt and the image (`continuity: "model" | "limit" | "bytes"`). Fit leaves the beat reference out for an image recorded that way, so an image stays current whatever model the next run uses, as fit already ignores the model.

The earlier image's bytes are read through the post, with their hash checked. A changed earlier image never asks for approval: it puts the later beat out of date.

_Alternative:_ approve the previous image's hash. Rejected: it doesn't exist when the user approves, and every pick would need a new approval.

### Chains run in order; everything else keeps its batching

`image generate` first expands the chosen beats:
- with every beat that continues from a beat it makes or resumes, transitively, leaving out beats that show a clip and weren't named;
- with the earlier beat a chosen continuing beat continues from, when that one is out of date ("needed by beat 4").

The expanded set is what the dry run counts, prices (with the continuity picture) and names. Independent beats are sent as today, three at a time. Each chain is one sequential unit in one of those three places: send, fetch, record, then re-plan the next beat (its references and request hash now include the new image) and send it. Reserving stays per request, so a failure reserves nothing for what follows, and the rest of the chain is reported as skipped.

A re-plan may find a beat to pay for that the dry run didn't count. It then stops with `needs-confirmation` before reserving, so a run without `--yes` (a $0 dry run runs at once) never pays. A request already saved for a chained beat is fetched like any other. If the earlier image changed since, it no longer fits, so it is kept as an attempt and the beat is made again.

### A fork pins seeds and copies files

`post fork` is a new operation (`packages/usecases/src/operations/post-fork.ts`) that:
- creates the new post through `createPost` (a taken slug fails with `conflict`), holding the source's images lock, and refuses a source with a request still waiting at a provider;
- builds the fork's script from an allow-list (`file`, `hash`, `hook`, `spoken`), so no approval, decider, picked look, review, page edit or carousel can come along, and strips each beat's saved requests and flags;
- copies the audio, transcript, caption fixes and breaks, each beat's current image, and each beat's clip into the new post's folder (attempt files never move, so these are copies);
- records each copied image and AI clip as a new attempt with `from: <source slug>`, `usd: 0` and no ledger id. `attempt report` and `post report` skip lines with `from`, so each paid attempt counts once, on the post that paid;
- leaves the voice-over's and music's earlier attempts behind: the fork's audio is the source's kept one, and the bed's link to a voice-over attempt goes with them;
- sets every beat's `seed` to the source's `seedOf(source, beat)`, because seeds derive from the slug and a fork's own seeds would make every copied image out of date;
- writes no ledger entry. The fork has its own per-post cap, like any new post, and spends only after the user approves its script.

`--world` sets the post's world and clears each beat's `world`.

### An offer is a try on beat 0 that needs no approval

`world offer` draws beat 0 once in each named world, with beat 0's own seed, through the same send, fetch and record path as tries, holding the images lock. It differs in three ways:
- it doesn't need an approved script;
- before approval no picture is approved, so it sends each world's current pictures, sorted by hash as approval records them, as `world sample` does. It never sends a character's: a person's photo reaches a provider only after the user approves it for the post;
- its saved requests and attempts carry `offered: true`, so a fetch by any command keeps them offers, and an interrupted offer is resumed with `world offer`.

It reserves as the post's own spend under every cap. It fetches or refuses a request already waiting on beat 0, so it never overwrites one that was paid for. Offers are never listed or picked as beat 0's attempts: `attempt pick` refuses them and points to `world pick`.

`world pick` is a decision like `attempt pick`: CLI-only, with the same terminal and agent-marker check, and a signed `look-pick` on the page. It shares a small helper with `attempt pick` that makes an attempt current, and never calls that command, since the page's decider names one command. It:
- sets the post's world and clears beat 0's own world;
- makes the offer beat 0's current image, picked, with the offer's seed;
- records a `kept` verdict and `lookPicked` (the world, the attempt and who decided, as other decisions record it);
- names any beat that keeps a world of its own.

The storyteller next step reads `lookPicked`, not whether the post has a world, since the brand's `defaultWorld` gives most posts one at creation. A fork, or a post whose opening already has an image, isn't offered looks.

Once the user approves the script, the approved world pictures are the world's pictures the offer sent, so the picked image is kept by the usual rule for picked images (same prompt and pictures). When beat 0 names a character, the approved references add the character's pictures, so the offer no longer fits and beat 0 is made again. The spec says so rather than hiding the cost.

A signed batch that picks a look and also approves the script, or picks another attempt of beat 0, is refused as contradictory: the approval would record pictures its summary never showed.

### The board extends the review page, not a new page

The board is review-page-layout's board of beat tiles. Each tile gains rows: moment and motion, world, reference pictures (and the beat it continues from), and every image attempt with the current one marked. The server adds these to `BoardBeat`, with the words from the plain-words table by the post's mode. Model, seed and cost are sent and shown only outside storyteller. Attempt pictures are served by the routes that already serve candidates.

Offers become one `look` entry per post in the post's entries, never beat 0's attempts. The notification count and `review serve`'s waiting count include it.

### The page reloads only what changed

The server already reports which posts changed, and how. A new `GET api/posts/:slug` serves one post's view. The page keeps its posts by slug, reads a post again only when it changed, drops a post that is gone, and reads every post when it connects or reconnects, since nothing is reported while it is away. Each post has its own read counter, so an older answer can't replace a newer one, and its own read time, so only its pictures are fetched again. Choices not yet signed are kept in `sessionStorage`, so a reload of the browser page keeps them; those whose decision is gone are dropped as today.

This is plain React: the page holds little state, and Effect Atom would add about 41 KB gzipped for it (research in `docs/research/`).

### The page has no size budget

review-page-layout's build failed past 150 KB gzipped, a number with no reason behind it: the page is served from the user's own machine, where a bigger script costs milliseconds. The build now prints the size instead, and a new package still has to pass its licence check, which is where adding something large gets looked at.

### The storyteller skill is a new skill

`.agents/skills/storyteller/SKILL.md` holds how to work with someone who has no film words:
- offer looks, don't ask for styles;
- turn reactions into settings, with a table ("too fast" means longer beats or calmer moments; "darker" means a world or a prompt change);
- speak the `words` that `post show --json` gives, never the CLI's words;
- say what a chain costs before `--yes`.

It is published over MCP like `make-shorts` and `story-direction`. The skill tells the agent what to do; the specs never depend on it.

## Risks / Trade-offs

- [A chain makes a reroll cost N images where it used to cost one.] → The dry run names every following beat, and the storyteller skill tells the agent to say so before `--yes`.
- [Chains are slower: no parallel sends within a chain.] → Only continuing beats are serialized; independent beats and other chains still run three at a time. Creator and explorer have continuity off by default.
- [Drift along a long chain: small changes add up over 12 beats.] → Characters' and the world's pictures stay in every request, ahead of the previous image, so they keep anchoring the look. The board makes drift visible.
- [An offer spends before approval.] → It is capped as the post's spend, dry-run first, limited to 2–3 images on one beat, and it is what the user asked for. `world sample` already spends this way.
- [A fork duplicates image files on disk.] → Only current images are copied, and archiving the fork removes its unkept attempts as usual.
- [A fork starts a fresh per-post cap.] → It spends only after the user approves its script, and the daily and monthly caps still count everything.
- [The fourth-caller test is brittle.] → It is meant to be: adding a reader of the mode should be a deliberate edit to that test.

## Migration Plan

All new fields are optional, and a missing value reads as today's behaviour. Run `pnpm schemas` for the `config.json` and `post.json` schemas. No data migration; rollback is a revert.
