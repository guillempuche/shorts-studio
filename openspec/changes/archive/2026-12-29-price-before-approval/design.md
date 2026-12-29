# Design

## Context

The approval is checked inside the planning that both the dry run and the real run use (`checkReady`, `checkScriptApproved`, the voices in `voicesFor`, the pictures in `checkWorldPictures` and `approvedPictureBytes`). A run without `--yes` runs the same dry run first, then `confirm.ts` decides from its result.

## Goals / Non-Goals

**Goals:** one price, worked out by the same code as the real run; the real run's checks untouched.

**Non-Goals:** a total for the whole video. Some of it can't be known before the approval, and the answer says which part.

## Decisions

### A dry run plans the post as approving it now would leave it

When planning a dry run fails with `needs-approval`, it plans once more on a copy of the post in memory, with what `script approve` would record now. The code that builds that record moves out of `script approve` into a function both use, so they can't differ. The copy lives inside one function that takes the planning and gives back only the plan, so nothing that writes can receive it. A real run never asks for it: its only planner checks the approval first.

The approval check is not simply skipped, because the price would be wrong: a beat's reference pictures come from the approval's record, so before it every image would be priced without them (`nano-banana-3` adds $0.005 per picture).

A post approved and unchanged is planned as today.

### A beat planned again mid-run is checked again

A beat that carries on from one made in the same run is planned once more when that image is there, on the post as it is then. `beat set` doesn't wait for the images' lock, so its prompt may have changed since the run checked the approval, and an unapproved prompt was sent and paid for. The run now checks the approval again before that second plan, and stops with `needs-approval`, keeping what it made. This was so before this change too, but "a real run always checks the approval" is this change's own rule.

### Only a dry run that was asked for gets past the approval

A run without `--yes` also runs a dry run, to show the estimate. If that one got past the approval, an unapproved post would answer `needs-confirmation`, "show the estimate, then run it with --yes", and the agent would ask for the wrong yes. So `RunMode` marks a dry run the caller asked for, and only that one may price a post before its approval. One function in `confirm.ts` builds the mode for the CLI and MCP. A caller that leaves the mark out refuses as today, and a real run always checks for itself.

### What the dry run answers

`waitsFor` says why the real run would be refused now: `approval` or `prompts`, with the refusal's message. The next steps are the post's own (`post show`'s), or the refusal's approval step when the post looks approved but a voice or a reference picture changed since. Never the paid run, and never the free fetch of saved requests, which needs the approval too.

What can go wrong, and what it says:

| The post                                               | The dry run                                                                                                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Beats without a prompt                                 | Counts them, since an image costs the same whatever it shows: they get a stand-in prompt on the copy, so a beat that carries on counts its extra picture. Waits for the prompts |
| A storyteller's look not picked                        | Prices it as it is, and says the look may change it                                                                                                                             |
| A plan of images that fails while a paid request waits | Names what's in the way and asks for the approval, so no fix points at the fetch                                                                                                |
| No beats yet                                           | Fails with `not-found` as today, and gives the price of one image                                                                                                               |
| No script yet, but beats                               | Prices the images. The next step is the script                                                                                                                                  |
| Beats from earlier audio                               | Prices the beats as they are. The next step cuts them again                                                                                                                     |
| Changed since its approval                             | Prices it as it is now, and says what changed                                                                                                                                   |
| A missing key                                          | Prices it. The user's first step is the key, then the approval                                                                                                                  |
| A cap in the way                                       | Prices it, and says it doesn't fit. The user's first step is the cap, so they know before they approve                                                                          |
| A setting that can't be used                           | Prices it, and says the real run can't go ahead. The user fixes it first                                                                                                        |
| A world that can't be read                             | Fails as today, with its repair: its model sets the price                                                                                                                       |
| A character without pictures                           | Fails as `script approve` would, with `character add`                                                                                                                           |
| A voice the brand doesn't have, or in another language | Fails as today, now before the user approves instead of after                                                                                                                   |
| `script.md` edited by hand                             | Fails as today: the saved script is what gets approved                                                                                                                          |

### Five commands say the price by themselves

`post show`, `script set`, `beat set`, `post fork` and `review wait` are where the approval becomes the next step. The last two came in review: a fork starts at the approval, and an agent waiting on the review page learns there that the script needs it again. Neither is a refusal, nor part of the page's signed batch. `world offer` leads to `post show` instead of the approval, since the look they pick can change the price. When the approval is next, they ask the `PostPrices` service, which the app builds from the images', voice's and music's own planning, as with a post's status. It holds plain values, since the manifest may not import the ledger: the amount, one line per thing priced ("10 pictures with nano-banana-3"), what comes later and its unit price (transcription, music under a voice, the looks to draw, the pictures), and whether it could be paid now. It calls no provider, and never asks for a post's next steps. Anything that goes wrong, a thrown error too, becomes a problem in place of the price; only a thrown error is logged.

An edit of the script that leaves the voice-over's words alone, such as a new `music:` line, keeps the audio and its beats, so the images are still counted. An image the safety checker flagged counts as one more to pay for later, since it needs a new prompt or seed.

The price also says what to do before the approval, as steps in front of it. When it couldn't be paid now, they are the ones a dry run gives: the key, the cap or the setting. When it can't be worked out, they are the fix's own steps, or its words when it has none: approving first would be wasted, since the fix may change the script. When the approval is itself the fix, as for an image paid for and not fetched, nothing comes before it. The caps are checked for all that's left to pay for now, which takes several runs, so the reason doesn't call it one.

The note is written to be said aloud: sentences, the price of what's known, then "Not in that yet". It says why the price comes again before each payment: the story may have changed.

Tying it to the approval step also says when there's no price: a finished, posted or archived post, a missing brand, and a storyteller whose opening still waits for a look, which can change the model and gives the opening its image. A fork, or a post whose opening has an image already, has no look left to pick, so it gets its price. A storyteller's script for an AI voice comes before any look: it gets the voice's price and one image's, saying the look may change that one.

Rejected: the price in every command's next steps. It would run in dozens of commands, show in refusals, and run in the review page's signed batches, where an error undoes the whole batch. Also rejected: a dry-run step before the approval step. The agent would have to run it and pass it on, `post show`'s first step would stop being the user's, and it would come back every time, since nothing records that it ran.

### A story not recorded yet gets no guessed number of images

The number of images follows the beats, which are cut from the recording. Our pacing numbers give 10 to 20 for 30 s, and a test story of 105 words got 10, so a range would be wide and often wrong. The answer gives the voice's price, the price of one image, and when the rest is known. Images need their own approval of the prompts anyway, and the exact price shows there.

### Approving isn't a yes to spending

After the approval the next step is still the dry run, then the paid run with `--yes` once the user has seen the estimate. The user may hear the same price twice. That's kept: the approval is about the story, and the post may have changed in between.

## Risks / Trade-offs

- [The post changes after the price was said] → The dry run after the approval prices it again, and `--yes` still waits for it.
- [Planning runs in five more commands] → Only while the approval is the next step, and it reads the same files `post show` already reads.
- [An agent takes the price for permission] → Before the approval a real run refuses. After it, the next step is the dry run again, and the `yes` field of the three commands that wait for the approval says an earlier estimate doesn't count. `world offer` and `world sample` don't say it: they're paid before the approval, so their estimate does count. Code doesn't tie a `yes` to an estimate, today or after this change.
