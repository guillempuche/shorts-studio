# Record a terminal decision only on what the user was asked about

Builds on: nothing

## Why

A decision in the terminal reads the post, asks the user to confirm, then records. An agent can change the post while the question is open: it renders the draft again, and the user's yes lands on a video they haven't seen. That approval then lets the draft be finished and posted. The review page already refuses this, since it sends the version it showed.

## What Changes

- **`post review` compares the draft before and after the question,** and records nothing when it was rendered again, or when the video on disk isn't the draft recorded, which it also checks before asking. A beat named in `--beat-notes` or `--animate` counts too: a mark on a beat cut again would later be paid for.
- **Several posts are all read before their one question.** Until now only the first was, so the others could change during the whole question, and their warnings came after the user's yes.
- **`carousel review` looks at the pictures on disk again** once the user has answered.
- **`attempt pick` refuses an image whose beat was cut again meanwhile,** and `attempt reject` answers from the post as it is after the question.
- **The refusal says it in the same words everywhere:** what changed while they were asked, that nothing was recorded, and to look at the new one and decide again.

Not part of this change: `script approve`, which has the same gap and whose file another change is editing; the review page's own checks; a draft rendered again, and recorded, before the command starts.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-interface`: what a decision in the terminal is recorded on, and when a batch asks.

## Impact

- Code: the operations `post-review`, `carousel-review`, `attempt` and `world-offer`, the manifest's `user-decisions.ts` and `post.ts`, and the CLI's batch question.
- `world pick` already refused a look offered meanwhile; its code changes from `conflict` to `stale`, with the same exit code.
- `post.json` doesn't change. Nothing costs more, and nothing lets an agent past the terminal check.
