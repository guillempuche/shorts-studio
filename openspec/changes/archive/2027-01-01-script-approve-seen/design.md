# Design

## Context

`post review` reads the post, asks, and compares under the post's lock. `script approve` asked inside `requireUser`, before it read anything. The review page sends back a version of everything a script's approval covers (`scriptVersionOf`), and refuses a choice made on another version.

## Decisions

- **One version decides, in the terminal and on the page.** `scriptVersionOf` moves from `review-page/inbox.ts` to `operations/script.ts`, beside `scriptApprovedNow`, which records the same things. It can't be imported from where it was: `inbox.ts` imports `script.ts`, and that cycle stops the program at start.
- **The order under the lock: work out the approval, compare the version, record the approval worked out.** `character add` takes the character's lock, not the post's. In the other order, a picture added between the two would be approved unseen.
- **The refusal names what changed by comparing two approvals:** the one the user was asked about, and the one that would be recorded now. The stored approval won't do. On a first approval there is none, and later it also differs by changes made before the question. The names only explain; the version decides.
- **The brand is read again under the lock,** with `contextForPage`, as the page does. A voice changed in `brand.json` or a profile is then noticed. Without it the old voice would be recorded, and the voice-over would refuse right after the user heard "approved".
- **The hook counts,** though a new hook alone doesn't undo an approval. It's part of what the user read, and the page refuses it too.
- **The file is checked twice,** as `post review` checks its video. The first check isn't under the post's lock, so a `script set` can land between reading the post and its file; the refusal therefore doesn't claim that someone edited it.
- **`script set` saves the text and its record together,** through `updatePost`'s `files`, as `draft render` and `post finalize` do. It used to write the file first and without the lock, so a busy lock or a full disk left the new text under the old record, and the old approval still counted.
- **The question to the user is an Effect** (`RunContext.confirmDecision`), as `ownerPrompt.ask` beside it is. Stopping the run closes the dialog, or stops reading the typed `yes`.
- **In a batch, each post's `Deferred` ends with the post's own `Exit`.** A post stopped by Ctrl-C then stops those waiting for it, so none opens another question. Letting the next post go on any ending doesn't work, tried: Effect interrupts the posts one after another, so the first one's ending woke the second in time to ask.

## Risks

- The page runs the same command while it holds the posts' locks, so both reads of a post match there. A picture or brand file changed in that moment is refused, and the page puts the whole batch back.
- A voice-over that finishes while an approval _again_ is open counts as a change, so the user is asked once more. The page does the same.
- The question doesn't show the script, so someone who read an older one before running the command isn't told.
