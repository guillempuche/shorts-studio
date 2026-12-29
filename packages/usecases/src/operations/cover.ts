// `cover render`: the still a platform shows before the short plays, with the hook drawn over a
// picture that carries no other text. The picture is drawn from the beat's own image or clip as
// the draft shows it (`Renderer.still` with no text), never taken from `draft.mp4`, whose frames
// already hold captions and the hook. The hook is drawn by the same drawer as carousel slides, in
// the brand's cover layout, and the cover is recorded in post.json.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { textProblems } from "@shorts-studio/domain/carousel";
import { CoverPlatform, GRID_AREA, gridProblems, hookOf } from "@shorts-studio/domain/cover";
import { boxOf, type Layout } from "@shorts-studio/domain/layouts";
import { clipsFromOthers } from "@shorts-studio/domain/manifest/beat-clips";
import { type Cover, CoverPicture, HookSource } from "@shorts-studio/domain/manifest/cover";
import { frameAt } from "@shorts-studio/domain/manifest/frames";
import { frameOf } from "@shorts-studio/domain/manifest/numbers";
import { PLATFORM_NAMES } from "@shorts-studio/domain/manifest/platforms";
import { type ResolvedLook, resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import type { Beat, Post } from "@shorts-studio/domain/post";
import { beatAtFrame, middleFrame } from "@shorts-studio/domain/preview";
import { CENTRE, COVER, TEXT_LIMITS } from "@shorts-studio/domain/render/numbers";
import { HOOK_LAYOUT } from "@shorts-studio/domain/story/numbers";
import {
	agentStep,
	definedArgs,
	ensureDir,
	fail,
	failWithProblems,
	fileHash,
	fileStep,
	hashBytes,
	Problem,
	problemLines,
	type ShortsError,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import type { Context } from "../context.ts";
import { coverLookOf } from "../covers.ts";
import { beatHintOf } from "../draft-hints.ts";
import { loadTextFonts } from "../fonts.ts";
import { layoutNamed } from "../layouts.ts";
import { OutboxField, outboxWarningLines, syncOutbox } from "../manifest/outbox-sync.ts";
import { defineOperation, p } from "../operation.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { LayoutDrawer, Renderer, type StillPicture, type TextFonts } from "../render/ports.ts";
import { adviseOnce, boxFitProblems, outgrownNote } from "../render/wide-words.ts";
import { finishOf } from "../render-beats.ts";
import { pictureAt, previewable, scopedTempDir } from "../still-picture.ts";
import { NextFields, nextFields, nextOf } from "./post.ts";

/** `covers/instagram.png`: one per platform, relative to the post folder. */
const coverFile = (platform: CoverPlatform): string => posix.join("covers", `${platform}.png`);

/** Where a hook came from, as the result says it. */
const HOOK_FROM: Readonly<Record<HookSource, string>> = {
	text: "--text",
	copy: "the copy",
	script: "the script",
};

/** An image as it is: not zoomed, centred, as a `hold` beat shows it. */
const AS_IT_IS = { zoom: 1, x: CENTRE.x, y: CENTRE.y } as const;

/** The picture under the hook: what to draw, and what the cover records of it. */
interface Shot {
	readonly beat: Beat;
	/** The draft frame drawn; for the beat's picture as it is, its first. */
	readonly frame: number;
	readonly picture: Exclude<StillPicture, { readonly kind: "none" }>;
	readonly record: CoverPicture;
}

/**
 * A beat's picture as a shot, or what to do when it has none or its file is gone. `atFrame` when
 * it's the video at `frame` (`--at`), so the record keeps that frame.
 */
const shotOf = (
	post: Post,
	beat: Beat,
	frame: number,
	picture: StillPicture,
	atFrame: boolean,
): Effect.Effect<Shot, ShortsError> => {
	if (picture.kind === "none") {
		return Effect.fail(
			fail(
				"usage",
				`Beat ${beat.index} has no image or clip yet, so there's no picture for a cover.`,
				`Make it first (image generate --post ${post.slug} --beat ${beat.index} --dry-run), or pick another beat.`,
			),
		);
	}
	if (!existsSync(picture.file)) {
		return Effect.fail(
			fail(
				"not-found",
				`${picture.file} is gone, so beat ${beat.index}'s picture can't be drawn.`,
				"Bring the post's images/ and clips/ over from the machine that made them, or pick another beat.",
			),
		);
	}
	const source = picture.kind === "clip" ? beat.clip : beat.image;
	return Effect.succeed({
		beat,
		frame,
		picture,
		record: {
			beat: beat.index,
			...(atFrame ? { frame } : {}),
			kind: picture.kind,
			sourceHash: source?.hash ?? "",
			...(picture.finish === undefined ? {} : { finish: picture.finish }),
		},
	});
};

/** The moment `frame` of the video, as the draft shows it there, zoom, grade and all. */
const shotAtFrame = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	beats: ReadonlyArray<Beat>,
	frame: number,
) {
	// `previewable` made sure there are beats, and `beatAtFrame` falls back to the last one.
	const beat = beatAtFrame(beats, frame) as Beat;
	const hint = yield* beatHintOf(ctx, post, beat);
	const picture = pictureAt(postDir(ctx, post.slug), beat, frame, hint);
	return yield* shotOf(post, beat, frame, picture, true);
});

