// `image crop`: which part of a beat's picture shows, for one that isn't 9:16. Only the focus in
// post.json changes, never the file, so the crop moves as often as the user likes and the whole
// picture is always kept.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { leftOutBy, leftOutWords, needsCrop } from "@shorts-studio/domain/images/crop";
import { agentStep, fail, type PictureSize, type ShortsError } from "@shorts-studio/kernel";
import {
	type Beat,
	type Context,
	defineOperation,
	Focus,
	mapBeats,
	type Post,
	p,
	postDir,
	readPost,
	refuseArchived,
	refuseClipRequest,
	updatePost,
	withImagesLock,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { FOCUS_WORDS, focusOf, LeftOutField } from "../images/photo-crop.ts";
import { inspectFile } from "./image-import-folder.ts";
import { NextFields, nextOf } from "./post.ts";

/** Beat `index`'s picture as it can be cropped now: its size, or why there's nothing to crop. */
const croppable = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	input: { readonly beat: number; readonly focus: string },
): Effect.fn.Return<
	{ readonly image: NonNullable<Beat["image"]>; readonly size: PictureSize },
	ShortsError
> {
	const slug = post.slug;
	const index = input.beat;
	yield* refuseArchived(post, "image crop");
	const beat = post.beats?.items.find((b) => b.index === index);
	if (beat === undefined) {
		return yield* fail(
			"usage",
			`No beat ${index} in ${slug}.`,
			`See them with: post show --post ${slug}`,
			[agentStep("post_show", { post: slug })],
		);
	}
	// An AI clip paid for is made from the picture as it shows now.
	yield* refuseClipRequest(slug, beat, "image crop");
	if (beat.clip !== undefined) {
		return yield* fail(
			"usage",
			`Beat ${index} shows a clip (${beat.clip.source}), not its picture, so there's nothing to crop.`,
			`${beat.clip.ai === undefined ? "To move the clip's own crop, run clip import again with --focus. " : ""}To show the picture instead, take the clip off: clip remove --post ${slug} --beat ${index}`,
			[
				...(beat.clip.ai === undefined
					? [
							agentStep(
								"clip_import",
								{
									post: slug,
									beat: index,
									file: "<video>",
									origin: beat.clip.origin,
									focus: input.focus,
								},
								{ note: `moves the clip's own crop: the same file, ${beat.clip.source}` },
							),
						]
					: []),
				agentStep(
					"clip_remove",
					{ post: slug, beat: index },
					{
						...(beat.clip.ai === undefined ? { or: true } : {}),
						note:
							beat.clip.ai === undefined
								? "shows the picture again, which can then be cropped"
								: "shows the picture again; the clip stays in the history, and can come back only with the crop it was made from",
					},
				),
			],
		);
	}
	const image = beat.image;
	if (image === undefined) {
		return yield* fail(
			"usage",
			`Beat ${index} has no picture yet, so there's nothing to crop.`,
			`Import one: image import --post ${slug} --beat ${index} --file <picture> [--focus <x,y>]`,
			[agentStep("image_import", { post: slug, beat: index, file: "<picture>" })],
		);
	}
	const file = join(postDir(ctx, slug), image.file);
	if (!existsSync(file)) {
		return yield* fail(
			"not-found",
			`${file} is gone, so it can't be cropped.`,
			"Bring the post's images/ over from the machine that made them, or import the picture again.",
			[agentStep("image_import", { post: slug, beat: index, file: "<picture>" })],
		);
	}
	const size = inspectFile(file).facts;
	if (size === undefined) {
		return yield* fail(
			"failed",
			`${file} can't be read as a picture, so it can't be cropped.`,
			`Import the picture again: image import --post ${slug} --beat ${index} --file <picture>`,
			[agentStep("image_import", { post: slug, beat: index, file: "<picture>" })],
		);
	}
	if (!needsCrop(size)) {
		return yield* fail(
			"usage",
			`Beat ${index}'s picture is already 9:16 (${size.width}×${size.height}): all of it shows, so there's nothing to move.`,
			`To change how it moves, set its motion: beat set --post ${slug} --beat ${index} --motion <motion>`,
			[
				agentStep(
					"beat_set",
					{ post: slug, beat: index, motion: "<motion>" },
					{ note: "only if it should move another way" },
				),
			],
		);
	}
	return { image, size };
});

const sameFocus = (a: Focus | undefined, b: Focus): boolean => a?.x === b.x && a.y === b.y;

export const imageCrop = defineOperation({
	name: "image_crop",
	description: `Choose which part of a beat's picture shows, when the picture isn't 9:16 and is cropped to fill the frame: a person's own photo, usually. focus is where the crop sits (${FOCUS_WORDS}); a wide photo moves only along x, a tall one only along y. The whole picture is kept, so it can move again. A new crop makes the draft out of date, so the user reviews it again. Look with draft preview --sheet.`,
	params: {
		post: p.string("Post slug"),
		beat: p.int("Beat index"),
		focus: p.string(`Where the crop sits, as x,y fractions of the picture: ${FOCUS_WORDS}`),
	},
	output: Schema.Struct({
		beat: Schema.Int,
		focus: Focus,
		/** What doesn't show, in percent of the picture. */
		leftOut: LeftOutField,
		/** False when the crop was there already. */
		changed: Schema.Boolean,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["beat", "focus"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("image_crop")(function* (input, ctx) {
		const focus = yield* focusOf(input.focus);
		const before = yield* readPost(ctx, input.post);
		const { image, size } = yield* croppable(ctx, before, input);
		const changed = !sameFocus(image.focus, focus);
		const post = changed
			? // Held by whatever is being paid for from the picture as it shows now, such as an AI clip.
				yield* withImagesLock(
					ctx,
					input.post,
					"image crop",
					updatePost(ctx, input.post, "image crop", (current) =>
						// Checked again under the lock: the beat may show something else by now.
						Effect.map(croppable(ctx, current, input), ({ image: now }) =>
							mapBeats(current, (b) =>
								b.index === input.beat ? { ...b, image: { ...now, focus } } : b,
							),
						),
					),
				)
			: before;
		return {
			beat: input.beat,
			focus,
			leftOut: leftOutBy(size, focus),
			changed,
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		`${o.changed ? `Moved beat ${o.beat}'s crop to` : `Beat ${o.beat}'s crop was already at`} ${o.focus.x},${o.focus.y}: ${leftOutWords(o.leftOut)}.\nNext: ${o.next}`,
});
