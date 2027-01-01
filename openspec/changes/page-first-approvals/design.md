# Design

## Context

The page takes six decisions (`PAGE_DECISIONS` in `user-decisions.ts`). Their steps are built in pure functions (`nextStepsOf`, `carouselStepsOf`), which can't ask whether the page can confirm, and in refusals. Only `askToApproveAgain` asks (`pageRouteOpen`) and names the page.

`isScriptApproval` recognises an approval by its command's text, or by any `review_serve` for the post. It decides where the price goes, where a broken world's fix goes, and what `world offer` and a failed price leave out.

Walked over MCP in the sandbox on 2027-01-01: `script_set`, `post_show` and `image_generate` with `dryRun` all end at the user's terminal command, though `review_serve` then says one decision waits. Neither `review_serve` nor a `pending` `review_wait` gives a next step.

`review_wait` ends only on what the page records: a decision made in the terminal writes no event.

## Goals / Non-Goals

**Goals:** one place that knows which decisions the page takes and when; no check of the Mac on a command whose answer asks for no decision; the same words in steps, instructions and skills.

**Non-Goals:** knowing whether a browser tab is open, and changing what the page lists.

## Decisions

### 1. The step carries its decision

`NextStep` gains an optional `decision`: the decision's command, such as `script approve`. The kernel keeps it as text, since it knows no decisions. The manifest's builder takes the `UserDecision` type, made from `PAGE_DECISIONS`, so a wrong name doesn't compile. `isScriptApproval(step)` becomes `step.decision === "script approve"`, and its slug goes: all its callers look at one post's steps.

In `review-page/apply.ts`, the map from the page's choices to commands is checked against the same type. The page's contract (`packages/review-contract`, merged in PR 111) stays as it is.

Not chosen: telling approvals from reviews by the note's words, which breaks at the next rewording.

### 2. Steps are built for the terminal, then the page goes in front

The pure functions keep building one user step, now with its `decision`. `pageFirst(ctx, post, steps)` in `user-decisions.ts` then replaces each step that has one by two: the agent's `review_serve`, and the user's command marked `or`. Both carry the decision. `nextOf` and `nextOfFresh` call it last, so every command that returns a post's next steps gets it.

It asks the Mac only when some step has a decision, because that check starts a program. Today only a yes is kept for a minute, and a no is asked again each time, for up to 10 seconds. Pricing a post builds refusals that are thrown away, so one `post show` could ask more than once. Everyone who asks meanwhile now shares one check, and a no is kept for ten seconds, long enough for one command, and short for someone who has just set a login password.

Not chosen: a `pageConfirms` field in the post's status. It would run the check on every command, and for every post of a batch.

Not chosen: one wrapper around every operation. It could change `nextSteps`, but not the sentence in `fix` that says the same.

The review page shows a post's `next` as text. It asks for the steps without the page in front, since its reader is already there.

### 3. When the page can take it

|                                                  | Page first                                                | Terminal only                                                                   |
| ------------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Can it confirm?                                  | a passkey is enrolled, or this Mac can ask its owner      | neither, or `review.pageDecisions` is off                                       |
| Over SSH                                         | never                                                     | always, also with a passkey: the address is `localhost` on the machine far away |
| Script, first approval                           | at any stage, archived aside: the page lists it           |                                                                                 |
| Script again, after a picture or a voice changed | until the video is final                                  | once it's final: the page asks nothing more                                     |
| Draft review                                     | until the video is final                                  | once it's final                                                                 |
| Slide review                                     | at any stage, also beside a final video                   |                                                                                 |
| A look's pick                                    | while no look was picked                                  | a later pick: the page lists none                                               |
| Another image (`attempt pick`)                   | in `post history`, while the page lists one nobody judged | clips, voice-overs, music, images judged before                                 |

