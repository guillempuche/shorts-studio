# Tasks

## 1. The step and the page's rules

- [x] 1.1 Add `decision` to `NextStep` and the `UserDecision` type, build decision steps with it, and make `isScriptApproval` read it; check `apply.ts`'s map against the type. Verify `steps.test.ts`, `user-decisions.test.ts`, and that `expectValidStep` fails on a decision's command without its `decision`
- [x] 1.2 Add `overSsh` to `OwnerPrompt`, close the page's route over SSH, also with a passkey, and keep a no for ten seconds. Verify `owner-prompt.test.ts` and `user-decisions.test.ts`, counting the checks of one `post show` on a Mac that says no
- [x] 1.3 Add `pageFirst` and the helper for refusals, and move `askToApproveAgain` onto them. Verify one test per row of the design's table 3, `page-first.test.ts` comparing the steps with what the page lists, and that no check of the Mac runs when no step has a decision

## 2. Every place that asks

- [x] 2.1 Compare `script.md` with the saved text in the manifest, and put the step that saves it before the approval, once; give `script approve`'s own refusal the same steps. Verify `user-decisions.test.ts`, `page-first.test.ts` and `script.test.ts`
- [x] 2.2 Call `pageFirst` from `nextOf` and `nextOfFresh`, leave it out of the page's own `next`, and say the price once. Verify `post.test.ts`, `post-price.test.ts`, `view.test.ts`, `carousel-render.test.ts` and `loop.test.ts`
- [x] 2.3 Use it in the refusals of images, audio, `image export` and the steps after the draft. Verify `image.test.ts`, `audio-voice.test.ts`, `before-approval.test.ts`, `image-export.test.ts` and `lifecycle.test.ts`, each with a Mac that can ask and with none
- [x] 2.4 Use it for the looks, dropping a repeated pick by its decision. Verify `world-offer.test.ts`, with slides waiting on the same post
- [x] 2.5 Move the rule for images nobody judged to the manifest and add `pickSteps` to `post history`. Verify `inbox.test.ts` unchanged and `attempt.test.ts`
- [x] 2.6 Drop the command from `shortenApprovedScript`. Verify `script.test.ts` and `audio-voice.test.ts`

## 3. After the address

- [x] 3.1 Refuse a post that doesn't exist, and give `since` and the two steps from `review_serve` and from a wait that ran out, and the wait for the others after one of several posts. Verify `review-serve.test.ts` and `review.test.ts`, with a decision submitted between the two calls, and one made in the terminal during a wait

## 4. What agents read

- [x] 4.1 Say it in the server's instructions. Verify `mcp.test.ts`, with their length under 4,096 characters
- [x] 4.2 Put the page first in `make-shorts` and `storyteller`, drop the claim that the page edits captions, run `pnpm skills:sync`, and correct `README.md`, `docs/architecture.md` and `docs/getting-started.md`. Verify `pnpm check` and `pnpm check-links`
- [x] 4.3 Write `changelog/page-first-approvals.md`. Verify `pnpm check`

## 5. The whole change

- [x] 5.1 Walk each decision over MCP with only the tools: in the sandbox, where only the terminal is named, and in memory on a context whose Mac says it can ask and is never asked. Follow every step, wrong inputs included, and write down what couldn't be walked
- [x] 5.2 Give two fresh agents only the tools' answers and a person who has no terminal, and see whether they send the address and wait. Verify by reading what they'd say
- [x] 5.3 Review the diff with REVIEW.md and for Effect v4 idiom, then run `pnpm check`, `pnpm check-types`, `pnpm check-links`, `openspec validate --all --strict` and the tests of the folders touched
