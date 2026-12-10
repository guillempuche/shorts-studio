# Design

## Context

See proposal.md for why. Today `packages/providers/src/env.ts` sorts every HTTP failure by status alone: `providerFailure` (a call that asks for a job: not sent → `NotSent`, 4xx → `Refused`, else `ProviderFailed`) and `readFailure` (a job already taken: always `ProviderFailed`). `explain` turns the body into its first 300 characters. FAL's queue (`fal-queue.ts`) decodes only `status` from the status call (`fal-queue.ts:33`). The use cases free a reservation on `RequestEnded`, keep the request on `ProviderFailed`, and replace the provider's fix with their own (`image-requests.ts:359-385`, `clip-animate.ts:312-339`). The ledger frees a reservation for the tags in `NOTHING_BILLED` (`ledger.ts:426-436`).

The provider docs these decisions follow are saved with their URLs in the session notes: FAL's queue status, result, submit and cancel pages, model and request errors, pricing, FAQ and concurrency; ElevenLabs' errors, key scopes, shared voices, music and concurrency.

## Goals / Non-Goals

**Goals:**

- One decoded error model per provider, with fixes kept as data keyed by the provider's own code.
- A FAL request's billing outcome decided from what FAL documents as the model's answer, never from a status alone.
- Fixes that say whether the cost was counted, then what to change, and that reach the user unchanged through the use cases.

**Non-Goals:**

- Together keeps today's behaviour, and so does Fish, except that its voice search uses the free-call wording and its speech the shared audio check, so the two provider-neutral requirements hold for it too.
- No retry of a paid submit, no cancelling of FAL requests, and no FAL `start_timeout` header.

## Decisions

### 1. Three layers: how the call failed, what the provider said, what it means

- **`env.ts` classifies the HTTP failure.** The result is one of three outcomes:
  - `NotSent { why }`: the request never left the machine.
  - `Answered { status, said }`: the provider answered.
  - `NoAnswer { message }`: the outcome is unknown.

  It reads an error body with its own 10-second limit, so a stalled body can't outlast the check it belongs to. It knows no provider's body shape; it calls the provider's decoder. It builds the `Reason` from the reply, and the reason picks the sentence that opens the fix:

  | Reply                     | A paid send      | A free call      | A job already taken |
  | ------------------------- | ---------------- | ---------------- | ------------------- |
  | `NotSent`                 | `NotSent`        | `NotSent`        | `ProviderFailed`    |
  | 4xx, except 408 and 499   | `Refused`        | `Refused`        | `ProviderFailed`    |
  | 408, 499, 5xx, `NoAnswer` | `ProviderFailed` | `ProviderFailed` | `ProviderFailed`    |

  A 408 or 499 can come from a gateway after the origin started the job, so neither one proves that nothing was billed. `free` is only a wording flag: its fixes never mention cost. `providerFailure`, `readFailure` and `explain` keep their names and signatures. They become thin wrappers over the classifier with a plain-text decoder and today's generic fixes, so `together.test.ts` and `env.test.ts` pass unchanged. `google-fonts.ts:62` uses `explain` as it is.

- **Each provider decodes its body** with Schema in a module of its own: `fal-errors.ts` and `elevenlabs-errors.ts`. The result is `Said { words, code?, requestId?, suggestion? }`. A body that doesn't decode becomes `Said { words: <first 300 characters, data URIs cut> }`. A Schema `Struct` drops the keys it doesn't name, because `onExcessProperty` defaults to `"ignore"` (`effect/dist/SchemaAST.d.ts:445-447`). That's how FAL's echoed `input` stays out of every message.
  - **FAL:** `{ detail: string | Array<{ loc: Array<string | number>, msg, type }>, type?, error_type? }`, plus the `X-Fal-Error-Type` header.
    - Words: the string, or each list item as `<loc without "body">: <msg> (<type>)`.
    - Code: the first item's `type`, else `error_type`, else `type`.
    - `modelsAnswer`: true when `detail` is a list or `error_type` is present. Those are the two shapes FAL documents for a model's or a pipeline's error. FAL's own queue errors use a plain string `detail` (its `InternalError`).
  - **ElevenLabs:** `{ detail: { type?, code?, status?, message?, request_id?, param?, data?: { prompt_suggestion? } } | Array<{ loc, msg, type }> | string }`.
    - Code: `code ?? status`. ElevenLabs marks `status` as legacy, but its music cookbook still puts `bad_prompt` there.
    - Words: `message`, plus `param` when ElevenLabs gives it.