/**
 * Beat `index`'s picture as it is: its image unzoomed, even when a clip shows instead (the still
 * the clip was made from), else the clip's middle frame. Either finished as its world finishes it.
 */
const shotOfBeat = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	beats: ReadonlyArray<Beat>,
	index: number,
) {
	const beat = beats.find((b) => b.index === index);
	if (beat === undefined) {
		return yield* fail(
			"usage",
			`${post.slug} has no beat ${index}: its beats are 0 to ${beats.length - 1}.`,
			`See them with: post show --post ${post.slug}`,
		);
	}
	const dir = postDir(ctx, post.slug);
	const hint = yield* beatHintOf(ctx, post, beat);
	if (beat.image === undefined) {
		const middle = middleFrame(beat);
		return yield* shotOf(post, beat, middle, pictureAt(dir, beat, middle, hint), false);
	}
	const finish = finishOf(hint);
	const picture: StillPicture = {
		kind: "image",
		file: join(dir, beat.image.file),
		view: AS_IT_IS,
		...(finish === undefined ? {} : { finish }),
	};
	return yield* shotOf(post, beat, frameOf(beat.start), picture, false);
});

/** The shot `--at` or `--beat` asks for, else the one the platform's last cover used. */
const chooseShot = (
	ctx: Context,
	post: Post,
	platform: CoverPlatform,
	input: { readonly at: string | undefined; readonly beat: number | undefined },
) =>
	Effect.gen(function* () {
		const { audio, beats } = yield* previewable(ctx, post);
		if (input.at !== undefined) {
			const asked = frameAt(input.at, audio.durationSec);
			if ("refused" in asked) {
				return yield* fail("usage", asked.refused, "Ask for a moment inside the video.");
			}
			return yield* shotAtFrame(ctx, post, beats, asked.frame);
		}
		if (input.beat !== undefined) return yield* shotOfBeat(ctx, post, beats, input.beat);
		const last = post.covers?.[platform]?.picture;
		if (last === undefined) {
			return yield* fail(
				"usage",
				`${post.slug} has no ${PLATFORM_NAMES[platform]} cover yet to take the picture from.`,
				`Pick it: --at <time> for a moment of the video (12.3, 0:12.3 or 370f), or --beat <n> for a beat's picture as it is.`,
			);
		}
		if (last.frame === undefined) return yield* shotOfBeat(ctx, post, beats, last.beat);
		// The video may have got shorter since: that moment may no longer be in it.
		const lastMoment = frameAt(`${last.frame}f`, audio.durationSec);
		if ("refused" in lastMoment) {
			return yield* fail(
				"usage",
				`The last ${PLATFORM_NAMES[platform]} cover's moment is gone: ${lastMoment.refused}`,
				"Pick it again: --at <time> for a moment of the video, or --beat <n> for a beat's picture as it is.",
			);
		}
		return yield* shotAtFrame(ctx, post, beats, lastMoment.frame);
	});

/** The shot drawn as the draft shows it, without its text: a 1080×1920 PNG's bytes. */
const drawShot = (ctx: Context, post: Post, shot: Shot) =>
	Effect.scoped(
		Effect.gen(function* () {
			// Drawn among the previews, which are scratch already: a run killed mid-way leaves
			// nothing in covers/.
			const previews = join(postDir(ctx, post.slug), "previews");
			yield* ensureDir(previews);
			const scratch = yield* scopedTempDir(previews, ".cover-");
			const output = join(scratch, "frame.png");
			yield* (yield* Renderer).still({
				picture: shot.picture,
				frame: shot.frame,
				text: undefined,
				width: COVER.size.width,
				output,
			});
			return yield* fileStep(
				() => new Uint8Array(readFileSync(output)),
				`Check that ${scratch} can be read.`,
			);
		}),
	);

