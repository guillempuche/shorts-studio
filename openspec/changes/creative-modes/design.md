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

### A mode is a field read in three places only

`Mode` is a literal in the domain (`storyteller | creator | explorer`). `config.json` and `post.json` each take an optional `mode`, and a missing value reads as `creator`. Only three places read it:
1. the words table, for human-readable text;
2. `beat plan`, for whether continuity is on by default;
3. `next-step.ts`, for which step `post show` suggests.

A test lists the callers of the mode accessor and fails if a fourth one appears. That keeps "a mode never changes the rules" enforced by code, not by review alone.

*Alternative:* a strategy object per mode. Rejected: it invites behaviour to grow per mode, which is exactly what the specs forbid.

### Plain words live in one domain table

A new `packages/domain/src/plain-words.ts` maps each `Moment` and `MotionType` (and "continues from the beat before") to its plain words. `direction.ts` stays the home of numbers. The CLI's text output, `next` and the review page all read this one table, so a word changes in one place.

### Continuity is one more reference picture

`Beat` gains `continues?: boolean`, and the approved script gains `approvedContinues`, absent when no beat continues. A continuing beat's references become: characters', then world's, then the previous beat's current image, hashed like any other reference. Because references already join the image's fit, a new image on the earlier beat makes the later one out of date with no new freshness code. That is the "image made from other references is out of date" rule the specs already have.

The previous image is left out (with a warning) when the model takes no references, when the approved pictures fill `maxPictures`, or when the earlier beat shows an imported clip. In those cases the beat's references are what they would be without continuity, so its image stays current.

*Alternative:* approve the previous image's hash. Rejected: it doesn't exist when the user approves, and every pick would need a new approval.

### Chains run in order; everything else keeps its batching

`image generate` first expands the chosen beats with every beat that continues from them, transitively. That expanded set is what the dry run counts and names. Independent beats are sent as today, grouped by model. Each chain is a sequence: send, fetch, record, then the next beat, reserving for one beat at a time so a failure reserves nothing for what follows. A request already saved for a chained beat resumes only if the image it was sent with is still the earlier beat's current one; otherwise it is dropped like any request that no longer fits.

### A fork pins seeds and copies files

`post fork` is a new operation (`packages/usecases/src/operations/post-fork.ts`) that:
- writes the new post through the same safe `post.json` writer;
- copies the audio, transcript and each beat's current image file into the new post's folder (attempt files never move, so these are copies);
- records each copied image as an attempt with `from: <source slug>` and cost 0;
- sets every beat's `seed` to the source's `seedOf(source, beat)`, because seeds derive from the slug and a fork's own seeds would make every copied image out of date;
- writes no ledger entry.

`--world` sets the post's world and clears each beat's `world`.

### An offer is a try on beat 0 that needs no approval

`world offer` reuses the try path (`image-try.ts`) on beat 0 with one difference: it doesn't need an approved script. It sends the world's pictures and the beat's characters' current pictures, as `world sample` does, and records attempts tagged with their world, spending as the post's own under every cap.

`world pick` is a decision operation like `attempt pick`: CLI-only, with the same terminal and agent-marker check, and a signed endpoint on the page. It sets the post's world. Once the user approves the script with the same pictures, beat 0's picked offer fits by the usual rule, so it is reused.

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