- **Each provider maps its code to the rest of the fix** in a table (`Record<code, FixFor>`). A `FixFor` holds the text after the counting sentence and, when only the user can act, a `userStep`. The counting sentence always comes from the reason, never from the table. So `system_busy` on a 503 still says the cost stays counted. A code that isn't in the table falls back to the generic text for its status.

Alternative: one shared decoder that tries both providers' shapes. Rejected: the two providers disagree on what `detail` and `type` mean, so a shared decoder would grow a branch per provider.

### 2. A FAL request's outcome

FAL documents that a failed or cancelled request also reaches `COMPLETED`, with `error` and `error_type` on its status, and that its result call then returns the model's error. Pricing says FAL never bills an HTTP 500 or above. The FAQ says a 422 "may still be charged". A queue hiccup must never drop a paid result.

| Call: answer                                                                              | Outcome                                         |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------- |
| result: 200 with media                                                                    | the result                                      |
| result: 200 without media                                                                 | `RequestGone`: a success FAL may have billed    |
| result: 5xx in the model's own shape (`modelsAnswer`: a `detail` list or an `error_type`) | `RequestEnded`: removed from `post.json`, freed |
| result: 5xx otherwise, even after a status with `error`                                   | `ProviderFailed`: kept, resumable               |
| result: 422                                                                               | `RequestGone` (rejected): removed, counted      |
| result: 499                                                                               | `RequestGone` (cancelled): removed, counted     |
| result: 404 in FAL's `DetailError` shape, or any 404 after the status call's `NOT_FOUND`  | `RequestGone` (expired): removed, counted       |
| result: another 4xx except 401, 403, 408 and 429, after a status with `error`             | `RequestGone`: removed, counted                 |
| result: 401, 403, 429, or a 404 not in FAL's shape                                        | `ProviderFailed`: kept, resumable               |
| result: the read fails or times out                                                       | `ProviderFailed`: kept                          |
| status: 404 `{status: "NOT_FOUND"}`                                                       | read the result once, and decide as above       |
| status: any other failure                                                                 | `ProviderFailed`: kept                          |

Notes on some rows:

- **499:** FAL never cancels on its own, and this app never cancels. A cancelled request in progress may still have used GPU time: the cancel page says "the model app decides how to stop the work".
- **404:** the message adds "or `FAL_KEY` now belongs to another FAL account". FAL gives the same answer for a request that belongs to another account. Only FAL's own 404 shape counts, so a proxy answering 404 can't remove every saved request.
- **Status decoding:** `Status` decodes `status`, `queue_position?`, `error?` and `error_type?`, each nullable.
- **202:** the status call answers 202 while the request runs. A 202 is a 2xx, so `HttpClient.filterStatusOk` lets it through (`effect/dist/http/HttpClient.d.ts:457-463`).
- **Retries:** the reader still retries 408, 429 and 500 to 504 three times (`HttpClient.js:1342`). A model's 500 is retried before it's classified. That's harmless, just slower.

### 3. A new reason: `RequestGone`

`RequestGone` (code `provider`): the provider's request is over and can't be fetched any more, and it may have been billed. It isn't in `NOTHING_BILLED`.

`image generate` and `clip animate` catch it next to `RequestEnded`. They remove the request from `post.json` and settle the reservation instead of releasing it. Then they fail with the provider's fix, followed by their own resend command and its cost: "Then run `<again>` to send a new request: it pays again."

For every caught reason (`RequestEnded`, `RequestGone`, `ProviderFailed`), the use case keeps the provider's `fix` and `nextSteps` and adds its own command after them. Today it replaces them (`image-requests.ts:374-383`, `clip-animate.ts:330-337`), which would hide every new text.

Alternative: a `billed` field on `RequestEnded`. Rejected: every reader of that tag would have to check the field, and the ledger's set would no longer tell the whole story. The in-memory fakes call the new answer `"gone"`, because `"dropped"` already means a dropped connection there (`fakes.ts:60-64`).

### 4. An overall wait, and the queue position

`falQueue.result(request, schema, { waitAtMost })` repeats the status call with `Schedule.spaced(every).pipe(Schedule.upTo(waitAtMost))` and `while` running (`effect/dist/Schedule.d.ts:1070`, `:1212`). `Effect.repeat` with a schedule returns the last status (`Effect.d.ts:14522`), so nothing is interrupted and no `Ref` is needed. A last `IN_QUEUE` or `IN_PROGRESS` fails as `ProviderFailed`, naming the status and its queue position.

