# Design

## Context

See proposal.md for why. What shapes the approach:

- Everything below an operation's `run` uses `input.post` as the folder's name: the post's locks, `images.lock`, the ledger's rows and per-post cap, history, the outbox, and `withPostBrand`, which reads the post to pick its brand. A short name reaching any of them would split a post's spending or draw it in brand.json's look.
- `withPostBrand` (`operations/index.ts`) already wraps every operation for both surfaces. `review serve` is the CLI app's own, outside that list, and `post watch` runs it.
- The CLI's batch picks, dedupes and labels posts before any operation runs.
- Every brand's posts share `posts/mine/`; the brand is a field in post.json.

## Goals / Non-Goals

**Goals:** one place turns a name into a slug; the store, the locks and the ledger never see a short name.

**Non-Goals:** `readPost` and `updatePost` don't learn short names.

## Decisions

**1. Names become slugs at the operation's edge.** `post-names.ts` has `withPostNames(operation)`, applied outside `withPostBrand`, so the brand is read from the right post. Alternative: resolve in `readPost`. It's fewer lines, but `postDir`, the locks and the ledger take the slug separately and would keep the short one.

**2. Which parameter names a post.** `post`, except on `post_create` and `post_fork`, where it's the new post; and `post_fork`'s `from`. The CLI's `MAKES_A_POST` moves here, so the exception is written once. A value may be a comma-separated list (`review serve`, `attempt report`); each name is resolved. Anything that isn't a slug (`saved/x`, `worlds/x` on `budget show`) is left alone.

**3. The lookup only reads folder names.** A folder with that exact name and a post.json wins without listing. Else the folders are listed and compared by the name after the date. post.json isn't read, so archived and unreadable posts count and the rule stays the same whatever their state. One match gives the slug. None and several both pass the name through, and the store's own `not-found`, which lists several, stands.

A short name can therefore stop working when a second dated post takes it. It moves to another post in two cases: a post whose slug is exactly that name appears, which then wins, or its post is deleted or renamed and one other has the name. After a `post create` that failed, it means the older post, as decision 10 covers. Preferring the post that isn't archived would make archiving change what a name means, and `post stats` still writes archived posts.

**4. The strict group comes from what operations already declare.** A run confirmed with `--yes` of a command that needs it, `hints.destructive`, and the user's decisions, from the list in `manifest/user-decisions.ts`. No new field to forget. A test checks that every CLI-only command with a required `post` is in that list. Asking for the confirmed run, rather than any run that isn't a dry run, leaves out transcription, which costs under a cent and needs no `--yes`, and a run that turned out to cost nothing. A decision refuses with `needs-approval`, as it already must in an agent's shell; the rest with `usage`. A paid command's step is its dry run, so the estimate is seen with the slug it belongs to.

**5. Both surfaces resolve early, and the wrapper enforces.** `fullNames(op, input, ctx, mode)` returns the input with full slugs and the names it changed, or fails for the strict group. The CLI calls its two halves, `resolveNames` and `refuseShortNames`, before picking posts, and refuses a value that belongs to one post (`perPost`) between them: a post named both ways counts once, and the command a refusal gives is never one that `perPost` would refuse. so a batch with one short name refuses whole, before anything is spent or asked, with one command naming every post in full. `mode` is the run's own, with the dry run that stands in for a missing `--yes`. Full slugs pass through unchanged, so the wrapper resolving again is harmless.

**6. MCP's line is a text after the JSON.** `mcp.ts` already adds pictures to a result that way. The line is worked out from the call's arguments before the tool runs: `post fork` can create a second post with the source's name. Adding a field to every tool's output schema would touch every operation for something most calls don't need.

MCP adds it to errors too: a file that isn't there fails before the post is read, so that error alone wouldn't say which post was meant.

**7. `post` in the CLI's object is there for every command that also runs in batches,** not only after a short name: a batch's results have it already, and a field that comes and goes is harder to rely on. Failures keep today's shape.

**8. The link's route is a note, not a step.** An agent with a terminal may download the one link the user gave it; saved collections stay the user's to download, since they go through many posts with the user's browser session. The command isn't on MCP, and a step by `agent` must be callable there, so it's a note on `source import`: an agent with only MCP reads that it needs a terminal and can ask the user. A link passed as `source import`'s file is answered with the same command as a step by `user`, whose text says an agent with a terminal may run it.

**9. Effect features (installed: 4.1.2).** `datedSlugs(name)`, a plain list of the posts with a name, is shared by the lookup, `notFound` and `post create`'s note. The lookup returns an `Option`: none and several are the same answer to it, "leave the name as it is". No new input is parsed: the name is still the `post` parameter, checked by the `Slug` Schema, and the new output fields are optional Schema keys. `post create`'s note follows `defaultBrandNote`: a folder that can't be listed leaves it out and never fails the create.

**10. Replacing what a post holds depends on the post, so the operation says it.** `needsFullSlug(input, post, ctx)` returns why, such as "it already has audio", or nothing. The first `source import` or `script set` after `post create --post demo` takes `demo`, and a second one needs the full slug. This is for a create that failed: `demo` then means an older post, and the next command would write over it. A field like `hints.destructive` can't tell the two apart, and refusing always would bring issue 45 back. The refusal says what the post has and "only if that's the post you mean", since an agent would otherwise copy the command and replace it anyway.

It covers work that goes as a whole with no copy kept: the audio, the script, the slides, the final video, the CapCut export (which may hold the user's own project), and the prompts `beat plan --force` drops. `post publish` always needs the full slug, since no command takes a publication back. These keep taking the short name, on purpose:

- `beat set`, `copy set`, `slide set`, `caption fix` and `caption break` change the parts they name, and the output says which post it was. They come after audio or a script, which is where a wrong post is caught.
- `image import`, `clip import` and `clip remove` keep the earlier image or clip in the post's folder. `audio voice` and `audio music` never replace audio they didn't make.
- `draft render`, `cover render`, `carousel render` and `audio transcribe` make files that can be made again, for nothing or under a cent.
- `post stats` replaces only the same day's reading, on a platform the post is published on.

**11. The confirmation gives the command, not "the same command".** What was typed may have a short name, which `--yes` refuses. `confirmationError` builds the command from the input with full slugs, for one post or a whole batch, and a batch's error now has it as a step too.

## Risks / Trade-offs

- [A script that relied on `not-found` for a short slug] → Only the case where one post matches changes. CHANGELOG says so.
- [A name reused every day needs the full slug from the second day] → `post create` says it when it happens, and names the other posts, an undated one included.
- [A second post created between a dry run and the real run] → The dry run's next step has the full slug, and the real run needs it.
- [An MCP client that drops text beside structured content misses the line] → `nextSteps` have the full slug.
