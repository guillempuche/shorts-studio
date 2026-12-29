# Modes for the people who make the videos

Builds on: signed-review, review-page-layout

## Why

shorts-studio speaks one language to everyone: story moments, motion types, worlds, models, seeds. That suits someone who posts every day and knows what a hook is, but more and more users only talk to an agent and have never edited a video or a sound. They can't say what they want in those words; they can say "that one" or "too slow". Others don't post at all and only want to try looks. One fixed loop serves neither of them.

## What Changes

- **Three modes,** chosen per person in `config.json` and overridable per post with `post create --mode`, kept in `post.json` like the post's brand:
  - **Storyteller:** never edited a video. Decides by picking from a few options and by reacting in plain words. The draft is the finished video.
  - **Creator:** posts often for a brand. Today's daily loop: approve the draft, then covers, copy, carousel, outbox and stats.
  - **Explorer:** plays with looks and models. Compares grids; may never publish.
- **A mode is a preset, never a switch for the rules.** It sets the words shown, where options are offered, and what the agent is told to do next. Approval, spending caps, `--dry-run` and the reserved, resumable paid calls stay the same in every mode.
- **Words by mode:** `post show`'s next step and the review page use plain words in Storyteller ("opening", "slow zoom in") and the CLI's own words elsewhere. The settings themselves don't change.
- **Storyteller, the first slice:**
  - **A beat board** on the review page: per beat, in plain words, what it shows, its look, its reference pictures, the images made for it (the current one marked) and its frame in the draft.
  - **Reloading only what changed:** the page reads again only the posts that changed, and keeps choices not yet signed across a browser reload.
  - **Picking a look:** `world offer` draws the post's opening beat in 2 or 3 worlds, before the script is approved, spending under the post's caps with `--dry-run` first like any image. The user picks one on the page (or with `world pick` in their terminal), which sets the post's world; the picked image is reused for the opening once the script is approved.
  - **Forks:** `post fork --from <slug>` makes a new post with the same audio, transcript, beats and prompts, optionally in another world. It carries no decisions: the fork's script waits for the user's approval like any new post. Images whose inputs still match are reused at no cost.
  - **Continuity between beats:** a beat may carry on from the previous beat's current image, sent as one of its reference pictures. The user approves the link, not the picture. Changing the earlier beat's image puts the later one out of date, and the dry run shows the whole chain and its cost. Storyteller turns it on by default; it does nothing on models without references, and says so.
  - **A storyteller skill:** how to direct for someone with no film words, including a table from plain reactions ("too fast", "darker", "more dramatic") to the settings that answer them.

Not part of this change:
- Creator's A/B variations (same story, two hooks), built later on forks;
- Explorer's sketches (prompts drawn in a world outside any post) and its comparison grid page;
- a mode for directors: per-beat motion, clips, caption breaks and the CapCut export stay commands any mode's agent can use;
- guessing the mode from the conversation: the agent may suggest one, the user sets it;
- any decision on MCP: picking a look, like every decision, happens on the review page or in the terminal.

## Capabilities

### New Capabilities

- `creative-modes`: the three modes, where a mode is set and overridden, what a mode may change (words, defaults, where options are offered) and what it never changes (approval, caps, dry runs).

### Modified Capabilities

- `post-manifest`: a post records its mode; `post fork` makes a post from another, and what it carries over.
- `media-pipeline`: a beat may continue from the previous beat's image; how that link is approved, sent and put out of date.
- `image-worlds`: `world offer` draws a post's opening beat in 2 or 3 worlds; `world pick`, the user's choice.
- `agent-interface`: `post create --mode`, `post fork` and `world offer` on both surfaces; `world pick` off MCP; `post show` reports the mode.
- `review-decisions` (added by signed-review): the beat board, picking a look and reloading only what changed on the review page.

## Impact

- `config.json` and `post.json` schemas gain `mode` (`pnpm schemas`).
- New operation `post fork` in `packages/usecases/src/operations/`, on CLI and MCP.
- Image generation: a reference picture taken from another beat, its approval and the out-of-date chain; the dry run's estimate.
- The review page: the beat board and the look picker, signed like its other decisions.
- Skills: a new storyteller skill; `make-shorts` reads the mode; `pnpm skills:sync`.
- Docs: `docs/getting-started.md` explains choosing a mode.
