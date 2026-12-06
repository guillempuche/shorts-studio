# What FAL returns for an image its safety checker flags

`image generate` sends every FAL image request with `enable_safety_checker: true`. This note records what FAL says comes back when the checker flags an image, which is what `packages/providers/src/fal.ts` reads. Checked on 2026-12-06 from FAL's API schema, without sending a paid request.

## Source

FAL's OpenAPI schema for each endpoint, read without a key:

- `fal-ai/flux/schnell`: <https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=fal-ai/flux/schnell>
- `fal-ai/flux/dev`: <https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=fal-ai/flux/dev>

The model pages (<https://fal.ai/models/fal-ai/flux/schnell/api>) repeat the same fields.

## What the schema says

| Field                   | Where                                                             | What it says                                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enable_safety_checker` | input, boolean, default `true`                                    | turning it off needs account authorization; requests from accounts without it are always checked, and flagged images are returned as black images |
| `has_nsfw_concepts`     | output, required, array of booleans                               | whether the generated images contain NSFW concepts                                                                                                |
| `images`                | output, required, array of `{ url, width, height, content_type }` | the images, flagged ones included                                                                                                                 |

So a flagged request is a finished, billed request whose image is black, and `has_nsfw_concepts` says so. The schema doesn't say that the array has one entry per image, in the same order. shorts-studio asks for one image (`num_images: 1`), so it reads the first entry.

## How shorts-studio reads it

- An image is flagged only when the first entry of `has_nsfw_concepts` is exactly `true`. A missing field, an empty array or any other value counts as not flagged, so a model added in `config.json` whose response has no flag works as before, and an odd answer never fails after the image is paid for.
- A flagged image is kept as an attempt but isn't placed on its beat ([architecture](../architecture.md#attempts)).

Models added in `config.json` may differ. `fal-ai/flux-pro/v1.1` returns the same `has_nsfw_concepts` field, but takes `safety_tolerance` (`"1"` strictest to `"6"`) instead of `enable_safety_checker`, and its schema doesn't say what a flagged image looks like.

## Not confirmed yet

What a real flagged response holds, picture included: one request the safety checker flags, sent by the user since it's paid, will be added here (task 1.2 of the `fal-safety-flag` change).
