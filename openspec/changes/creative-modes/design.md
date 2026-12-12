# Design

## Context

See proposal.md for why. What the design leans on:

- **Approval is recorded per beat in `post.script`:** `approvedPrompts`, `approvedCharacters`, `approvedWorlds`, and the pictures' hashes. Each list is absent when no beat used it, so scripts approved before that list existed still hold (`packages/domain/src/post.ts`).
- **An image still fits its beat** when its prompt, seed, reference pictures and world match (`imageFits` and `savedRequestFits` in `packages/usecases/src/operations/image-requests.ts`, using `fitsBeat`). The references a beat sends come from `approvedReferences`: its characters', then its world's.
- **A beat's seed** is `beat.seed`, else one derived from the post's slug and the beat's index (`seedOf` in `packages/usecases/src/freshness.ts`).
- **`image generate --try --world`** already draws a beat in several worlds beside its current image, but only on an approved script.
- **signed-review** adds the inbox, signed decisions and `review serve`. This change adds to that page and doesn't start before it is archived.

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

`Mode` is a literal in the domain (`storyteller | creator | explorer`). `config.json` and `post.json` each take an optional `mode`, and a missing value reads as `creator`. It is read for three kinds of thing only:
1. words: `post show`, `draft check` and the review page choose plain words, and the page hides model, seed and cost;
2. defaults: `beat plan` turns continuity on;
3. the next step: `next-step.ts` picks what `post show` suggests.

No approval check, ledger reservation, cap or `--yes` confirmation takes the mode as an input. A test runs the gated commands (unapproved `image generate`, a run over a cap, a spend without `--yes`, `world pick` from an agent's shell) once per mode and expects identical results. That tests the promise itself; counting the mode's readers wouldn't.

_Alternative:_ a strategy object per mode. Rejected: it invites behaviour to grow per mode, which is exactly what the specs forbid.

### Plain words live in one domain table

A new `packages/domain/src/plain-words.ts` maps each `Moment` and `MotionType` (and "continues from the beat before") to its plain words. `direction.ts` stays the home of numbers. The CLI's text output, `next` and the review page all read this one table, so a word changes in one place.

### Continuity is one more reference picture

`Beat` gains `continues?: boolean`, and the approved script gains `approvedContinues`, absent when no beat continues. A continuing beat's references become: characters', then world's, then the previous beat's current image, hashed like any other reference. Because references already join the image's fit, a new image on the earlier beat makes the later one out of date with no new freshness code. That is the "image made from other references is out of date" rule the specs already have.

The previous image is left out (with a warning) when the model takes no references, when the approved pictures fill `maxPictures`, or when the earlier beat shows a clip the user imported (its hidden image isn't what's on screen). It is also left out, without a warning, when the two beats are in different worlds, so one look doesn't leak into another. In all these cases the beat's references are what they would be without continuity, so its image stays current.

_Alternative:_ approve the previous image's hash. Rejected: it doesn't exist when the user approves, and every pick would need a new approval.

### Chains run in order; everything else keeps its batching

`image generate` first expands the chosen beats with every beat that continues from them, transitively. That expanded set is what the dry run counts and names. Independent beats are sent as today, grouped by model. Each chain is a sequence: send, fetch, record, then the next beat, reserving for one beat at a time so a failure reserves nothing for what follows. A request already saved for a chained beat resumes only if the image it was sent with is still the earlier beat's current one; otherwise it is dropped like any request that no longer fits.

### A fork pins seeds and copies files

`post fork` is a new operation (`packages/usecases/src/operations/post-fork.ts`) that:
- writes the new post through the same safe `post.json` writer;
- copies the audio, transcript, caption fixes and breaks, each beat's current image, and each beat's clip into the new post's folder (attempt files never move, so these are copies);
- records each copied image and AI clip as an attempt with `from: <source slug>` and cost 0, which `attempt report` and `post report` skip so each paid attempt counts once, on the post that paid;
- leaves the voice-over's and music's earlier attempts behind: the fork's audio is the source's kept one;
- sets every beat's `seed` to the source's `seedOf(source, beat)`, because seeds derive from the slug and a fork's own seeds would make every copied image out of date;
- writes no ledger entry.

`--world` sets the post's world and clears each beat's `world`.

### An offer is a try on beat 0 that needs no approval

`world offer` reuses the try path (`image-try.ts`) on beat 0, with beat 0's own seed, and two differences:
- it doesn't need an approved script;
- the try path sends only approved pictures, and before approval there are none. So an offer sends each world's own pictures, as `world sample` does, and never a character's: a person's photo reaches a provider only after the user approves it for the post.

It records attempts tagged with their world, spending as the post's own under every cap.

`world pick` is a decision operation like `attempt pick`: CLI-only, with the same terminal and agent-marker check, and a signed endpoint on the page. It sets the post's world and records `lookPicked` in `post.json`; the storyteller next step reads that, not whether the post has a world, since the brand's `defaultWorld` gives most posts one at creation.

Once the user approves the script, the approved world pictures are the world's pictures the offer sent, so beat 0's picked offer fits by the usual rule and is reused. When beat 0 names a character, the approved references add the character's pictures, so the offer no longer fits and beat 0 is made again. The spec says so rather than hiding the cost.

### The board extends the review page, not a new page

The board is a view inside signed-review's page, reading `post.json`, the attempt history and the draft's beat times it already serves. Words come from the plain-words table by the post's mode. Model, seed and cost are shown only outside storyteller.

### The storyteller skill is a new skill

`.agents/skills/storyteller/SKILL.md` holds how to work with someone who has no film words:
- offer looks, don't ask for styles;
- turn reactions into settings, with a table ("too fast" means longer beats or calmer moments; "darker" means a world or a prompt change);
- never use the CLI's words to the user.

It is published over MCP like `make-shorts` and `story-direction`. The skill tells the agent what to do; the specs never depend on it.

## Risks / Trade-offs

- [A chain makes a reroll cost N images where it used to cost one.] → The dry run names every following beat, and the storyteller skill tells the agent to say so before `--yes`.
- [Chains are slower: no parallel sends.] → Only continuing beats are serialized. Creator and explorer have continuity off by default.
- [Drift along a long chain: small changes add up over 12 beats.] → Characters' and the world's pictures stay in every request, ahead of the previous image, so they keep anchoring the look. The board makes drift visible.
- [An offer spends before approval.] → It is capped, dry-run first, limited to 2–3 images on one beat, and it is what the user asked for. `world sample` already spends this way.
- [A fork duplicates image files on disk.] → Only current images are copied, and archiving the fork removes its unkept attempts as usual.
- [The fourth-caller test is brittle.] → It is meant to be: adding a reader of the mode should be a deliberate edit to that test.

## Migration Plan

All new fields are optional, and a missing value reads as today's behaviour. Run `pnpm schemas` for the `config.json` and `post.json` schemas. No data migration; rollback is a revert.
