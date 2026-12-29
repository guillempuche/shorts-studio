# Design

## Context

Each image is an `attempt` line in `history.jsonl`, never changed once written. An offer's has `offered: true`. `world offer` finds a look already drawn by its input's hash (prompt, model, seed, world, pictures), whichever command drew it, and shows it at no cost. The pick looked only at `offered: true`, so it didn't know what was shown.

## Goals / Non-Goals

**Goals:** the pick takes what the user saw; each image counts and costs once, in every report, with no rule for it.

**Non-Goals:** changing what an offer draws or sends.

## Decisions

### Showing is a line of its own, not another attempt

A real run adds `{ type: "offer", at, attempt }` for each look it shows. The attempt says the rest, its world included (the world's name is part of the hash that found it). The user's verdict lands on the attempt that was paid for, so attempts, kept, cost per kept and archiving stay right without knowing about offers.

Rejected: recording the shown look as a copied attempt, with `offered: true` and `from: <this post>`. Reports skip copies, so cost counts once, but:

- the verdict lands on the copy, so the original stops counting as kept in `attempt report`, unless `keptIds` learns to follow copies;
- `post history` lists the picture twice, and calls one "copied from" the same post;
- both attempts name one file. If the opening is made again after the pick, `post archive` deletes the original's file as not kept, and with it the picture the user picked.

Each needs a special case. The line of its own needs none.

Rejected: a field in `post.json`. It would hold only one machine's showings after a conflict, while the history merges line by line and keeps both.

### Every look shown is recorded, not only the surprising ones

The line could be written only when the shown look isn't already its world's newest offer. But an offer also fetches a look paid for earlier in a world it isn't asked for, which becomes the newest without being shown. With every showing recorded, "last shown" is read, never guessed. It costs two or three short lines per run.

### One rule, read in one place

`lastOffers` gives each world's look: the one its latest `offer` line names, else its newest attempt with `offered: true`. The second part reads histories written before this change, and looks a run drew before it failed. Lines are ordered by time, as verdicts are, since a merge can put one machine's after the other's.

`offersOf` then leaves out a look that was flagged or drawn from an earlier prompt. The page and `post show` list that, and the pick refuses anything outside it. The order matters: filtering first would bring back an older look the user didn't see last.

### The run records what it returns

The looks are read once, under the images lock, then both recorded and returned, so the pictures in the answer are the ones recorded. An offer no longer looks at the opening's image apart from its attempts: only images from before posts kept a history have no attempt, and those were never made in a world, so none could match.

### While looks wait, a shown picture is only a look

A picture `image generate` drew and `world offer` showed would otherwise be on the page twice, with two decisions that do different things. While looks wait for a pick, the attempts to judge, the board and `attempt pick` leave those pictures to `world pick`, and `post history` says so; the board still shows the one the opening has now. After the pick, or when the prompt changes, it's an ordinary attempt again.

### The pick saves what was confirmed

The terminal asks before taking the lock. If the world's look changed meanwhile, the pick refuses instead of saving a picture the user didn't confirm.

### What a pick undoes is read from the post as it would be

A pick moves the post to the look's world (`inWorldOf`, which the pick itself uses) and gives the opening the look's picture. `pickEffects` asks two existing rules about that post: whether the script is still approved, and whether each image still fits (`imageWhy`), then follows the beats that carry on from one drawn again as `image generate` does (`madeAgainAfter`). So a look in the post's own world counts too when beats carry on from the opening, and the opening's own picture, offered again, undoes nothing.

It lives with images' share of the freshness, since only images know when a picture is out of date. `post show` reads it from there. World files aren't read.

## Risks / Trade-offs

- [A new world's reference pictures aren't approved yet, so they aren't counted: a picture the user picked in a world without any isn't named as made again, though it is when the new one has some.] → The next image run's dry run prices it before anything is paid.
- [Going back to an earlier look offers all its worlds again with one model.] → Free once drawn, and the description says to name the same worlds.

- [A look whose picture was deleted by hand stays listed until it's picked, then refused.] → Nothing in shorts-studio deletes it before a pick; the refusal leads to a priced dry run.

- [An older shorts-studio refuses a history with an `offer` line.] → Same as the lines for clips and voices before it; the changelog says to update every machine that shares posts.
- [Model A's look was fine, then model B's was flagged: the world can't be picked until it's offered again.] → Offering A again is free, and the refusal says what happened. Taking A's would give the user a look they weren't shown last.
