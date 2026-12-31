# Design

## Context

`requireUser` checks that a person is at the terminal, the command checks its input, and `confirmByUser` asks. The write then happens under the post's lock, which isn't held while the question is open: a person can take minutes, and a render would have to wait for them.

## Decisions

- **Each command keeps what it read before asking and compares under the lock.** `world pick` already did. The page runs the same commands while it holds the posts' locks, so there the two reads of a post are always the same. Its video isn't: a render replaces `draft.mp4` under `render.lock` alone. That's safe, since the review then refuses it and the page puts the whole batch back.
- **Only what the decision is about counts.** For a draft, its hash; for numbered beats, the frames they're cut at; for slides, the render's id and its pictures' hashes; for an image attempt, its beat's frames. A note, the copy or another beat changes nothing.
- **The draft's video has to be the one recorded,** before the question and again under the lock. A render puts its video in place a moment before it records it, and one killed in between never does; comparing the file only with itself would approve that video as the old draft. The way out is `draft render --force`, since a plain render can take the old record for up to date and skip. A missing file still passes: it can't be another video.
- **An attempt's id names one file for good,** so a pick stands when another image arrived meanwhile: that one stays in the history, still to judge. The page refuses this, because it shows the two side by side and the user chose between them.
- **A batch asks once every post has reached its question, or failed.** Each has then read its own draft, and its own check does the rest. Then they go one at a time, in the order selected: a post asks or records only once the one before has its outcome. An interrupted post has none, so Ctrl-C can't open another question. Not chosen: a version each operation gives before it runs. It needs a new field on operations and on the run, and the warnings would still come after the question.
- **What can be refused before asking is.** A post with no draft, a video that isn't the recorded draft and a beat that doesn't exist fail first, so nobody confirms something that can't be recorded.

## Risks

- A batch over many posts reads them all before the first question. Reading a post takes milliseconds.
- `script approve` keeps the gap until its own change. Its batch already waits for every post, so that change only has to read before it asks.
- The question doesn't say which draft it means, so someone who watched an older one before running the command isn't told.
