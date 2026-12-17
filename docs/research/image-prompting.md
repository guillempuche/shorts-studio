# How image models want to be prompted

What the makers of the image models shorts-studio uses, and Midjourney, say about writing a prompt: sentences or keywords, how to keep something out of the picture, how to use reference pictures, and how to keep a character the same across many images. `packages/usecases/src/image-look.ts` builds each request's text from these rules. Every source below is the maker's own documentation, read in full on 2026-12-11.

Evidence strength: _weak_ throughout, by this folder's scale. These are vendor guides, not measurements. They agree with each other on the points below, which is why shorts-studio follows them.

## Sources

| Maker             | Pages                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google            | <https://aistudio.google.com/docs/image-generation>, <https://aistudio.google.com/docs/models/gemini-nano-banana-3>, <https://aistudio.google.com/docs/models/gemini-nano-banana-2.1>, <https://developers.googleblog.com/en/how-to-prompt-gemini-2-5-flash-image-generation-for-the-best-results/> (written for 2.5 Flash)                                                                                                                             |
| Black Forest Labs | <https://docs.bfl.ml/guides/prompting_unified_building.md>, <https://docs.bfl.ml/guides/prompting_unified_technical.md>, <https://docs.bfl.ml/guides/prompting_unified_style.md>, <https://docs.bfl.ml/guides/prompting_unified_reference.md>, <https://docs.bfl.ml/guides/prompting_editing_multi_reference.md>, <https://docs.bfl.ai/guides/prompting_guide_flux2.md>, <https://docs.bfl.ml/api-reference/utility/generate-an-image-with-flux-3-1.md> |
| OpenAI            | <https://developers.openai.com/api/docs/guides/image-prompting>, <https://developers.openai.com/api/docs/guides/image-generation>, <https://developers.openai.com/api/reference/resources/images/methods/edit>                                                                                                                                                                                                                                          |
| Midjourney        | <https://docs.midjourney.com/hc/en-us/articles/32023408776205-Prompt-Basics>, <https://docs.midjourney.com/hc/en-us/articles/32173351982093-No>, <https://docs.midjourney.com/hc/en-us/articles/32604356340877>, <https://docs.midjourney.com/hc/en-us/articles/48495453462797-Edit-Model>, <https://docs.midjourney.com/hc/en-us/articles/32013696484109-Community-Guidelines>                                                                         |
| fal               | Request shapes from fal's queue OpenAPI, e.g. <https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=google/nano-banana-3>; price from <https://fal.ai/models/google/nano-banana-3>                                                                                                                                                                                                                                                                 |

## Sentences, not keywords

- **Google:** describe the scene; a narrative paragraph gives more coherent images than a list of keywords. Name shot, lens, angle and light in camera terms.
- **Black Forest Labs:** words that come first weigh more, so put the subject and its action first, then style, then setting. FLUX 3 expands a short prompt by itself, so add detail only for what you want to control, and cut any sentence that describes nothing visible. For FLUX.2, 30 to 80 words is usually best and 80+ suits complex scenes.
- **OpenAI:** state the image you want first, then describe what is visible: materials, light, colour, framing. Prose, tags or labelled sections all work.
- **Midjourney:** short, specific phrases; long lists of instructions confuse it.

Words all of them call useless or harmful: quality tags ("masterpiece"), stacked realism words ("highly detailed", "ultra-realistic"), more than one or two effects, a work named by its title in place of what it shows, and generic "professional photo" in place of a camera, lens or film stock (Black Forest Labs).

## Keeping something out of the picture

| Maker             | What it says                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Google            | Describe what you want: "an empty, deserted street", not "no cars".                                                                         |
| Black Forest Labs | FLUX has no negative prompt. Rewrite negatives as the scene you want, early in the sentence: "empty promenade", "clean, unmarked surfaces". |
| Midjourney        | A prompt that mentions "no cake" may still show a cake. Use `--no` instead.                                                                 |
| OpenAI            | Explicit exclusions work: its own examples end with lines such as "no extra text, no watermarks".                                           |

