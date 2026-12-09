# Provider failures read as the providers document them

Builds on: nothing

## Why

FAL and ElevenLabs say why a call failed in error bodies the code never reads, so shorts-studio sorts failures by HTTP status alone and often gets the outcome wrong. FAL reports a failed request as `COMPLETED` and answers its result with the model's error; today that's read as "outcome unknown", so the reservation stays held and the user is told to resume a request that fails the same way every time. A result FAL no longer keeps (404) loops the same way. ElevenLabs keys scoped to some endpoints are told to "check the key", a JSON reply can be saved as an MP3, and free calls are explained in paid-call words.

## What Changes

- **FAL's failed requests end, by what FAL documents.**
  - When the result answers with the model's own 5xx, the request is removed from `post.json` and its reservation freed. FAL never bills a server error.
  - When the model rejects the input (422), the request was cancelled (499), or a 200 comes without media, the request is removed and its cost **stays counted**. FAL may bill those.
  - A 5xx from FAL's queue itself leaves the request saved, so the run can resume it.
- **Saved media is fetched directly.**
  - Once a result is read, its media address is saved with the request before the download.
  - A later run downloads from that address. FAL keeps media for days, but a queue result for only an hour.
- **Expired requests are removed, still counted.** When FAL's own 404 says a result is gone and no media was saved, the request is removed. Its cost stays counted, and the fix says a new run pays again. Any other 404 keeps the request.
- **Waiting has an overall limit.** The wait is 15 minutes for an image and 30 for a clip. Past it, the run fails as resumable, telling the user to resume within the hour. The log shows the request's place in FAL's queue.
- **Error bodies are decoded with Schema, one model per provider.**
  - FAL: `detail` (text, or a list of `{loc, msg, type}`) and `error_type`.
  - ElevenLabs: `detail.{type, code, status, message, request_id, param, data}` and its 422 list.
  - Messages show the provider's words and request id, never the echoed input or a picture's bytes. The use cases keep the provider's fix and next steps.
- **Fixes follow the provider's code.**
  - FAL's 403 names a locked account, a spending limit and model access.
  - ElevenLabs' fix follows `code ?? status`:
    - a key scoped without the endpoint names the missing permission;
    - missing credits say to add some;
    - each 429 code gets its own wait;
    - `voice_not_found` points to `voice search`;
    - music's `bad_prompt` shows ElevenLabs' suggestion.
- **Only audio is saved as audio.** A voice or music reply that's empty, JSON or text fails without writing a file. Its cost stays counted.
- **Free calls speak as free calls.** Failures of `voice search` and `voice add` never mention counted cost.
- **Shared-voice search accepts nulls** in `verified_languages` and `is_added_by_user`, as the API documents them.
- **The fakes answer like the real services.** The verify skill can steer them through each failure.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `spend-budget`:
  - which provider answers end a request, and which free its reservation (this replaces the rule "a reported failure frees it");
  - an expired request;
  - fetching a result's saved media;
  - the overall wait limit;
  - what a failed paid call's fix says;
  - audio checks.
- `agent-interface`:
  - provider failures are explained in the provider's own words, with its request id and next steps;
  - free calls never speak of cost;
  - voice search accepts the fields the library leaves empty.

## Impact

- `packages/providers/src/`:
  - `env.ts`, `fal-queue.ts`, `fal.ts`, `fal-video.ts`, `elevenlabs.ts`;
  - `fish.ts` (free wording and the audio check only);
  - new `fal-errors.ts` and `elevenlabs-errors.ts`;
  - the fakes in `src/test/` and their tests.
- `packages/domain/src/`:
  - `errors.ts`: a new reason, `RequestGone`;
  - `post.ts`: an optional `media` on saved requests; `schemas/` regenerated.
- `packages/usecases/src/`:
  - the `ImageMaker` and `ClipMaker` ports split reading a result from downloading it;
  - `image generate` and `clip animate`;
  - the in-memory fakes and port contracts.
- `scripts/verify-flows.ts` and `scripts/fake-services.test.ts`.
- `docs/providers.md`, `docs/architecture.md` and `CHANGELOG.md`.

Not part of this change:

- Together's error bodies;
- cancelling FAL requests, and FAL's server-side `start_timeout`;
- FAL's backup host;
- retrying a paid submit;
- a separate music limit;
- changing the default `parallel`.