- **Limits:** `fal.ts` passes 15 minutes and `fal-video.ts` 30.
- **Testing:** `every` (1 second) is an internal option, so tests run with 10 ms and 100 ms against a fake that stays `IN_QUEUE`, on the real clock. A test clock would fire the 30-second check timeouts first (`HttpClient.js:466-474`).
- **Logging:** each change of `queue_position` is logged once, naming the request, because up to 3 requests are waited on at once.
- **Concurrency:** FAL holds requests over the account's concurrency limit in its queue and never rejects them, so the default `parallel` of 3 stays.

### 5. Paid audio is checked before it's returned

Paid audio is checked before it's returned, for ElevenLabs and Fish:

- **Refused:** an empty body, or a `content-type` of `application/json` or `text/*`. It fails as `ProviderFailed` with what came back, decoded as in §1. No file is written, and the cost stays counted.
- **Accepted:** any other type, including `application/octet-stream`. Neither provider documents the content type, so requiring `audio/*` could make every call pay and save nothing.

### 6. Fix texts (D4)

Each fix opens with its reason's sentence:

- `Refused`: "<Provider> refused the request, so nothing was counted."
- `ProviderFailed`: "<Provider> took this request on, so its cost stays counted." for a job already taken, else today's `UNKNOWN_FIX` opening.
- `RequestEnded`: today's `endedFix`.
- `RequestGone`: "Its cost stays counted."
- A free call: "ElevenLabs refused it."

The tables give only what comes after that sentence. `→ user` marks a `userStep`.

**FAL, sending**

| Answer | Then                                                                                                                                                                                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 401    | It didn't accept `FAL_KEY`: check it first. Running it again unchanged gets the same answer. → user                                                                                                                                                                       |
| 403    | `FAL_KEY` works, but FAL won't run this model for it: the account may be locked (its credits fell below FAL's threshold), past a spending limit, or the key may not be allowed this model. Tell the user to check fal.ai/dashboard/billing and the key's settings. → user |
| 404    | FAL has no model at `<endpoint>`: check the model's endpoint in config.json (`models list`).                                                                                                                                                                              |
| 413    | The request is over FAL's 64 MiB: send fewer or smaller reference pictures.                                                                                                                                                                                               |
| 429    | FAL's queue for this model is full: wait a few minutes, then run it again.                                                                                                                                                                                                |

**FAL, a request already taken**

