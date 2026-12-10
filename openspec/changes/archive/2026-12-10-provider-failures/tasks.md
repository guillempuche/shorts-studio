# Tasks

## 1. Shared failure model

- [x] 1.1 `env.ts` classifies an HTTP failure into `NotSent`, `Answered` (with the provider's decoded `Said`) or `NoAnswer`, reads an error body within 10 seconds, builds the reason from the reply and the call's kind (design §1 table, 408 and 499 never `Refused`), and keeps each reason's opening sentence in one place; `providerFailure`, `readFailure` and `explain` become wrappers with today's texts; verify `env.test.ts` and `together.test.ts` pass unchanged, plus new cases for a free call, a 408, and a stalled error body
- [x] 1.2 Add `RequestGone` to `packages/domain/src/errors.ts` (code `provider`, out of `NOTHING_BILLED`); update the reasons and the billing paragraph in `docs/architecture.md`; verify `pnpm check-types` and a ledger test that `releaseIfNothingBilled` keeps it counted

## 2. Saved media and the ports (D5)

- [x] 2.1 Add optional `media` to `Pending` (`{ url, flagged? }`) and `ClipRequest` (`{ url }`), run `pnpm schemas`; verify an old `post.json` without `media` still decodes (post schema test)
- [x] 2.2 Split `ImageMaker.collect` and `ClipMaker.collect` into `result` and `download` in `ports.ts` (documenting `RequestEnded` and `RequestGone`), the contracts (`image-maker.contract.ts`, `clip-maker.contract.ts`), the in-memory fakes (`fakes.ts`, `clip-maker.ts`, with a `"gone"` answer) and `fakes.test.ts`; verify the contracts run for the fakes

## 3. FAL

- [x] 3.1 `fal-errors.ts` decodes FAL's error body with Schema (text or `{loc, msg, type}` list, `error_type`, `type`, the `X-Fal-Error-Type` header, FAL's `NOT_FOUND` and `DetailError` 404 shapes) into words without the echoed input, says whether it's the model's answer, and maps codes to the rest of the fix (design §6); verify unit tests on each documented body and on an unknown one
- [x] 3.2 Make the fake FAL answer like FAL: 202 while queued with a falling `queue_position`, `COMPLETED` with `error`/`error_type`, result errors 422/499/500/504 in their documented bodies, 404 after expiry, a CDN 404, submit refusals 401/403/404/429 with `DetailError` bodies; replace `finalStatus` and `submitStatus: 422` in `fal.test.ts:43` and `fal-video.test.ts:40`; standalone, steer it with prompt markers `[ended]`, `[rejected]`, `[expired]`, `[cancelled]`, `[queued]`, documented in its header and `scripts/verify-flows.ts`; verify `scripts/fake-services.test.ts` covers each marker
- [x] 3.3 `fal-queue.ts` decodes the full status, decides each outcome by design §2 (a status 404 reads the result once), bounds the wait with `Schedule.upTo` (15 min images, 30 min clips, `every` internal), fails a last `IN_QUEUE`/`IN_PROGRESS` resumable with its queue position, logs each position change with the request id; `fal.ts` and `fal-video.ts` implement `result` and `download` (a 200 without media is `RequestGone`, a media 404 or 410 is `RequestGone`); verify `fal.test.ts` and `fal-video.test.ts`, one case per design §2 row, the wait cap with 10 ms / 100 ms, a 429 fix that says "a few minutes" (`fal.test.ts:293`), and the contracts for FAL

## 4. Use cases

- [x] 4.1 `image generate` and `clip animate` save `media` before downloading and download from it when present; on `RequestGone` remove the request and settle; on `RequestEnded` remove and release; on every caught reason keep the provider's `fix` and `nextSteps` and add their own command; verify use case tests: ledger entries `reserve, settle` (not `release`) for gone, the next dry run prices a new image or clip, a resume after the result expired downloads from the saved media without reserving, a 403 while checking keeps the provider's user step

## 5. ElevenLabs and Fish

- [x] 5.1 `elevenlabs-errors.ts` decodes `detail.{type, code, status, message, request_id, param, data.prompt_suggestion}`, the 422 list and a plain string, and maps `code ?? status` to the rest of the fix, naming the permission per endpoint, with user steps; verify unit tests for 401, 403 `insufficient_permissions`, 401 `missing_permissions`, 402, each 429 code, a 503 `system_busy` (cost stays counted), `voice_not_found`, `bad_prompt` with and without a suggestion, a 422 list, and a missing `request_id`
- [x] 5.2 Paid ElevenLabs and Fish audio fails without returning bytes when empty or JSON or text; voice search and voice add (and Fish's search) use the free wording; `verified_languages` and `is_added_by_user` accept null; verify `elevenlabs.test.ts` and `fish.test.ts` with a JSON 200, an empty 200, an `application/octet-stream` 200 (accepted), null search fields, a free call's refusal, and the `audio-maker` contract
- [x] 5.3 Make the fake ElevenLabs answer documented error bodies, cued by voice id `fails-<code>`, a `fails-<code>` word in the music prompt, or a `search` of `fails-<code>`, documented in its header and `scripts/verify-flows.ts`; verify `scripts/fake-services.test.ts`

## 6. Docs and the whole change

- [x] 6.1 Update `docs/providers.md` (what each failure means for the cost and the saved request, FAL's result and media lifetimes, the wait limits, ElevenLabs key permissions and the paid-only Music API), `ports.ts` docs and `CHANGELOG.md`; verify `pnpm check-links`
- [x] 6.2 Walk each failure against the standalone fakes with the verify skill (CLI and MCP; the wait cap through the in-memory test, or as queued → log line → Ctrl-C → resume) and write the PR's `## Verification`; verify `pnpm check && pnpm check-types && pnpm test && pnpm check-links` and `openspec validate --all --strict`

## Workflow follow-up

- Archive the change on main after the PR merges.