/** What the hook comes to in `layout`: what stops the cover, and what it goes ahead with. */
const checkHook = (
	hook: string,
	layout: Layout,
	look: ResolvedLook,
	fonts: TextFonts,
	platform: CoverPlatform,
) =>
	Effect.gen(function* () {
		const drawer = yield* LayoutDrawer;
		const fits = yield* drawer.measure({
			layout,
			look,
			fonts,
			text: { title: hook },
			size: COVER.size,
		});
		const where = `${layout.name}, hook`;
		const found = fits.map((fit) => boxFitProblems(fit, where, "its box"));
		const outsideGrid = gridProblems(layout, fits, look.textSize, platform);
		// A fork's cover layout may draw its title in another family than the titles'.
		const role = boxOf(layout, "title")?.font ?? "titles";
		const missing = yield* drawer.missingLetters(hook, fonts, role);
		const words = hook.split(" ").length;
		const cutWords = adviseOnce(found.flatMap((fit) => fit.cutWords));
		return {
			cutWords,
			outgrown: found.some((fit) => fit.outgrown),
			problems: [
				...textProblems("hook", hook, TEXT_LIMITS.title),
				...adviseOnce(found.flatMap(({ problems }) => problems)),
				// Instagram's grid crop is documented by every guide; TikTok's less surely (covers.md).
				...(platform === "instagram" ? outsideGrid : []),
			],
			warnings: [
				...cutWords,
				...(platform === "tiktok" ? outsideGrid : []),
				...(missing.length === 0
					? []
					: [{ where: "hook", what: `has letters the titles font lacks: ${missing.join(" ")}` }]),
				// Only text with spaces has words to count: a Japanese hook is one run of letters.
				...(hook.includes(" ") && (words < HOOK_LAYOUT.minWords || words > HOOK_LAYOUT.maxWords)
					? [
							{
								where: "hook",
								what: `has ${words} words; a cover reads best with ${HOOK_LAYOUT.minWords}–${HOOK_LAYOUT.maxWords}`,
							},
						]
					: []),
			],
		};
	});

/**
 * Writes the cover and records it, under the post's lock. A file there that isn't the recorded
 * cover (one made by hand, or edited) is kept unless `force`.
 */
const saveCover = (
	ctx: Context,
	slug: string,
	platform: CoverPlatform,
	png: Uint8Array,
	cover: Omit<Cover, "file" | "hash">,
	force: boolean,
) =>
	updatePost(ctx, slug, "cover render", (current) =>
		Effect.gen(function* () {
			const file = join(postDir(ctx, slug), coverFile(platform));
			const onDisk = existsSync(file) ? yield* fileHash(file) : undefined;
			if (onDisk !== undefined && onDisk !== current.covers?.[platform]?.hash && !force) {
				return yield* fail(
					"conflict",
					`${file} isn't the cover shorts-studio last drew (it was made or edited by hand), so it was kept.`,
					`Move it out of covers/ to keep it, or replace it with --force.`,
				);
			}
			yield* ensureDir(dirname(file));
			// Written before post.json: if that write then fails, the next run finds a file the
			// record doesn't match and asks for --force, which is safe, never a lost cover.
			yield* writeFileAtomic(file, png);
			const recorded: Cover = { ...cover, file: coverFile(platform), hash: hashBytes(png) };
			return { ...current, covers: { ...current.covers, [platform]: recorded } };
		}),
	);

