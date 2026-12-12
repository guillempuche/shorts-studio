# Design

## Context

One function builds the text of every image request: `imageTextOf` in `packages/usecases/src/image-look.ts`. It joins the beat's prompt, the world's style, the brand's `imagePrompt.suffix` and, for a model without `negativePrompt`, `avoidPhrase` ("no a, no b") with ", ". Three callers use it: `image-requests.ts` (what is sent and recorded), `world-sample.ts`, and `freshness.ts`'s `imageInputHash`.

The hash matters here. `imageInputHash` hashes the built text, and it does two jobs: it is `fitsBeat`'s legacy check for images made before attempts recorded their prompt, and it tells `--try` that a request was "made already". If it hashed the new text, legacy images with a world or brand style would turn out of date and be bought again.

References come from `referencesIn` in `packages/domain/src/post.ts`: the beat's characters' approved pictures (`{character, hash}`), then the world's (`{world, hash}`), sorted by hash within each. The FAL provider sends them in that order in the model's `imageField`.

Characters are folders of JPEGs, `characters/<name>/<hash-prefix>.jpg`, with no other data. No FAL image model declares `negativePrompt` today.

On fal, `google/nano-banana-3` has the same request shape as `google/nano-banana-2.1`, read from fal's queue OpenAPI on 2026-12-11: `prompt`, `aspect_ratio` (with `9:16`), `resolution` (`1K`…`8K`), `image_urls` on `/edit`, plus `system_prompt`, `background`, `mask_url` and `thinking_level` (default `medium`). It is billed by tokens. Output image tokens cost $35.294 per million and a 2K image is 1,680 tokens (Google's own model page), so about $0.059, plus thinking and input tokens.

## Goals / Non-Goals

**Goals:**

- One place still builds the request text; what is recorded is still exactly what is sent.
- Legacy images and recorded tries keep fitting as they do now.
- `nano-banana-3` is a data-only model entry, like `nano-banana-2.1`.

**Non-Goals:**

- Per-model prompt dialects (JSON prompts for FLUX.2, labelled sections for GPT Image). One sentence form serves all of them, and the guides say prose works for each.
- Nano Banana 3's `system_prompt`, masks, layers and transparency.

## Decisions

**1. The sentence form.** `imageTextOf` takes the beat's references with their roles and returns parts joined by a space, each ending in a full stop (one is added when the part has no `.`, `!` or `?` at its end):

```
<beat prompt>. [Images 1–2: maria, <traits>; keep their face, hair and outfit, do not redesign them.] [Image 3: the look only: copy its light, colour and texture, not what it shows.] [Style: <world style>.] [<brand suffix>.] [Leave out: <avoid>.]
```

A beat with no parts beyond its prompt sends the prompt untouched, with no full stop added, so the plain case is byte-for-byte as today. "Image" for one picture, "Images a–b" for a run. The wording is English and fixed in one module, since every guide reads English best and Gemini lists Catalan outside its best languages.

_Alternative:_ labelled sections on separate lines (OpenAI's cookbook form). Rejected for now: FLUX and Gemini read it too, but the single paragraph matches their own examples and keeps attempt records short.

**2. The hash keeps the old text.** `imageInputHash` keeps hashing the text as built before this change, from a frozen copy of the old builder (`legacyImageText`) that only the hash uses. Legacy images and recorded tries stay valid. `fitsBeat` is unchanged: it never looked at the built text.

_Alternative:_ hash the new text and accept re-buys. Rejected: it spends the user's money for a wording change.

**3. The avoid route is model data.** `negativePrompt` stays as it is (a field name). A new optional `avoid: "exclude"` on a model says it reads an exclusion sentence. With neither, the avoid list is left out. `gpt-image-2.6`, `nano-banana-3` and `nano-banana-2.1` get `avoid: "exclude"`: for Nano Banana, measured rather than taken from Google's guide (Risks below). `avoidRouteOf` returns `"negative" | "exclude" | "omitted"`, the dry run shows it, and the attempt still records the avoid list with its route. A `config.json` model can set either.

_Alternative:_ keep folding "no …" for models with no field. Rejected: Google, Black Forest Labs and Midjourney each name it as a cause of the very thing it forbids.

**4. Traits are a small file beside the pictures.** `characters/<name>/character.json` holds `{ "traits": "…" }`, read strictly like a world. `character add --traits` writes it, with or without pictures in the same call. `character list` shows it. Picture listing already reads only `*.jpg`; a test proves it ignores the JSON. Traits are not approved, like a world's style: they go into the text, not into `fitsBeat`.

**5. Prompt checks are a pure domain function.** `promptWarnings(text, { maxWords?, drawsNegatives? })` in `packages/domain/src/prompt-checks.ts` returns warnings for quality tags, "no …"/"without …" phrases (only for a model that takes no exclusions, since one that does keeps those things out), and length. The list of tags lives there, with a link to `docs/research/image-prompting.md`. `beat set`, `world add` and `world check` add the warnings to their result's `warnings`, which the CLI prints and MCP returns. A model's advised length is a new optional `promptWords` on the model: 80 for the FLUX models (Black Forest Labs' upper band) and none for the others, whose makers name no limit.

**6. Nano Banana 3 on fal.**

```
"nano-banana-3": {
  provider: "fal", job: "image", endpoint: "google/nano-banana-3",
  billedBy: "image", usdPerUnit: 0.075, priceChecked: "2026-12-11",
  options: { aspect_ratio: "9:16", resolution: "2K" },
  reference: { endpoint: "google/nano-banana-3/edit", imageField: "image_urls", maxPictures: 14, usdPerPicture: 0.005 },
}
```

$0.075 covers the 2K output ($0.059), medium thinking and the prompt. An input picture is about 1,120 tokens at $1.764 per million, so $0.002; $0.005 leaves room. `defaultModel` becomes `"nano-banana-3"`. The ledger settles on fal's reported cost where it gives one, as for the other token-billed models.

## Risks / Trade-offs

- **Leaving the avoid list out may let text or logos back into images.** → Measured for Nano Banana 3 on 2026-12-11 (task 7.3): with no avoid words, a café street got a "CAFÉ" awning and a chalkboard of made-up words, and a desk got a notebook of handwriting and a readable browser menu; with "no text, no logos, no watermarks", neither had any. So Nano Banana reads exclusions, against Google's guide. FLUX still gets nothing, untested; the dry run and `world check` say so and suggest positive words.
- **A higher default price.** `flux-schnell` costs about $0.012 an image and `nano-banana-3` about $0.075. → Only users with no `image.model` see it; the dry run shows the price before anything is spent, and the spending caps stay as they are. The changelog says so.
- **fal's token billing may run above the reservation** with `high` thinking or many pictures. → We send the default `medium`; a picture count over 14 is refused before reserving, as today.
- **Fixed English wording may read oddly next to a prompt in another language.** → The skills ask agents to write prompts in English.

## Migration Plan

No data migration. Existing posts keep their images. A user who wants the old default sets `image.model` to `flux-schnell` in `config.json`. Worlds that relied on "no …" with FLUX get a `world check` warning.

## Open Questions

- Does a role line for world pictures hold up on FLUX 3.1, whose guide says image 1 sets the frame when the ratio isn't set? We always send `aspect_ratio: 9:16`, so it should not matter. A world sample with a world picture confirms it.
