# Tasks

## 1. Evidence

- [x] 1.1 Write `docs/research/image-prompting.md`: what each official guide (Google, Black Forest Labs, OpenAI, Midjourney) says on sentence prompts, negatives, reference roles, character traits, length and text, each with its URL and the day it was read; link it from `docs/research/README.md`

## 2. Models

- [x] 2.1 Add `avoid: "exclude"` and `promptWords` to the model schema in `packages/domain/src/models.ts`, image models only, with tests for the job check
- [x] 2.2 Add `nano-banana-3` to `FAL_MODELS` as in design §6, set `avoid: "exclude"` on `gpt-image-2.6` and `promptWords: 80` on the FLUX models
- [x] 2.3 Make `nano-banana-3` FAL's `defaultModel`; update the fake FAL service and the provider contract test
- [x] 2.4 Update `docs/providers.md` (models table, reference models, default) and run `pnpm schemas`

## 3. Prompt text

- [x] 3.1 Freeze today's builder as `legacyImageText`, used only by `imageInputHash`; test that a legacy image with a world and brand style still fits
- [x] 3.2 Rewrite `imageTextOf` to the sentence form of design §1, taking the references with their roles and each character's traits; BDD tests for each spec scenario, including "nothing to add" sending the prompt unchanged
- [x] 3.3 Replace `avoidPhrase` folding with the three routes (`negative`, `exclude`, `omitted`) in `avoidRouteOf`; the dry run and the attempt record show the route
- [x] 3.4 Pass references and traits through `image-requests.ts` and `world-sample.ts`; test the full request sent to the fake FAL for a beat with a character and a world picture

## 4. Character traits

- [x] 4.1 Add the `character.json` schema (strict, `traits` only) and read and write it in `packages/usecases/src/characters.ts`; test that picture listing ignores it
- [x] 4.2 `character add --traits` (with or without pictures) and `character list` showing traits, on the CLI and MCP; parity test passes

## 5. Prompt checks

- [x] 5.1 Add `packages/domain/src/prompt-checks.ts` (`promptWarnings`) with tests for quality tags, "no …"/"without …" and length
- [x] 5.2 Return its warnings from `beat set`, `world add` and `world check`; `world check` and the dry run also warn when a world's avoid list is left out for its model

## 6. Agents

- [x] 6.1 Put the short rules in the `beat_set`, `world_add` and `character_add` descriptions: one scene in sentences, subject first, concrete light, lens and palette, say what to show, traits for characters, English prompts
- [x] 6.2 Update the story-direction skill's "Prompts that suit the direction" (traits now go in `character add`, not left to the pictures alone) and the make-shorts skill's model advice; run `pnpm skills:sync`
- [x] 6.3 Note the new default model and the avoid change in `CHANGELOG.md`

## 7. Check

- [x] 7.1 `pnpm check && pnpm check-types && pnpm test && pnpm check-links` and `openspec validate --all --strict`
- [x] 7.2 Run the `verify` skill: dry runs with the default model, a character with traits and a world with pictures, in a sandbox with fake keys
- [x] 7.3 Only if the user asks, after showing a dry run: `world sample` on one of their worlds with `nano-banana-3`, with and without its avoid words, to see whether leaving the list out lets text back in (it does: Nano Banana now reads exclusions, task 8)

## 8. Nano Banana reads exclusions

- [x] 8.1 Give `nano-banana-3` and `nano-banana-2.1` `avoid: "exclude"`, with a provider test of every FAL model's route
- [x] 8.2 Warn about "no …" phrases only for a model that takes no exclusions
- [x] 8.3 Record the measurement in `docs/research/image-prompting.md`, the design, the docs, the skills and the changelog