export const coverRender = defineOperation({
	name: "cover_render",
	description:
		"Draw a platform's cover: the hook over a picture without captions, 1080×1920 PNG in covers/<platform>.png, recorded in post.json. The picture is the video at a moment (at, zoom included) or a beat's picture as it is (beat; its still image, else its clip's middle frame); with neither, the platform's last cover's picture. The hook is text when given, else the platform's copy hook (copy set), else the script's. Drawn in the brand's look.coverLayout unless layout. For Instagram the hook must lie in the centred 1080×1440 its profile grid shows (grid); for TikTok that's a warning. Keeps a covers/<platform>.png it didn't draw unless force.",
	params: {
		post: p.string("Post slug"),
		platform: p.literals(CoverPlatform.literals, "instagram, tiktok or youtube"),
		at: p.optional(
			p.string("The moment of the video to draw: seconds (12.3), 0:12.3, or a frame (370f)"),
		),
		beat: p.optional(p.int("A beat's picture as it is, not zoomed (0-based)")),
		text: p.optional(p.string("The hook, in place of the copy's or the script's")),
		layout: p.optional(p.string("A cover layout, in place of the brand's look.coverLayout")),
		force: p.boolean("Replace a covers/<platform>.png that shorts-studio didn't draw"),
	},
	output: Schema.Struct({
		platform: CoverPlatform,
		file: Schema.String,
		hook: Schema.String,
		hookFrom: HookSource,
		layout: Schema.String,
		picture: CoverPicture,
		/** The part a profile grid shows, in the cover's pixels: Instagram and TikTok. */
		grid: Schema.optionalKey(
			Schema.Struct({ x: Schema.Int, y: Schema.Int, width: Schema.Int, height: Schema.Int }),
		),
		warnings: Schema.Array(Problem),
		...OutboxField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["at", "beat", "text"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("cover_render")(function* (input, ctx) {
		if (input.at !== undefined && input.beat !== undefined) {
			return yield* fail(
				"usage",
				"cover render takes --at or --beat, not both.",
				"--at <time> draws the video at that moment; --beat <n> a beat's picture as it is.",
			);
		}
		const post = yield* readPost(ctx, input.post);
		const hook = hookOf(post, input.platform, input.text);
		if (hook === undefined) {
			return yield* fail(
				"usage",
				`${post.slug} has no hook for its ${PLATFORM_NAMES[input.platform]} cover.`,
				`Give one with --text "<hook>", or save it: copy set --post ${post.slug} --platform ${input.platform} --hook "<hook>", or script set --post ${post.slug} --hook "<hook>".`,
			);
		}
		const shot = yield* chooseShot(ctx, post, input.platform, input);
		const look = resolveLook(ctx.brand.look);
		const layout = yield* layoutNamed(ctx, input.layout ?? look.coverLayout, "cover", look);
		const fonts = yield* loadTextFonts(ctx, look);
		// The same cover, for the steps that draw it again with another hook or layout.
		const sameCover = definedArgs({ ...input, force: input.force || undefined });
		const checked = yield* checkHook(hook.hook, layout, look, fonts, input.platform);
		if (checked.problems.length > 0) {
			return yield* failWithProblems(
				`${post.slug}'s ${PLATFORM_NAMES[input.platform]} cover can't be drawn:\n${problemLines(checked.problems)}${outgrownNote(checked.outgrown, "cover")}`,
				"Shorten the hook (--text, copy set or script set --hook), or pick another layout (--layout; layout list).",
				checked.problems,
				[
					agentStep("cover_render", { ...sameCover, text: "<hook>" }, { note: "a hook that fits" }),
					agentStep(
						"cover_render",
						{ ...sameCover, layout: "<layout>" },
						{ or: true, note: "a cover layout from layout list" },
					),
				],
			);
		}
		const picturePng = yield* drawShot(ctx, post, shot);
		const png = yield* (yield* LayoutDrawer).draw({
			layout,
			look,
			fonts,
			text: { title: hook.hook },
			size: COVER.size,
			photo: { bytes: picturePng, position: CENTRE },
		});
		const saved = yield* saveCover(
			ctx,
			post.slug,
			input.platform,
			png,
			{
				hook: hook.hook,
				hookFrom: hook.from,
				picture: shot.record,
				layout: layout.name,
				look: yield* coverLookOf(ctx, layout, hook.hook),
				at: ctx.now().toISOString(),
			},
			input.force,
		);
		const next = yield* nextOf(ctx, saved);
		const othersClip = shot.picture.kind === "clip" && clipsFromOthers([shot.beat]).length > 0;
		return {
			platform: input.platform,
			file: join(postDir(ctx, post.slug), coverFile(input.platform)),
			hook: hook.hook,
			hookFrom: hook.from,
			layout: layout.name,
			picture: shot.record,
			...(input.platform === "youtube" ? {} : { grid: GRID_AREA }),
			warnings: [
				...checked.warnings,
				...(othersClip
					? [
							{
								where: `beat ${shot.beat.index}, clip`,
								what: "is someone else's video: publishing it is the user's responsibility",
							},
						]
					: []),
			],
			...(yield* syncOutbox(ctx, post.slug, "cover render")),
			...(checked.cutWords.length === 0
				? next
				: nextFields([
						agentStep(
							"cover_render",
							{ ...sameCover, text: "<hook>" },
							{
								note: "a word is cut (see warnings): a hook that fits. It can stay if the user has seen it and is happy",
							},
						),
						...next.nextSteps,
					])),
		};
	}),
	render: (o) =>
		[
			`Drew the ${PLATFORM_NAMES[o.platform]} cover in ${o.file}: "${o.hook}" (from ${HOOK_FROM[o.hookFrom]}), ${o.layout}, beat ${o.picture.beat}${o.picture.frame === undefined ? " as it is" : ` at frame ${o.picture.frame}`}.`,
			...(o.grid === undefined
				? []
				: [`The profile grid shows ${o.grid.width}×${o.grid.height} of it, from y ${o.grid.y}.`]),
			...(o.warnings.length === 0 ? [] : ["Warnings:", problemLines(o.warnings)]),
			...outboxWarningLines(o.outboxWarning),
			`Next: ${o.next}`,
		].join("\n"),
});
