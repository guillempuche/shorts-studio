// After the draft: the user's evening review, the finished video, where it was published, and
// archiving. The review is the user's decision, so it is CLI-only. Saving the final file,
// recording where it was published and archiving are bookkeeping, which an agent may do when
// told to.

import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { attemptsOf, currentIds, keptIds } from "@shorts-studio/domain/attempts";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import type { Post } from "@shorts-studio/domain/post";

import { Effect, Schema } from "effect";

import type { Context } from "../context.ts";

import { readHistory } from "../history.ts";

import { clipRequestHeld } from "../manifest/clip-requests.ts";
import { OutboxField, outboxWarningLines, syncOutbox } from "../manifest/outbox-sync.ts";
import { SavedRequests } from "../manifest/saved-requests.ts";
import { defineOperation, p } from "../operation.ts";

import { postDir, readPost, refuseUnknownKeys, updatePost, withImagesLock } from "../post-store.ts";

import { NextFields, nextOf } from "./post.ts";

/** Slide pictures in `images/` no slide shows: copies made for slides since changed or dropped. */
const unusedSlideCopies = (ctx: Context, post: Post): ReadonlyArray<string> => {
	const images = join(postDir(ctx, post.slug), "images");
	const shown = new Set((post.carousel?.slides ?? []).flatMap((slide) => slide.photo?.file ?? []));
	return existsSync(images)
		? readdirSync(images)
				.filter((name) => name.startsWith("slide-"))
				.map((name) => `images/${name}`)
				.filter((file) => !shown.has(file))
		: [];
};

/**
 * Removes the files of the post's attempts the user didn't keep and no beat shows, and the slide
 * pictures no slide shows, and says which it removed. Attempt lines stay, so any of them can be
 * made again. A file it can't remove is named on stderr and left: the post is archived all the
 * same.
 */
const removeUnkept = Effect.fn("removeUnkept")(function* (ctx: Context, post: Post) {
	const lines = yield* readHistory(ctx, post.slug);
	const kept = keptIds(lines, post);
	// What the beats show now: their images, and the videos their AI clips were made from.
	const current = currentIds(post);
	const shown = new Set((post.beats?.items ?? []).flatMap((beat) => beat.image?.file ?? []));
	const unkept = attemptsOf(lines)
		.filter((attempt) => !kept.has(attempt.id) && !current.has(attempt.id))
		.map((attempt) => attempt.file)
		.filter((file) => !shown.has(file));
	const removed: Array<string> = [];
	for (const relative of [...unkept, ...unusedSlideCopies(ctx, post)]) {
		const file = join(postDir(ctx, post.slug), relative);
		if (!existsSync(file)) continue;
		try {
			rmSync(file);
			removed.push(relative);
		} catch (error) {
			ctx.log(`Couldn't remove ${file}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	return removed;
});

/**
 * Fails while a beat's request is paid for and not fetched: once archived, nothing fetches it.
 * A post archived already is left as it is.
 */
const refuseSavedRequests = (
	ctx: Context,
	post: Post,
): Effect.Effect<void, ShortsError, SavedRequests> => {
	if (post.archivedAt !== undefined) return Effect.void;
	const beats = post.beats?.items ?? [];
	const animating = beats.find((beat) => beat.clipRequest !== undefined);
	if (animating !== undefined) {
		return Effect.fail(clipRequestHeld(post.slug, animating, "post archive"));
	}
	const waiting = beats.filter((beat) => beat.pending !== undefined);
	if (waiting.length === 0) return Effect.void;
	return SavedRequests.use((saved) => {
		const fetch = saved.fetchFix(ctx, post, waiting);
		return Effect.fail(
			fail(
				"conflict",
				`${post.slug} has images paid for and not fetched yet, so it wasn't archived: an archived post can't fetch them.`,
				`Run ${fetch.cli} first: it ${fetch.what}. Then archive it.`,
			),
		);
	});
};

export const postArchive = defineOperation({
	name: "post_archive",
	description:
		"Archive a post. It no longer shows in post list, unless you list by stage archived. Removes the image files of attempts the user didn't keep; their history stays, and the rest of the post's files stay where they are.",
	params: { post: p.string("Post slug") },
	output: Schema.Struct({
		archivedAt: Schema.String,
		/** Attempts' image files it removed, relative to the post's folder. */
		removed: Schema.Array(Schema.String),
		...OutboxField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: true, idempotent: true, openWorld: false },
	run: Effect.fn("post_archive")(function* (input, ctx) {
		// Read first outside the lock: a post that isn't there has no folder to lock. Archiving an
		// archived post again is fine, so only keys the write would drop refuse it.
		yield* refuseUnknownKeys(yield* readPost(ctx, input.post), "post archive");
		// Under the images lock, so no run is making an image while the others are removed.
		const { post, removed } = yield* withImagesLock(
			ctx,
			input.post,
			"post archive",
			Effect.gen(function* () {
				// Archiving again keeps the first time.
				const post = yield* updatePost(ctx, input.post, "post archive", (current) =>
					refuseSavedRequests(ctx, current).pipe(
						Effect.as({ ...current, archivedAt: current.archivedAt ?? ctx.now().toISOString() }),
					),
				);
				return { post, removed: yield* removeUnkept(ctx, post) };
			}),
		);
		// After the images lock: removing the post's copies can take a while on a synced folder.
		return {
			archivedAt: post.archivedAt ?? "",
			removed,
			...(yield* syncOutbox(ctx, input.post, "post archive")),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			`Archived at ${o.archivedAt}.`,
			...(o.removed.length === 0
				? []
				: [
						`Removed ${o.removed.length} file${o.removed.length === 1 ? "" : "s"} nothing kept or shows: ${o.removed.join(", ")}.`,
					]),
			...outboxWarningLines(o.outboxWarning),
			`Next: ${o.next}`,
		].join("\n"),
});