| Outcome                 | Message                                                                                                                                         | Then                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rejected (422)          | FAL's model rejected request `<id>`: prompt: `<msg>` (content_policy_violation)                                                                 | FAL may bill a rejected request. `content_policy_violation`: its content checker refused the prompt or a picture, so rewrite the prompt (an image prompt needs the user's approval again). `no_media_generated`: the model made nothing for this prompt, so change it or reroll. Other types: check the input and the model's options in config.json. |
| Expired (404)           | FAL no longer has request `<id>`: it keeps a result 1 hour (6 minutes once it's 10 KB or more), or `FAL_KEY` now belongs to another FAL account | A new request pays again.                                                                                                                                                                                                                                                                                                                             |
| Cancelled (499)         | FAL request `<id>` was cancelled: `<detail>`                                                                                                    | Something outside shorts-studio cancelled it; FAL may have billed the work done.                                                                                                                                                                                                                                                                      |
| Ended (the model's 5xx) | FAL's model failed request `<id>`: `<detail>` (`<error_type>`)                                                                                  | today's `endedFix`                                                                                                                                                                                                                                                                                                                                    |
| Still waiting           | FAL request `<id>` is still IN_QUEUE after 15 minutes (place 4 in the queue)                                                                    | FAL runs only a few of an account's requests at once (2 on a new account) and queues the rest. Run it again within the hour: it keeps waiting for the same request without paying again. FAL keeps a finished result only that long.                                                                                                                  |
| 401, 403 while checking | as now                                                                                                                                          | today's `readFix` text, plus the 403 sentence above. → user                                                                                                                                                                                                                                                                                           |

Every resumable `ProviderFailed` on a FAL request says "within the hour", for the same reason.

**ElevenLabs** (paid and free calls share the table)

| `code ?? status`                                            | Then                                                                                                                                                                                           |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid_api_key`, `unauthorized`, other 401                | It didn't accept `ELEVENLABS_API_KEY`: check it first. → user                                                                                                                                  |
| `insufficient_permissions`, `missing_permissions`           | `ELEVENLABS_API_KEY` works, but it isn't allowed `<Text to Speech / Music / Voices>`. Tell the user to allow that on the key in ElevenLabs' API key settings, or use a key that has it. → user |
| `model_access_denied`                                       | This account can't use `<model>`: choose another (`models list`), or tell the user it needs a plan that has it.                                                                                |
| `feature_not_available`                                     | The account's plan doesn't include this; the Music API needs a paid plan. Tell the user. → user                                                                                                |
| `insufficient_credits`, `quota_exceeded`, 402               | The account is out of credits: tell the user to add credits or change plan. → user                                                                                                             |
| `voice_not_found`                                           | The voice isn't in this account: find it with `voice search`, then add it with `voice add`.                                                                                                    |
| `rate_limit_exceeded`                                       | It's limiting how often it's called: wait a minute, then run it again.                                                                                                                         |
| `concurrent_limit_exceeded`, `too_many_concurrent_requests` | The plan's requests at once are all in use: wait for the others to finish, or set `providers.elevenlabs.parallel` lower in config.json.                                                        |
| `system_busy`                                               | ElevenLabs is busy: try again in a few minutes.                                                                                                                                                |
| `daily_generation_limit_reached`                            | The account reached its daily generation limit: try again in 24 hours.                                                                                                                         |
| `bad_prompt`                                                | It refused the music prompt: rewrite it without artist, band or song names. ElevenLabs suggests: "`<prompt_suggestion>`".                                                                      |
- **Free calls with no answer:** "ElevenLabs didn't answer (`<why>`). It costs nothing: try again in a few minutes."
- **Request id:** every ElevenLabs message ends with `(request <request_id>)` when ElevenLabs gives one.

### 7. Fakes that the verify skill can steer

The standalone fakes answer each failure on cue. These cues are documented in each fake's header and covered by `scripts/fake-services.test.ts`.

**FAL fake**, cued by prompt markers, next to today's `[flagged]`:

| Marker        | Answer                                    |
| ------------- | ----------------------------------------- |
| `[ended]`     | a model's 500 after a status with `error` |
| `[rejected]`  | 422 `content_policy_violation`            |
| `[expired]`   | 404                                       |
| `[cancelled]` | 499                                       |
| `[queued]`    | `IN_QUEUE`, with the position falling     |

**ElevenLabs fake.** Square brackets are ElevenLabs' audio-tag syntax, so it never reads them from the speech text. Instead it is cued:

- by the voice id `fails-<code>` for speech;
- by a `fails-<code>` word in the music prompt;
- by a `search` of `fails-<code>` for voice search.

### 8. A result's media is saved before it's downloaded (D5)

FAL's queue keeps a result 1 hour, and its CDN keeps the media at least 7 days (FAQ). So the media address is worth saving the moment the result is read.

- **Ports:** `ImageMaker` and `ClipMaker` split `collect` in two:
  - `result(request)` waits for the request and reads its media: `{ url, flagged }` for an image, `{ url }` for a clip.
  - `download` fetches it: bytes for an image, a stream into `output` for a clip.
- **Schema:** the saved request gains an optional `media`, `{ url, flagged? }` on `Pending` and `{ url }` on `ClipRequest`, so older `post.json` files still decode. `pnpm schemas` regenerates the JSON schemas.
- **Use cases:**
  - Without `media`, a fetch calls `result`, writes `media` into `post.json`, then calls `download`.
  - With `media`, it calls `download` only.
- **Download failures:**
  - A 401, 403, 404 or 410 means the media is gone (downloads carry no key, so a refusal means it isn't public any more): `RequestGone`, removed, counted.
  - Anything else keeps the request: `ProviderFailed`, its fix pointing at the connection, never at the key a download never sends.
- **No key on downloads:** media downloads never carry the key, as now. So an edited `media.url` reaches a host it names, but sends nothing secret.

Alternative: a callback in `collect` that the provider calls between reading and downloading. Rejected: it hides a write to `post.json` inside a provider call.

## Risks / Trade-offs

- **ElevenLabs doesn't document the code for a call outside a key's scope.** Mitigation: handle both `insufficient_permissions` (documented, 403) and `missing_permissions` (reported in the field, 401), and show ElevenLabs' own message, which names the permission.
- **Some FAL models may not follow the documented error shape yet.** FAL says "some APIs are still being migrated". Mitigation: an unknown shape is never treated as the model's answer. It stays resumable unless the status reported an `error`, and the message shows its first 300 characters.
- **A result can expire while a request is still queued or running.** The wait cap can stop a run before FAL finishes, and FAL keeps the finished result only 1 hour. Mitigation: the fix says to resume within the hour. Once the result has been read, §8 removes this risk.
- **Keeping a 422 or 499 counted over-counts when FAL didn't bill it.** Mitigation: the caps read high, never low.

## Migration Plan

No data migration: `media` is an optional field. A request saved before this change that FAL no longer has is removed and counted on its next fetch; today it loops instead. Rollback: revert the commit.
