// `outbox sync`: brings a post's copies in the outbox (`outbox.dir`) in step with the post, for
// posts made before the outbox was set, or after a copy that failed. The commands that change
// what it shows sync it themselves.

import { join } from "node:path";
import { fail } from "@shorts-studio/domain/errors";
import { OUTBOX_FOLDERS } from "@shorts-studio/domain/outbox";
import { Effect, Option, Schema } from "effect";
import { defineOperation, p } from "../operation.ts";
import { syncOutboxOrFail } from "../outbox.ts";
import { SET_OUTBOX } from "../outbox-dir.ts";
import { readPost } from "../post-store.ts";
import { NextFields, nextOf } from "./post.ts";

/** What one outbox folder of the post holds now: its path, and its files. */
const FolderContents = Schema.Struct({
	dir: Schema.String,
	files: Schema.Array(Schema.String),
});

export const outboxSync = defineOperation({
	name: "outbox_sync",
	description:
		"Bring the post's copies in the outbox folder (outbox.dir) in step: review/<slug>/draft.mp4 while its draft waits for the user's review, and ready/<slug>/ once it's approved to post (the video, copy.md, covers and approved carousels). Only copies: the post's own files never change. Works on archived posts, whose copies it removes.",
	params: { post: p.string("Post slug") },
	output: Schema.Struct({
		/** Folders holding something now; a folder not listed was removed, or never needed. */
		folders: Schema.Array(FolderContents),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("outbox_sync")(function* (input, ctx) {
		const synced = yield* syncOutboxOrFail(ctx, input.post, "outbox sync");
		if (Option.isNone(synced)) {
			return yield* fail("failed", "No outbox folder is set, so nothing was copied.", SET_OUTBOX);
		}
		const { root, contents } = synced.value;
		const folders = OUTBOX_FOLDERS.filter((folder) => contents[folder].length > 0).map(
			(folder) => ({
				dir: join(root, folder, input.post),
				files: contents[folder].map(({ name }) => name),
			}),
		);
		return { folders, ...(yield* nextOf(ctx, yield* readPost(ctx, input.post))) };
	}),
	render: (o) =>
		[
			...(o.folders.length === 0
				? ["Nothing to copy: no draft waits for review, and nothing is approved to post."]
				: o.folders.map(({ dir, files }) => `${dir}: ${files.join(", ")}`)),
			`Next: ${o.next}`,
		].join("\n"),
});