The page also lists, but refuses to approve, a script whose `script.md` was edited since it was saved, and `script approve` refuses it too. So while the two differ, `nextOf` and the refusals put the `script_set` step that saves it in front, as `audio voice` already does, and a step that's there already isn't repeated. The comparison is one function in the manifest (`scriptTextOf`), which the page's list, `audio voice` and `script approve` read too.

A post with no script has nothing to approve, on the page or in the terminal. Its runs used to name `script approve`; now their only step is to save a script.

The SSH rule is new for a passkey. `OwnerPrompt` gains `overSsh`, which the page's own rules don't read: who forwards the port can still open the page and confirm.

### 4. Every place that builds such a step

| Place                                                                                             | Today                                                 | After                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `post.ts` `stepsBeforeDraft`, both approvals                                                      | terminal                                              | page, then terminal, through `nextOf`                                                                                                                                                                                                                                                                  |
| `post.ts` `reviewSteps`                                                                           | "watch the file", then terminal                       | one step through `nextOf`; the file to watch is in the terminal's note                                                                                                                                                                                                                                 |
| `post.ts` `refuseUnapproved` (`capcut export`, `post finalize`, `post publish`)                   | terminal                                              | the same steps, and a `fix` that says so                                                                                                                                                                                                                                                               |
| `post.ts` `pickLookStep`, `world-offer.ts`                                                        | a user step that mentions the page in words           | page, then terminal. `world offer` drops a repeated pick by its `decision`, no longer by its command: every page step of a post has the same one, so the slides' step would go instead                                                                                                                 |
| `attempt.ts`, a look given to `attempt pick`                                                      | the page in words, also once a look was picked        | the page only while none was picked                                                                                                                                                                                                                                                                    |
| `carousel-steps.ts` `reviewStep`                                                                  | terminal                                              | through `nextOf`, one pair per platform                                                                                                                                                                                                                                                                |
| `approvalBeforePaying` (`image generate`, `audio voice`, `audio music`), `approvalBeforeFetching` | terminal                                              | page, then terminal, in step and `fix`                                                                                                                                                                                                                                                                 |
| `image-export.ts` `refuseUnapproved`                                                              | its own copy of the words                             | the shared helper                                                                                                                                                                                                                                                                                      |
| `audio-voice.ts`, `script.md` edited by hand                                                      | save it, then terminal                                | save it, then page, then terminal                                                                                                                                                                                                                                                                      |
| `askToApproveAgain`                                                                               | page, then terminal                                   | the same, on the shared helper                                                                                                                                                                                                                                                                         |
| `post-history.ts` `pick`                                                                          | a command                                             | the command stays, and `pickSteps` gives the page first. Which images wait for a judgement is worked out in the review context, which `post history` can't import, so that rule moves to the manifest beside `isLook`, and both read it. An archived post, or one with keys no field takes, gives none |
| `image.ts`, two refusals about tries                                                              | "picks one with attempt pick"                         | "picks one, as pickSteps in post history say"                                                                                                                                                                                                                                                          |
| `length-warnings.ts` `shortenApprovedScript`                                                      | `script approve` by the user, before anything changed | no command: ask whether to shorten it. Approving comes up as a step once it's saved                                                                                                                                                                                                                    |

Left in the terminal, on purpose:

- `requireUser`, `changedWhileAsked` and the `stale` refusals of `post review` and `carousel review`. Whoever reads those ran the command in a shell, and the page words its own refusals. `requireUser`'s fix already ends with the page. It stays second because that check runs before the post is read, so it can't tell whether the page has that decision to offer: a draft decided before isn't on it. Over MCP nobody meets it.
- `world pick`'s own refusal that names another look (`pickInstead`), for the same reason.
- `clip animate` on a beat nobody marked: the page has no way to mark one.
- `caption fix` on an approved draft: the server takes a caption's edit, but the page has nowhere to make it. `make-shorts` says it has, so that claim goes.
- The line `image import` prints for an image placed beside the beat's own: it's only in the CLI's text, for someone at a terminal.
- `post-names.ts`, a decision typed with a short name.
- The page's own fallback commands (`view.ts`, the page's `model.ts`).

