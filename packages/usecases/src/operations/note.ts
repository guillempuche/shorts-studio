// `note export`: writes a post's note into the user's notes folder (`notes.dir`), for their notes
// app. The note is shorts-studio's, rewritten whole; the user's own notes link to it.
//
// It writes over a note only when that note carries shorts-studio's marker, since anything else at
// that path may be the user's. And it writes only when something besides the sync time changed,
// so a synced vault doesn't see an edit on every run.

import { join } from "node:path";
import { fail } from "@shorts-studio/domain/errors";
import {
	isGenerated,
	MARKER_KEY,
	MARKER_VALUE,
	noteOf,
	withoutSyncTime,
} from "@shorts-studio/domain/note";
import { reportRowOf } from "@shorts-studio/domain/report";
import { Effect, Schema } from "effect";
import { readLedger } from "../ledger.ts";
import { notesDirOf } from "../notes-dir.ts";
import { defineOperation, p } from "../operation.ts";
import { readPost } from "../post-store.ts";
import { NotesFolder } from "../posts/ports.ts";
import { NextFields, nextOf } from "./post.ts";
import { factsOf } from "./post-report.ts";

export const noteExport = defineOperation({
	name: "note_export",
	description: `Write the post's note into the notes folder (notes.dir): <slug>.md, with its stage, experiments, hook, attempts, spend, URLs, length, beats, models and each platform's latest numbers (post stats) as properties, then its copy. It writes over a note only when that note has ${MARKER_KEY}: ${MARKER_VALUE}, and only when something besides the sync time changed. The user's own notes link to it.`,
	params: { post: p.string("Post slug") },
	output: Schema.Struct({
		file: Schema.String,
		/** Nothing but the sync time would have changed, so the note was left as it was. */
		unchanged: Schema.Boolean,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("note_export")(function* (input, ctx) {
		const dir = yield* Effect.fromResult(notesDirOf(ctx));
		const post = yield* readPost(ctx, input.post);
		const notes = yield* NotesFolder;
		const file = join(dir, `${post.slug}.md`);
		const existing = yield* notes.read(dir, post.slug);
		if (existing !== undefined && !isGenerated(existing)) {
			return yield* fail(
				"conflict",
				`${file} is there and isn't a note shorts-studio wrote, so it was left as it is.`,
				`It may be your own note: rename or move it, or set notes.dir to a folder of shorts-studio's own. A note shorts-studio wrote has ${MARKER_KEY}: ${MARKER_VALUE} in its properties.`,
			);
		}
		const row = reportRowOf(post, yield* factsOf(ctx, post, yield* readLedger(ctx)));
		const text = noteOf(row, post, ctx.now().toISOString());
		const unchanged = existing !== undefined && withoutSyncTime(existing) === withoutSyncTime(text);
		if (!unchanged) yield* notes.write(dir, post.slug, text);
		return { file, unchanged, ...(yield* nextOf(ctx, post, { noted: true })) };
	}),
	render: (o) =>
		[o.unchanged ? `Note up to date: ${o.file}` : `Wrote ${o.file}`, `Next: ${o.next}`].join("\n"),
});
