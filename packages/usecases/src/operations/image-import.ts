// `image import`: put your own image (from Midjourney, a photo) on a beat. `image generate`
// leaves imported images alone unless the beat is rerolled. It refuses a beat whose request is
// paid for and not fetched, and waits while `image generate` runs on the post.

import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { fail } from "@shorts-studio/domain/errors";
import { Effect, Schema } from "effect";
import { ensureDir, fileHash, fileStep, hashOf } from "../files.ts";
import { attemptFile, newAttemptId, recordAttempt } from "../history.ts";
import { headOf, imageFormatOf } from "../image-format.ts";
import { inputFile, RELATIVE_PATH } from "../inputs.ts";
import { defineOperation, p } from "../operation.ts";
import { postDir, readPost, refuseArchived } from "../post-store.ts";
import { refuseClipRequest } from "./clip.ts";
import { fetchSavedFix, withImagesLock } from "./image-requests.ts";
import { NextFields, nextOf } from "./post.ts";

export const imageImport = defineOperation({
	name: "image_import",
	description:
		"Use your own image (Midjourney, a photo) for one beat. It should be portrait and at least 1344×2400 for the motion to stay sharp. image generate won't replace it unless the beat is rerolled.",
	params: {
		post: p.string("Post slug"),
		beat: p.int("Beat index"),
		file: p.string(`Path to a JPEG, PNG or WebP image; ${RELATIVE_PATH}`),
	},
	output: Schema.Struct({ file: Schema.String, ...NextFields }),
	surface: "cli-and-mcp",
	spends: false,
	// Each call keeps the image as a new attempt, so calling it twice records two.
	perPost: ["beat", "file"],
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: false },
	run: Effect.fn("image_import")(function* (input, ctx) {
		const source = yield* inputFile(input.file, "Check the path and try again.");
		const format = imageFormatOf(
			yield* fileStep(() => headOf(source), `Check that ${source} is readable, then run it again.`),
		);
		if (format === undefined) {
			return yield* fail(
				"usage",
				`${source} isn't a JPEG, PNG or WebP image, whatever its name says.`,
				"Export the image as JPEG, PNG or WebP.",
			);
		}
		// Read first outside the lock: a post that isn't there has no folder to lock.
		yield* refuseArchived(yield* readPost(ctx, input.post), "image import");
		const imported = yield* withImagesLock(
			ctx,
			input.post,
			"image import",
			Effect.gen(function* () {
				const before = yield* readPost(ctx, input.post);
				const beat = (before.beats?.items ?? []).find((b) => b.index === input.beat);
				if (beat === undefined) {
					return yield* fail(
						"usage",
						`No beat ${input.beat} in ${input.post}.`,
						`See them with: post show --post ${input.post}`,
					);
				}
				// An AI clip paid for is made from the image the beat shows now.
				yield* refuseClipRequest(input.post, beat, "image import");
				// The saved request's image is paid for: replacing it now would lose it.
				if (beat.pending !== undefined) {
					const fetch = fetchSavedFix(ctx, before, [beat]);
					return yield* fail(
						"conflict",
						`Beat ${input.beat} has a request already paid for and not fetched yet, so nothing was imported.`,
						`Run ${fetch.cli} first: it ${fetch.what}. Then import yours.`,
					);
				}
				const dir = postDir(ctx, input.post);
				yield* ensureDir(join(dir, "images"));
				// Named by what it holds, so a PNG called .jpg is saved as .png, and by its own
				// attempt, so the image it replaces stays.
				const id = newAttemptId();
				const file = attemptFile(input.beat, id, format);
				yield* fileStep(
					() => copyFileSync(source, join(dir, file)),
					`Check that ${source} is readable, then run it again.`,
				);
				const hash = yield* fileHash(join(dir, file));
				const written = yield* recordAttempt(
					ctx,
					input.post,
					"image import",
					{
						type: "attempt",
						id,
						at: ctx.now().toISOString(),
						job: "image",
						beat: input.beat,
						source: "imported",
						provider: "import",
						model: "none",
						usd: 0,
						file,
						hash,
						inputHash: hashOf("imported", hash),
					},
					{ current: true },
				);
				return { post: written, file: join(dir, file) };
			}),
		);
		return { file: imported.file, ...(yield* nextOf(ctx, imported.post)) };
	}),
	render: (o) => `Imported ${o.file}\nNext: ${o.next}`,
});
