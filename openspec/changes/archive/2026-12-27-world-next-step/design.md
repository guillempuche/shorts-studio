# Design

## Context

- `nextStepsOf` (`operations/post.ts`) decides from the post and its `PostStatus`, which doesn't say whether a world can be read. `renderFreshness` knows only that hints are `unknown`, and `post show` reads the problem apart, for its warning.
- `next` is built in one place, so every command that ends in a next step, and every error whose fix is one, changes with it.
- The commands that refuse a world: `script approve`, `draft render` and `capcut export` on any world in use; `image generate` only on the worlds of beats it would send a new request for, so a request in flight is still fetched before the provider drops it.
- `beatHintsOf` reads every world in use, also for `cover render` and `draft preview --at`, which draw one beat.
- A beat moved to another world loses the script's approval, and its image counts as out of date.

## Decisions

### An unreadable world is a value that says what's wrong

Today a world that can't be read becomes the string `"unknown"`, checked by hand in three files, which loses which world it was. Instead, `worlds.ts` gives one typed value:

```ts
/** A world in use that can't be read: no file, a file that isn't a world, or one that won't open. */
interface UnreadableWorld {
	why: "gone" | "broken" | "unopenable";
	name: WorldName;
	file: string;
	problem: string;
}
```

- **One reader:** `worldsInUseOf(ctx, post)` reads the JSON of every world in use with `Effect.partition`, which can't fail and gives the usable worlds and the unreadable ones. `why` comes from the error's tagged reason. `post show` never fails on a world.
- **Hints:** `knownHintsOf` gives a `Result<BeatHints, ReadonlyArray<UnreadableWorld>>`. The freshness check branches on that `Result`, and a cover on its own beat's. The string also goes from `coverStaleness` in `domain/src/cover.ts` and the seeding helper in `test/posts.ts`.
- **Freshness** gains `unreadableWorlds`, each with the beats that use it, filled by images' share. `nextStepsOf` reads only that.
- **Commands** that need a world still fail with the `ShortsError` they fail with today, code included: they don't go through this value. The error and the next step take the user's step from one function over `UnreadableWorld`, so they can't disagree.

_Alternative:_ a tagged error class of its own, turned into a `ShortsError` by each command. Rejected: failures are one `ShortsError` here, and nothing catches this one by tag.

_Alternative:_ reading worlds inside `nextOfFresh`. Rejected: `nextStepsOf` would no longer be decided by the post and its status alone, which its tests rely on.

### One pass over the finished steps, not a check in each branch

The video's steps are worked out as today. Then the world's steps go in front of the first step that needs an unreadable world. What needs a world is one small function over a step: `draft_render`, `capcut_export` and the user's `script approve` need every world in use; `image_generate` needs those of its beats (all when it names none), but for the images it can only fetch. This lives in `posts/world-steps.ts`, apart from the rest of the next steps.

- A new branch in the step code is covered without a change, as long as it uses these commands.
- Steps marked `or` replace the one before them, so the world's steps go in front of the whole group, never inside it.
- When that step is `image_generate` and some of its beats' paid images can be fetched on their own, a step that fetches just those goes in front. Images' share of the freshness says which (`fetchable`), since `posts` can't know how images are planned: the request still fits its beat, or the beat's own image does, and it isn't in a chain that `image generate` plans together. One rule in `continuity.ts` says which beats those are (`plannedTogether`), for the planner and for this. A test holds it against what `image generate` does.
- The step that asks for the script's approval is built and recognised in one file, `manifest/user-decisions.ts`, so a renamed command can't be missed.
- `refuseUnapproved` builds its own steps for a draft that needs fixes, so it goes through the same pass. `checkReady` names only `script approve`, whose own error then names the world: left as it is.
- Carousel steps are added after the video's, so they stay as they are.

_Alternative:_ cut the step that needs the world and everything after it. Rejected: someone who exported to CapCut before the world was deleted would no longer see `post finalize`.

_Alternative:_ stop everything as soon as a world is unreadable, as for a missing brand profile. Rejected: that hides steps that work, such as reviewing a finished draft or publishing.

### A draft made with hints can't be judged while its world can't be read

Its hash covers the hints, so nobody can tell whether it still matches, and today it counts as out of date. Render's share of the freshness says so once (`canJudgeDraft`), and the next steps read it. That is right before the review and for a fix: the world's steps, then the render. It's wrong once the user decided:

- **Approved:** the steps are those of a draft that matches, with the world's in front, also before a storyteller's `post finalize`. Rendering and reviewing again would be asked for nothing once the file is back.
- **Rejected:** the user is asked whether to rework or archive, as ever.

`capcut export` still refuses until the world can be read.

### Who acts

Editing or restoring the file is the user's: an MCP client has no tool for it. `world_check` after a broken world lets the agent confirm the fix. For a missing world the agent can also set another with `beat_set`, once the user chose it. The note states the price, so it isn't taken as the free way out: a new approval; images made in the old world made and paid for again, except imported ones; and, with a draft, a new render and review. An image the user picked stays only while the pictures sent with it stay the same, so not when either world has reference pictures. It also shows each item's shape, `{"beat": 1, "world": "<world>"}`, since the `beat_set` example elsewhere has no `world`.

### Hints of one beat

`beatHintOf` reads the hints of one beat, from its own world alone. A cover, a single preview frame and a recorded cover's staleness use it. `draftInputHash` needs every beat's hints, so a preview leaves `inputHash` out when it can't have them, rather than give a hash that matches nothing.

## Risks / Trade-offs

- [`inputHash` was always there] → Nothing in the repository reads it; it's missing only where the command used to fail.
- [After a CapCut export, a deleted world still comes first, though only `post finalize` is left] → `post.json` doesn't record the export. `post finalize` stays in the list and needs no world.
- [A paid image waits for the world when a beat of the same world carries on from it, or it carries on from one] → As today: `image generate` refuses it. Letting it fetch without its followers is a change to that command, for another PR.
