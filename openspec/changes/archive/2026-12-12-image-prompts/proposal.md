# Image prompts the way the models' makers ask for them

Builds on: nothing

## Why

The official prompting guides from Google (Nano Banana), Black Forest Labs (FLUX), OpenAI (GPT Image) and Midjourney, read in full on 2026-12-11, agree on three points that shorts-studio gets wrong today:

- **"No X" backfires.** A world's avoid list reaches every model as "no text, no logos", because none of our image models takes a negative prompt. Google, Black Forest Labs and Midjourney all say that naming a thing, even to forbid it, invites it in. Only OpenAI asks for explicit exclusions.
- **Reference pictures go unexplained.** A beat sends its characters' pictures and then its world's, but the prompt never says which is which. All three API makers say to number the inputs and give each one a role. Without that, a world's style picture can be copied as content. Nano Banana 2.1 and 3 have no slot for a style picture, so words are the only way to say "style only".
- **A comma list, not a scene.** The prompt is the beat's prompt, the world's style, the brand's suffix and the avoid phrases joined with commas. Google, Black Forest Labs and OpenAI all prefer a described scene in sentences, subject first.

The guides also say a recurring character keeps its look when its defining traits are restated in every prompt, and Midjourney's docs say a seed can't hold a character.

Google's Nano Banana 3 reached fal on 2026-12-08. It takes up to 14 reference pictures, makes 9:16 at 2K for about the price of Nano Banana 2.1, and is the model the user wants to make posts with.

## What Changes

- **Nano Banana 3** joins the image models as `nano-banana-3` (fal's `google/nano-banana-3` and `…/edit`, 9:16 at 2K, up to 14 reference pictures). It becomes the default image model when `config.json` names none, in place of `flux-schnell`. A user who set `image.model` keeps theirs. The dry run already shows each image's price before anything is spent.
- **Prompts are written as sentences.** The beat's prompt comes first, then one line per kind of reference picture, then the world's style and the brand's style, each as its own sentence. With no references, no world and no brand style, the prompt is exactly the beat's prompt, as today.
- **Every reference picture gets a role.** Pictures are numbered in the order they are sent: each character's pictures (named, "keep their face, hair and outfit") and then the world's ("use only their look, light and colour, not what they show").
- **Characters can carry traits.** `character add --traits "…"` saves a short description of what never changes: age, hair, build, usual clothes. Every beat that names the character repeats it in the role line, with "do not redesign them". Like a world's style, editing traits keeps the approval and the paid images.
- **The avoid list goes each model's own way.** The models list says, per image model, how it takes an avoid list: a negative-prompt field, explicit exclusions ("Leave out: text, logos." for GPT Image and Nano Banana), or none. For a model with none (FLUX), the list is left out of the prompt, and the dry run, `world check` and `post show` say so and suggest writing what the image should show instead, such as "clean, unmarked surfaces". **BREAKING** for worlds whose avoid list relied on "no …" words with those models.
- **Prompt checks.** `beat set`, `world add` and `world check` warn, without refusing, about words the guides name as useless or harmful: quality tags ("masterpiece", "8k", "highly detailed", "ultra-realistic"), "no …"/"without …" phrasing, and a beat prompt over the model's advised length.
- **The MCP tool descriptions and the skills carry the short rules**: describe one scene in sentences, subject first; name light, lens and palette concretely; say what to show rather than what to avoid; give each character's traits; write prompts in English whatever language the post is in.
- **The evidence** goes in `docs/research/image-prompting.md`, with the official sources.

A new prompt text never makes a paid image out of date: an image fits its beat by the beat's own prompt, seed, pictures and world, as today (`image-worlds`). `image generate --reroll` makes it again when the user asks.

Not part of this change:

- Nano Banana 3's `system_prompt`, layers, masks, transparency and 8K;
- FLUX 3.1's layout boxes for keeping the caption and title areas clear;
- a sentence about caption-safe areas generated from the layout;
- rewriting a user's avoid list into positive words with a language model;
- Midjourney as a provider: it has no public API and its rules forbid automating it;
- removing `nano-banana-2.1` or any other model.

## Capabilities

### New Capabilities

- `image-prompts`: how an image request's text is put together from the beat's prompt, its characters and their traits, its world and the brand; how reference pictures are given roles; how a world's avoid list reaches each kind of model; and the warnings about prompt wording.

### Modified Capabilities

- `image-worlds`: a world's avoid list no longer always reaches the model; it goes the way the model takes it, and is left out with a warning where the model takes none.
- `media-pipeline`: `nano-banana-3` is offered and is the default image model; a character may carry traits.

## Impact

- `packages/providers/src/fal.ts` (the new model, the default), `packages/domain/src/models.ts` (`avoid` route in place of `negativePrompt` alone), `docs/providers.md`.
- `packages/usecases/src/image-look.ts` (prompt assembly), `image-requests.ts` and `world-sample.ts` (references passed to it), `freshness.ts`.
- `packages/domain/src/characters.ts` and `packages/usecases/src/characters.ts` (traits file), `character add` and `character list`.
- `beat set`, `world add`, `world check`, `post show`, `image generate --dry-run` (warnings and the avoid route).
- The make-shorts and story-direction skills, `pnpm skills:sync`, `pnpm schemas`.
- New `docs/research/image-prompting.md`, linked from `docs/research/README.md`.
