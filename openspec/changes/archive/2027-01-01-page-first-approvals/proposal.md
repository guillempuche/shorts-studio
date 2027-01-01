# Send every decision to the review page first

Builds on: nothing

## Why

Most people use shorts-studio only by chatting with an agent, and many have no terminal. The review page takes their decisions with Touch ID, the Mac's password or a passkey, but almost every next step still gives them a terminal command: to approve a script, review a draft or review slides. The server's instructions tell the agent to hand that command over whole, so they get stuck at the first approval. Only approving a script again names the page.

## What Changes

- **The page comes first.** When an answer or a refusal asks for a script's approval, a draft's review, a slide review or a look's pick, its first step is the agent's `review_serve` for that post. The user's terminal command follows as the other way.
- **Only where the page can take it.** It needs something to confirm with: a passkey, or this Mac asking its owner. Otherwise, and over SSH, the steps name only the terminal, as today.
- **A step says which decision it asks for,** as data (`decision`). The price and the words about approving then go only with a script's approval. Recognising `review_serve` by its text would put them on draft reviews too.
- **The agent hears of the decision.** `review_serve` answers with its next step, `review_wait`, and the `since` to wait from, so a decision made before the wait starts isn't missed. Beside it goes `post_show`, for a decision made in the terminal, which no wait hears of. A wait that runs out gives the same two steps.
- **A `script.md` edited by hand is saved first.** Neither the page nor the terminal approves a text that isn't the saved one, so the step that saves it goes before the approval.
- **`post history` says how to pick another image** on the page first. Clips, voice-overs and music stay in the terminal, since the page doesn't take them.
- **The server's instructions, the skills and the docs** say the same.

Not part of this change:

- What the page shows, what it records, or who may decide.
- What `script approve` checks before it records, which PR 116 settled. Only the steps of its refusal for an unsaved `script.md` change here.
- The refusal of a decision command that an agent runs in its own shell. It stays as it is, the terminal first and then the page, since there the command can't tell whether the page has that decision to offer.
- Marking a beat for an AI clip (`post review --animate`) and changing the captions of an approved draft. The page has no way to do either, so both stay in the terminal.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: the steps that ask for a decision, their data, where the price goes, and the server's instructions.
- `review-decisions`: what follows `review_serve` and a wait that ran out.
- `spend-budget`: the first step of a dry run and a refusal before the approval.
- `midjourney-handoff`: the step after an import when the script changed.

## Impact

- Code: `packages/kernel` (the step's shape, the SSH check), `packages/manifest/src/application/user-decisions.ts`, the steps in `packages/usecases` (`operations/post.ts`, `carousel-steps.ts`, the refusals of images and audio, `world-offer.ts`, `post-history.ts`, `review.ts`), `apps/cli/src/review-serve.ts`, `apps/mcp/src/mcp.ts`, and three skills.
- `nextSteps` gains one optional field, and `review_serve` gains `since`, `next` and `nextSteps`. `post.json`, the settings and the review page's contract don't change.
- Nothing costs more. No tool records a decision, before or after.
