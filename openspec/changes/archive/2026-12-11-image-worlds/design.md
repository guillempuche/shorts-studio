# Design

## Context

See proposal.md, Why. What the design leans on today:

- **Prompts.** They are built in one place: `fullPrompt` in `packages/usecases/src/freshness.ts` adds `brand.imagePrompt.suffix` after the beat's prompt, and `styleOf` repeats it for the record. Attempts record the style they were sent with.
- **When an image is current.** `post show` (`imageWhy`) compares an image's recorded prompt, seed and references. `image generate`'s plan compares a hash of the full prompt and the model instead, which is the re-buy bug.
- **Characters' pictures.** They join the approval (`approvedPictures`), and a changed or removed picture stops the run. An added one is sent only after approving again.
- **Models are data** in the models list. Reference-taking models declare their request field there (`reference`), so a negative-prompt field is data too.
- **The ledger.** It names each paid call's post. `saved/<collection>` is already a label that isn't a post.

## Goals / Non-Goals

**Goals:**
- One rule for a beat's world: the beat's own, else the post's. The post's is fixed when it's created.
- One rule for "this image is current", shared by `post show` and `image generate`.
- World requests resumable and paid once, like every other paid call.

**Non-Goals:**
- Draft looks (`world-draft-looks`), the review page (`signed-review`), per-world caps.

## Decisions

### Worlds live in `worlds/`, not in brand.json

A shared folder lets any brand use a world, and a second brand doesn't copy it. The brand only names `defaultWorld`. _Alternative:_ `imagePrompt.worlds` inside each brand file. Simpler to read, but it duplicates worlds across profiles, and brand profiles were kept small on purpose (brand-profiles).

### A post's world is fixed at creation

`post create` records `--world`, else the brand's default, so a later change to the default never changes an existing post's look, model or price. A beat's own `world` overrides it.

### Prompt order: beat prompt, world style, brand suffix, then the avoid list

The brand suffix stays the brand's house rules and is always last among the positive phrases. On a model the models list marks with `negativePrompt: "<field>"`, the avoid list goes in that field; otherwise it's appended as "no a, no b". One helper builds both what is sent and what is recorded. _Alternative:_ the world replaces the brand suffix. Rejected: it would silently drop brand-wide rules when a world is set.

### One rule for "current", and the re-buy fix

An image is current while its prompt, seed and reference pictures hold. `image generate`'s skip, the resume of a saved request, and tries all use that rule, and a saved request is compared with the model, world, style and avoid list it recorded when sent. So editing a world, the brand style or the configured model never pays again by itself. `--reroll` and `--try` are the ways to re-make, and `post show` names the beats made with older text or another model.

### A beat's world is part of its image, its world's text is not

An image records the world it was made in. A beat moved to another world gets a new image on the next plain run, once the user approves the move; an edit of the world's own text never does. Picking a try made in another world (`attempt pick`) moves the beat into that world, so what the beat shows and what it's approved for stay the same.

### A beat's world is approved, its world's text is not

The world a beat uses changes its style, model and price, so it joins the approval like the beat's characters (`approvedWorlds`). Editing a world's text keeps the approval, as a brand style change does. A world's reference pictures are an input: their hashes join the approval (`approvedWorldPictures`). Unlike characters, a picture added after approval stops the run, because a world's pictures go to every beat in it.

### Pictures and references reuse the characters' code

Pictures are hash-named JPEGs in `worlds/<name>/`, hashed from their bytes, at most 4. The characters' helpers take a folder instead of a character name. A reference is `{character, hash}` or `{world, hash}`, so older lines still decode.

### Samples are paid calls like any other

`world sample` spends under `worlds/<name>` with every cap, including the per-post cap for that name. It writes `samples/pending.json` in the same step as the submit, fetches pending requests first, skips a scene already sampled with the same inputs unless `--reroll`, and holds a per-world lock from planning to submit.

### `world from` adds a picture only where it can be used

A world made from a kept image keeps the attempt's style and model. Its image becomes a reference picture only when that model takes references; otherwise the output names the models that do, and `--model` picks one.

### Examples ship inside the CLI

The examples are JSON files in `packages/usecases/src/world-examples/`, imported so the release binary embeds them. They name no model, so choosing one never changes a price.

## Risks / Trade-offs

- [A user expects a new configured model to re-make images on a plain run] → `post show` names those beats and offers the reroll dry run, and the CHANGELOG says so.
- [A world picture reaches a beat without approval] → Every picture in the world's folder is compared with the approved hashes before reserving.
- [An MCP client retries a long `world_sample`] → The pending file, the skip and the lock make the retry fetch, not buy.

## Migration Plan

Every new field is optional: posts and brands without worlds behave as before, and no file is rewritten. Rollback: unset the worlds, or revert.

## Open Questions

None.
