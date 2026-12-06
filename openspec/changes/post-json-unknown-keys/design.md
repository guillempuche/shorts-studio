# Design

## Context

`readPost` decodes with `Schema.decodeUnknownEffect(Post, { errors: "all" })` (`packages/usecases/src/post-store.ts:78`). The default `onExcessProperty` is `"ignore"` (`node_modules/effect/dist/SchemaAST.d.ts:399`), so unknown keys vanish from the decoded post and from the next write. The settings files already find such keys with a second, strict decode and a walk over its issue (`unknownKeys` and `unexpectedKeys` in `packages/providers/src/node.ts`), naming the closest key with `closest` (`packages/domain/src/closest.ts`).

Every command that changes or spends on a post calls `refuseArchived` right after its first read, before it reserves or writes (`packages/usecases/src/post-store.ts`, and its 35 call sites in `operations/`). Paid results and renders are saved later through `updatePost`, which reads the file again under the lock.

## Goals / Non-Goals

**Goals:** name unknown keys on every read at no cost for clean posts; refuse at the existing first check; one walker shared with the settings check.

**Non-Goals:** keeping unknown keys through a write; checking `history.jsonl`; changing how an invalid post fails.

## Decisions

**Strict first, lenient on failure.** `readPost` decodes with `onExcessProperty: "error"` first. A clean post decodes once, as today, so `post list` and `doctor` cost the same. Only when that fails does it decode again leniently: if the lenient decode passes, the strict failure's issue holds only unexpected keys and the post is read; if it fails too, its error is reported as today. _Alternative:_ always decode twice, as the settings do; rejected since `post list` reads every post.

**Unknown keys travel beside the post, in a `WeakMap`.** `readPost` records a post's unknown keys in a module-level `WeakMap<Post, ReadonlyArray<UnknownKey>>`, and `unknownKeysOf(post)` reads it (empty for any post not read from disk). `refuseArchived` checks it, so the 35 first checks refuse without touching their call sites, and `post show`, `post list` and `doctor` read it. A post changed with a spread is a new object with no entry, so saves made after the check aren't refused. _Alternatives:_ `readPost` returning `{ post, unknownKeys }` touches about 80 call sites and every open lane; a field on `Post` would change the Schema and be written back; both rejected.

**A separate `refuseUnknownKeys`, called by `refuseArchived`.** `refuseArchived` checks archived first (fixing a key doesn't make an archived post writable), then calls `refuseUnknownKeys`. Its call sites stay as they are; renaming it would touch every operation and conflict with the open lanes. `beat set`, which only calls `refuseArchived` when archived, calls it on every post. `post archive` calls only `refuseUnknownKeys`, since archiving an archived post again keeps the first time (`lifecycle.ts:350`). So the commands that refuse are exactly those that refuse an archived post, dry runs and `capcut export` included: an estimate for a run that would be refused isn't useful.

**Quick commands refuse at either check.** Several commands call `refuseArchived` again on the post read under the lock (`copy set`, `carousel set`, `script approve`…). They refuse a key added while they run too; none of them is paid. `carousel set` and `slide set` may then leave copied photos in `images/`, as any later failure of theirs already can.

**Refusal is `failed`, with a user step.** As an unreadable post's fix (`unreadable` in `post-store.ts`): the agent doesn't edit `post.json`, so the step is the user's: rename each key, or remove it if no shorts-studio version they use writes it (a newer version may have added the field). `post show`'s `next` is the same step, so an agent stops instead of retrying.

**The walker moves to `packages/domain/src/unknown-keys.ts`.** `unexpectedKeys(issue)` returns each unexpected key's path and the keys its object takes. For a union (`AnyOf`), it reports the keys of the first alternative whose only issues are unexpected keys: the one a lenient decode keeps. Taking every alternative would name `drop` on a word edit because the other kind of edit doesn't take it (seen in a spike against `CaptionEdits`); an intersection would name nothing for `{ text, drop }`, which a lenient decode reads as a text edit and loses `drop`. The settings check imports it; no settings Schema has a union, so its results don't change.

**Output.** `UnknownKey` is `{ path, closest? , fields? }`: `fields` (the object's keys) only when nothing is close. `post_show` gains `unknownKeys` and its `next` becomes the user's fix; `post_list` entries gain `unknownKeys`. `doctor`'s new row is named `post keys` (a `posts` row would read as the folder).

## Risks / Trade-offs

- [A key added while a paid run waits is dropped by its save] → the user chose this over losing a paid result; the next `post show` no longer names it, so it's a known, narrow window.
- [A command that writes without passing `refuseArchived` drops keys] → the archived spec already requires that check before every change; an audit of the operations found only `post archive` and `beat set` without it on clean posts, and both get it; a test per kind (paid, quick, lifecycle, beat set) pins it.
- [A post written by a newer shorts-studio, read by an older one, refuses every write] → the fix says to keep a key a version they use writes, and to update; the older build can only drop it, which is what this change prevents.
- [`WeakMap` is implicit state] → it's private to `post-store.ts`, keyed by identity, and only answers "what did reading this object find".

## Migration Plan

None: posts written by commands have no unknown keys. Rollback is reverting the commit.