### What Nano Banana 3 did

The guides disagree, so this was measured on 2026-12-11, with `world sample` on `nano-banana-3` through FAL. Two worlds had the same style ("natural soft daylight, gentle shadows, true-to-life colours, shallow depth of field") and the same two scenes, each drawn once:

| Scene                                     | No avoid words sent                                                       | "no text, no logos, no watermarks" in the style |
| ----------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------- |
| A corner café on a quiet city street      | "CAFÉ" on the awning, and a chalkboard of made-up words                   | No text, no sign                                |
| A desk with an open notebook and a laptop | A notebook full of handwriting, and a readable browser menu on the screen | A blank notebook and a blank screen             |

Evidence strength: _weak_ (one image per scene), but the difference was the same in both scenes. Against Google's guide, Nano Banana 3 keeps out what "no …" names, and leaving the list out lets text in.

So shorts-studio sends a world's avoid list as a "Leave out: …" sentence to GPT Image and Nano Banana, and to a model with a negative-prompt field there. FLUX, untested here, gets nothing, as its maker advises, and `world check` asks for the positive wording. `beat set` and `world check` warn about "no …" phrases only for such a model.

## Reference pictures

- All three API makers say to number the input images and give each a role (subject, style, clothing, background) and say how they combine. Black Forest Labs: refer to them by position ("the woman in image 2").
- **Limits:** Nano Banana 3, 2.1 and 3.1 Flash take up to 14 (4 characters, 10 objects). Only Nano Banana Pro has a style slot (3 pictures), so on the others a style picture's role must be said in words. FLUX 3 and 3.1 take up to 10. GPT Image 2.6 takes up to 16 per edit request.
- **Frame:** with no ratio set, FLUX 3.1 and Nano Banana follow the first picture's shape. shorts-studio always sends 9:16.

## The same character in many images

- **OpenAI:** restate the character's defining traits in every prompt and add "do not redesign the character". It admits a recurring character may still drift.
- **Black Forest Labs:** send the character's picture every time, name its role, list the details that must stay. Without pictures, repeat the full description word for word.
- **Google:** feed earlier results back in as references. On drift, start again with a detailed description.
- **Midjourney:** a seed can't keep a character or a style the same.

## Text in the image

Every maker says: the exact words in double quotes, where they go, and the type's weight, case and colour; then check the spelling. shorts-studio draws captions and titles itself, so prompts ask for no text at all.

## Language

Google lists the languages Nano Banana does best in. English is one; Catalan is not. Prompts are best written in English whatever language the post is in.

## Nano Banana 3 on fal

`google/nano-banana-3` (and `/edit` for pictures) has the same request shape as `google/nano-banana-2.1`: `aspect_ratio` with `9:16`, `resolution` `1K` to `8K`, `image_urls`, and new `system_prompt`, `background`, `mask_url`. Like 2.1, its response has no `has_nsfw_concepts` ([image-safety.md](image-safety.md)). fal bills it by tokens: $35.294 per million output image tokens, and Google counts a 2K image as 1,680 tokens, about $0.059, plus thinking and input tokens.

## Midjourney

Midjourney offers no public API and its rules forbid automating it, so it is not a provider. Its guidance is used only where it agrees with the others. The user makes images there by hand from `image export`'s lines ([providers](../providers.md#midjourney)). Checked on 2026-12-13 ([Version](https://docs.midjourney.com/hc/en-us/articles/32199405667853-Version)):

- **V9 has been the default since 2026-12-09**, and its prompts can run to 4,096 characters.
- **Supported:** `--ar`, `--no`, `--raw`, `--stylize`, `--seed`, `--sref` and `--p`.
- **Not supported:** `--q`, `--oref` and `::` weights.
- **Characters go through the Edit Model:** up to 4 uploaded pictures in place of `--cref`.

So a line is the scene as sentences, then `--no` with the world's avoid list, then `--ar 9:16 --v 9`. It carries no "Image 1 shows …" role lines, since uploaded pictures have no positions.