### 5. What the steps say

For a script, on a Mac:

```json
[
  {
    "by": "agent",
    "decision": "script approve",
    "tool": "review_serve",
    "args": { "post": "…" },
    "cli": "review serve --post …",
    "note": "send the user its address: there they read the script and its pictures, and approve it. It's their decision, never yours. First tell them the price: …"
  },
  {
    "by": "user",
    "or": true,
    "decision": "script approve",
    "cli": "shorts-studio script approve --post …",
    "note": "in their own terminal, if they'd rather"
  }
]
```

An approval again keeps today's words: the card shows what changed, and they open it if it's folded, since it's there even when the page says nothing waits.

What changed since the last approval goes in the first note, and so does the price. The second repeats neither the price nor that approving spends nothing, which today go on both.

For a draft: "there the draft plays beside its beats, and they approve it, ask for fixes or reject it". For slides, the platform's name. For a look: "there the looks are side by side, and they pick one", with what a pick undoes.

Where the page can't take it, the one step is today's, with its price.

### 6. What follows the address

`review_serve` now refuses a post that doesn't exist, such as a pasted link, as `review_wait` does: it used to serve an empty page, and the agent would wait there for nothing.

`review_serve` answers with `since`, read before the page opens, and with two next steps. The first is `review_wait` with that `since` and the post, or the day, that was served. Several posts, or a stage, give only `since`, as `review_wait` takes one post. Its note: "send the user the address first. This waits while they decide on the page, and misses nothing they recorded since its address was given. If they only see your messages once your turn ends, end it instead."

The second, marked `or`, is `post_show` (`post_list` when it isn't one post): "once they write that they've decided, on the page or in their own terminal". Without it, someone who takes the terminal's way leaves the agent waiting for good. It also covers a decision made on an open page just before `review_serve` was called again.

A `pending` wait gives the same two steps with its own `since`. A `submitted` one gives each post's own next steps, as now. At its top it repeats them when it waited for one post, and gives `review_wait` again for the others when it waited for several. In a shell, the text of both commands ends with that step.

Without `since`, a wait counts from when it starts, so a user quicker than the agent's next call would be missed.

### 7. The instructions, the skills and the docs

The server's instructions say: deciding is the user's and no tool does it; on a `review_serve` step, call it, send its address and follow its next step; a step marked `or` is another way to do the one before, so offer the first. They stay under the 4,096 characters Claude Code reads.

`make-shorts` (steps 7 and 10, slides, and the rules on `needs-approval`) and `storyteller` (picking a look, "that one") put the page first and the terminal second, and say to follow `review_serve`'s step instead of describing the wait themselves. `README.md`, `docs/architecture.md` and `docs/getting-started.md` still say that only a terminal approves or that the page never decides, so they're corrected.

## Meeting points with other work

- **`script-approve-seen`** is merged (PR 116). `script approve` refuses a script whose file isn't the saved text, as the page does, so there is one check of that for all: `scriptTextOf`, which tells an edited file from one that can't be read. The refusal's steps are those of any approval, with the page first. Its words stay its own, since the person at the terminal reads them. Its `stale` refusals after a change stay in the terminal, as those of `post review` do.
- **`review-contract`** is merged. Nothing here changes what the page and its server say to each other.
- **PRs 113 and 114** (final videos, flagged images) are merged too, and change nothing this one reads or words.

## Risks / Trade-offs

- **A command that asks for a decision waits for the Mac's check** → only then, once per CLI run. It gives up after 10 seconds, as today, and the steps then name the terminal.
- **Someone who works in a terminal sees the page first in `next`** → their command is in the same line, after "or".
- **Saving a hand edit before asking** keeps the user's own text, and they read it on the page before they approve.
- **Two platforms' slides give two pairs for one page** → `review_serve` gives the same address twice. The first wait answers with what's left.
- **A new place builds a decision step and forgets the page** → the test helper that checks every step fails on a decision's command, or a `review_serve`, without its `decision`.
