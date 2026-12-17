# Providers

Which outside services shorts-studio calls, what for, and what they cost. `config.json` chooses the provider for each job (`transcribe.provider`, `image.provider`, `clip.provider`, `voice.provider`, `music.provider`); a fork adds its own in `packages/providers/src/`. [.env.example](../.env.example) lists the key names. `shorts-studio doctor` checks the keys of the providers in use.

| Need           | Provider                                                                                                                                                                              | Status  | Notes                                                                                                                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transcription  | [Together](https://docs.together.ai/reference/audio-transcriptions), `openai/whisper-large-v3`                                                                                        | Default | `verbose_json` with word timestamps. Uploads up to 80 MB. Billed per minute of audio                                                                                                                                                                                                  |
| Images         | [FAL](https://fal.ai/models/google/nano-banana-3), `nano-banana-3` (default), `flux-schnell`, `flux-dev`, `flux-3.1` or `gpt-image-2.6`                                               | Default | Billed per image, or per megapixel for FLUX.1 (each 1344×2400 image counts as 4 MP). `models list` shows the prices. A flagged image is paid for but not placed ([safety checker](research/image-safety.md)). How prompts are written: [image prompting](research/image-prompting.md) |
| Characters     | FAL, `nano-banana-3`, `gpt-image-2.6`, `flux-3.1` or `nano-banana-2.1`                                                                                                                | Ready   | Images of beats that name characters, with their reference pictures. Billed per image, plus per picture for some. [Reference models](#reference-models)                                                                                                                               |
| Caption text   | libass, inside ffmpeg (`render.text: "ass"`)                                                                                                                                          | Default | Free and local. Draws the look's font files; system fonts for letters they lack; no colour emoji                                                                                                                                                                                      |
| Caption text   | [Takumi](https://takumi.kane.tw) (`render.text: "takumi"`), `@takumi-rs/core` pinned to one version                                                                                   | Ready   | Free and local, no browser. Pop-in and slide-in, every layout, colour emoji. [How the two compare](research/text-rendering.md)                                                                                                                                                        |
| Fonts          | [Google Fonts](https://fonts.google.com) (`font add --google`, CLI-only)                                                                                                              | Ready   | Free, no key. Static `.ttf` per weight; `SHORTS_GOOGLE_FONTS_URL` points it elsewhere                                                                                                                                                                                                 |
| Voice          | [ElevenLabs](https://elevenlabs.io/docs/api-reference/text-to-speech/convert), `eleven_v4` (default), `eleven_v4_turbo`, `eleven_v3`; [Fish Audio](https://docs.fish.audio), `s3-pro` | Ready   | `audio voice`. ElevenLabs bills by the character (audio tags count), Fish by the UTF-8 byte. Only ElevenLabs' v4 and v3 speak Catalan. Choose with `voice.provider`                                                                                                                   |
| Music          | [ElevenLabs Music](https://elevenlabs.io/docs/api-reference/music/compose), `music_v2_5` (default), `music_v2`                                                                        | Ready   | `audio music`, billed by the minute, 3–300 s. Suno has no official API, and Fish Audio's music is only in its web app: import their tracks with `source import --kind music`                                                                                                          |
| Beat finding   | [aubio](https://aubio.org) `aubiotrack`, from the dev shell                                                                                                                           | Ready   | Free and local. Cuts music's beats on its rhythm; without it, beats of equal length                                                                                                                                                                                                   |
| Image to video | [FAL](https://fal.ai/models), `kling-v3-standard` (default), `kling-v3-pro`, `minimax-h3`, `veo-3.1-fast`, `wan-3`                                                                    | Ready   | `clip animate`, only for beats the user marked in review. Billed per second of the length asked for, with the sound off. [Clip models](#clip-models)                                                                                                                                  |

## Models and prices

Each provider ships the models it knows, each with its price per unit and the day that price was checked. `shorts-studio models list` shows them, the model each job uses, and how old each price is. `doctor` warns when the price in use was checked more than 90 days ago.

Every paid call is priced from these: its units times the price of one, rounded the way the provider bills. Images count by megapixel or by image, and transcription by the minute of audio. Each ledger line keeps the units and the price it used, so a later price change doesn't move past totals.

To change a price, or to add a model from a family a provider already handles, set it under `models` in `config.json`. A provider's own model only needs what changes:

```json
{ "models": { "flux-dev": { "usdPerUnit": 0.03, "priceChecked": "2026-12-01" } } }
```

A new model needs every field. Check its price on the provider's page; the one below is only an example:

```json
{
  "models": {
    "flux-pro": {
      "provider": "fal",
      "job": "image",
      "endpoint": "fal-ai/flux-pro/v1.1",
      "billedBy": "megapixel",
      "usdPerUnit": 0.04,
      "roundUp": true,
      "priceChecked": "2026-11-07",
      "options": { "safety_tolerance": "2" }
    }
  }
}
```

Use it once with `image generate --model flux-pro`, or for every post with `image.model`. `options` are fields sent with every request. They can't change the image size, count, seed or prompt that the estimate was made for. Models are set in `config.json` only: their names don't fit in environment variable names. `doctor` warns about a model there that no provider in use claims, which is often a misspelt name.

## Reference models

A beat that names characters (`beat set … "characters": ["maria"]`) sends their reference pictures with its image request, so the same person, mascot or product shows in every beat. Only a model with `reference` takes them; `image generate` refuses any other before anything is reserved, and names the ones that do. The pictures go inline as JPEGs of at most 1536 px, at most 8 MB in one request.

| Model             | Text-to-image / with pictures                             | Billed by FAL            | Seed |
| ----------------- | --------------------------------------------------------- | ------------------------ | ---- |
| `gpt-image-2.6`   | `openai/gpt-image-2.6/sunburst/text-to-image` / `…/edit`  | tokens, pictures count   | no   |
| `flux-3.1`        | `blackforestlabs/flux-3.1/text-to-image` / `…/edit-image` | per image, pictures free | no   |
| `nano-banana-3`   | `google/nano-banana-3` / `…/edit`                         | tokens, pictures count   | yes  |
| `nano-banana-2.1` | `google/nano-banana-2.1` / `…/edit`                       | tokens, pictures count   | yes  |

`models list` shows each one's price per image and per picture, and how many pictures it takes.

They were chosen on 2026-12-06 from the image and image-editing leaderboards of [Artificial Analysis](https://artificialanalysis.ai/text-to-image/arena/leaderboard) and [LMArena](https://lmarena.ai/leaderboard): GPT Image 2.6 ranks first for text-to-image there, FLUX 3.1 is the best at a flat price, and Nano Banana 2.1 is the only one near the top with a seed. Nano Banana 3 came to FAL on 2026-12-08 and became the default image model on 2026-12-11: it takes up to 14 pictures and costs about as much as 2.1. Midjourney has no public API.

The prompt each model gets numbers the pictures and gives each its role (a character to keep, or a world's look only), as all three makers ask. A world's avoid list goes as a negative prompt where a model has the field (`negativePrompt`), as a "Leave out: …" sentence where it reads exclusions (`"avoid": "exclude"`: GPT Image and Nano Banana), and not at all to the FLUX models, which draw what a prompt names; `promptWords` is the prompt length a model reads best, past which `beat set` warns. Why: [image prompting](research/image-prompting.md).

Prices billed by tokens are estimates, set a little above FAL's own figures so the reservation covers the bill; check them after a few runs. FLUX 3.1 and Nano Banana ignore `image_size`: their 9:16 shape and their price come from `aspect_ratio` and `resolution` in `options`, and GPT Image's from `quality`. Changing those in `config.json` changes the bill, so change `usdPerUnit` too. A model without a seed gives another image every time, so a reroll is the only way to see the same picture again: keep the image you like.

A model added in `config.json` takes pictures with a whole `reference` (`config.json` replaces it whole, as `clip`):

```json
{
  "models": {
    "my-edit-model": {
      "provider": "fal",
      "job": "image",
      "endpoint": "fal-ai/example/text-to-image",
      "billedBy": "image",
      "usdPerUnit": 0.05,
      "priceChecked": "2026-12-06",
      "reference": {
        "endpoint": "fal-ai/example/edit",
        "imageField": "image_urls",
        "maxPictures": 4,
        "usdPerPicture": 0
      }
    }
  }
}
```

`endpoint` under `reference` is where a request with pictures goes; leave it out when it's the model's own. `usdPerPicture` is required: write 0 when pictures are free.

An image model that takes a negative prompt names its request field with `negativePrompt`, e.g. `"negativePrompt": "negative_prompt"`: a world's avoid list is sent there. A model that reads exclusions instead takes `"avoid": "exclude"`, and gets the list as a "Leave out: …" sentence. With neither, the list isn't sent, since most models draw what a prompt names; `world check` and the dry run say so. None of the built-in FAL models takes a negative prompt; `gpt-image-2.6`, `nano-banana-3` and `nano-banana-2.1` read exclusions, Nano Banana by [measurement](research/image-prompting.md#what-nano-banana-3-did).

## Clip models

Image-to-video models make only some lengths, take the image in a field of their own and write a length their own way, so each clip model says so under `clip`. `clip animate` asks for the shortest of `lengths` that covers the beat, and reserves that many seconds. A model added in `config.json` needs every field; check its page for the price and the fields, as the ones below are only an example:

```json
{
  "models": {
    "kling-v2.5-turbo": {
      "provider": "fal",
      "job": "clip",
      "endpoint": "fal-ai/kling-video/v2.5-turbo/pro/image-to-video",
      "billedBy": "second",
      "usdPerUnit": 0.07,
      "roundUp": true,
      "priceChecked": "2026-12-05",
      "clip": { "lengths": [5, 10], "imageField": "image_url", "lengthAs": "text" }
    }
  }
}
```

`lengthAs` is `number` (5), `text` ("5") or `seconds` ("5s"). `options` can add fields, such as `generate_audio: false` or `aspect_ratio: "9:16"`, but not change the prompt, the image or the length the cost was reserved for. The image goes inline as a 1080×1920 JPEG, since FAL documents no upload call for it.

## Keys

Environment variables come first. On macOS, a key can live in the Keychain instead, under these service names, which shorts-studio reads with `security`. On Windows, it can live in Credential Manager as a generic credential with the same name as its target, read through PowerShell ([how to add one](getting-started.md#keys-and-folders)):

| Variable             | Keychain service, Credential Manager target |
| -------------------- | ------------------------------------------- |
| `TOGETHER_API_KEY`   | `together-api-key`                          |
| `FAL_KEY`            | `fal-key`                                   |
| `ELEVENLABS_API_KEY` | `elevenlabs-api-key`                        |
| `FISH_API_KEY`       | `fish-audio-key`                            |

`doctor` fails on a missing key of a provider in use. `ELEVENLABS_API_KEY` and `FISH_API_KEY` only warn until `config.json` sets `voice.provider` or `music.provider`, since posts without a voice-over or music never need them.

```bash
security add-generic-password -U -a "$USER" -s fal-key -w
```

## Spending caps

The cost of every paid call, transcription included, is reserved before the call is made. A call that would pass a cap is refused, naming the cap: the post's first, then the month's, then the day's. The defaults are $5 a day, $100 a month and $2 a post. Change them in `config.json` (see [settings](getting-started.md#settings)):

```json
{ "caps": { "dailyUsd": 5, "monthlyUsd": 100, "postUsd": 2 } }
```

Days and months follow the machine's time zone, so a call at 00:30 counts toward the new day. `TZ` sets the zone in any of its forms: `Europe/Madrid`, `:Europe/Madrid`, or `:/etc/localtime` for the machine's own. A `TZ` that names no zone falls back to UTC, and `doctor` warns.

A reservation is freed only when nothing was billed: the provider refused the request (an HTTP 4xx other than 408 and 499), reported the job failed on its side, or the call stopped before anything was sent. When the outcome is unknown, such as after a 5xx, a dropped connection or a run stopped mid-call, it stays counted. [When a call fails](#when-a-call-fails) says what each provider's answers mean.

Costs are estimates from the prices in `models list`, because providers don't report what each call actually cost.

## When a call fails

Every failure's fix starts by saying whether its cost was counted, then what to change, chosen from the provider's own error code. The message gives the provider's own words and, for ElevenLabs, its request id; a step only the user can take, such as a key's permissions or the account's credits, is also a `nextSteps` step `by: user`. `voice search` and `voice add` cost nothing, so their failures never speak of cost.

**FAL** reports a request that failed or was cancelled as `COMPLETED`, then answers its result with the model's error ([queue status](https://fal.ai/docs/api-reference/inference-api/queue/status), [model errors](https://fal.ai/docs/documentation/model-apis/errors)). Pricing says FAL bills only successful outputs and never a server error; its FAQ says a rejected input may still be billed.

| FAL answers a saved request's result with                                    | The request                          | Its cost      |
| ---------------------------------------------------------------------------- | ------------------------------------ | ------------- |
| the model's own 5xx (its status had an `error`, or the body an `error_type`) | removed from `post.json`             | freed         |
| 422, such as `content_policy_violation`                                      | removed; the fix says what to change | stays counted |
| 499 (cancelled), or 200 without media                                        | removed                              | stays counted |
| its own 404: the result expired                                              | removed                              | stays counted |
| 5xx from the queue itself, 401, 403, or a 404 that isn't FAL's               | kept: run it again within the hour   | stays counted |

FAL keeps a result 1 hour (6 minutes once it's 10 KB or more), and its media for days. So once a result is read, where its media is gets saved with the request in `post.json`, and a run that finds it downloads from there without asking the queue. A run waits at most 15 minutes for an image and 30 for a clip, queued or running, then stops with the request saved: run it again within the hour. While a request waits in FAL's queue, the log gives its place. A new FAL account runs 2 requests at once and queues the rest, free. On sending, a 403 means the account is locked (its credits fell below FAL's threshold), past a spending limit, or the key isn't allowed the model.

**ElevenLabs** errors carry a `code` ([errors](https://elevenlabs.io/docs/eleven-api/resources/errors)), and the fix follows it: a key scoped without the endpoint (`insufficient_permissions`, `missing_permissions`) names what to allow on it: Text to Speech for `audio voice`, Music for `audio music`, Voices for `voice search` and `voice add`. `insufficient_credits` asks for credits, each 429 (`rate_limit_exceeded`, `concurrent_limit_exceeded`, `system_busy`, `daily_generation_limit_reached`) has its own wait, `voice_not_found` points to `voice search`, and a music prompt refused as `bad_prompt` comes back with ElevenLabs' suggestion: rewrite it without artist, band or song names. The Music API needs a paid plan, and most plans run 2 music requests at once. A voice or music reply that's empty, JSON or text is never saved as audio, and its cost stays counted.

## Requests at once

Each provider gets at most 3 requests in flight at once on this machine, counted across every post, terminal and agent session: new image and clip requests, fetching saved ones, transcriptions, voice-over pieces and music all count. FAL's images and clips share FAL's limit. Set another limit per provider in `config.json`, for example when a plan allows more:

```json
{ "providers": { "fal": { "parallel": 5 } } }
```

A request waiting for its turn says which posts hold the others. Inside one post, `image generate` still sends at most 3 beats at once. Once one beat fails, it starts no other beat of that post: the ones already sent finish and their images are saved, then the run fails with that first error. During an outage, every new request would reserve money with an unknown outcome.

## Midjourney

Midjourney isn't a provider: it has no API, and its terms forbid automating it. Its [Terms of Service](https://docs.midjourney.com/hc/en-us/articles/32083055291277-Terms-of-Service), §1, say "You may not use automated tools to access, interact with, or generate Assets", and the [Community Guidelines](https://docs.midjourney.com/hc/en-us/articles/32013696484109-Community-Guidelines), rule 4, block accounts that do. So the user makes the images in its own web app, by hand. `image export --for midjourney` writes one line per beat to paste and copies the pictures to upload. Then `image import` brings the downloads back onto their beats, recorded as made by AI (model `midjourney-v9`). shorts-studio, and the agents its skills guide, never open, fetch or drive midjourney.com.

What the user should know, checked on 2026-12-13:

- **It costs their own plan, not shorts-studio's caps.** Plans have Fast hours: Basic 3.3 h, Standard 15 h, Pro 30 h, Mega 60 h. Relax mode is on Standard and above ([plans](https://docs.midjourney.com/hc/en-us/articles/27870484040333-Comparing-Midjourney-Plans)). Nothing goes through the ledger, and `attempt report` shows these images as billed by the plan.
- **What they make is public there unless they have Stealth mode**, which is Pro and Mega only ([Stealth mode](https://docs.midjourney.com/hc/en-us/articles/32019750070669)). That includes the photos of people they upload as character references. `image export` says so until `midjourney.stealth` is `true` in `config.json`.
- **A company with more than $1,000,000 a year in revenue** must be on Pro or Mega to own what it makes (Terms §4).
- **The lines pin version 9** (`--v 9`, the default since 2026-12-09) and `--ar 9:16`. A world's avoid list goes in `--no`. Other looks (raw, stylize, personalization) come from Midjourney's own settings.
- **Pictures are uploads, not text.** Upload a character's pictures in the Edit Model (at most 4), and the world's pictures under Styles.
- **The download button keeps the prompt in the file**, and import matches on it. Its names also hold the prompt and the job id (`<name>_<prompt>_<job>_<n>.png`). Neither is documented by Midjourney, so a file that matches nothing gets a `--file … --beat N` to place it by hand.

## Testing without spending

`SHORTS_FAL_URL`, `SHORTS_TOGETHER_URL`, `SHORTS_ELEVENLABS_URL` and `SHORTS_FISH_AUDIO_URL` point the CLI at fake services. Each fake runs on its own (`packages/providers/src/test/<id>-server.ts`): FAL's returns colour cards and test-pattern videos, Together's answers with placeholder words over the uploaded audio's whole length, ElevenLabs' and Fish's speak a tone as long as the text, and ElevenLabs' music is a click track at 120 BPM. The verify skill starts them for a run with `.agents/skills/verify/scripts/fake-services.sh`, and the worktree sandbox sends a provider to its fake only while the fake answers its token ([docs/worktrees.md](worktrees.md#the-sandbox)).

## Adding a provider

Write a layer for the port in `packages/providers/src/` (see `fal.ts` and `together.ts`), add one line for it in `packages/providers/src/index.ts`, and choose it in `config.json`. Its test file runs the shared contract for that port (`imageMakerContract` or `transcriberContract` in `packages/usecases/src/test/`) against a local fake of the service, so it behaves like every other provider: the same errors, a resumable request, and its key checked before anything is paid.
