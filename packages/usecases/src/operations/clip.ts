// `clip import` and `clip remove`: the user's own video on a beat, in place of its image.
//
// A clip is converted once, into a working copy in the post's `clips/` named by the original, its
// start and the way it was converted, so the same clip from the same start is never converted
// twice. Converting is a render's work: it holds the post's render lock and a render slot.

import { existsSync, renameSync, rmSync } from "node:fs";
import { basename, join, posix } from "node:path";
import {
	coversBeat,
	framesAvailable,
	latestStartFor,
	onFrame,
	workingSize,
} from "@shorts-studio/domain/clip";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { ClipSound, type Focus } from "@shorts-studio/domain/manifest/beat-media";
import type { BeatClip } from "@shorts-studio/domain/manifest/clip";
import { FRAME, frameOf, framesOf } from "@shorts-studio/domain/manifest/numbers";
import { type Beat, mapBeats, Origin, type Post } from "@shorts-studio/domain/post";
import { CENTRE } from "@shorts-studio/domain/render/numbers";
import { Effect, Schema, Struct } from "effect";
import type { Context } from "../context.ts";
import { ensureDir, fileHash, fileStep } from "../files.ts";
import { inputFile, RELATIVE_PATH } from "../inputs.ts";
import { defineOperation, p, type RunMode } from "../operation.ts";
import { postDir, readPost, refuseArchived, updatePost } from "../post-store.ts";
import { type ClipProbe, ClipTools } from "../render/ports.ts";
import { withRender } from "../slots.ts";
import { NextFields, nextOf } from "./post.ts";

export const CLIPS_DIR = "clips";

const secondsText = (s: number): string => `${Number(s.toFixed(2))} s`;

/** `--focus x,y`: fractions of the clip's width and height, 0.5,0.5 at the centre. */
export const focusOf = (text: string | undefined): Effect.Effect<Focus, ShortsError> => {
	if (text === undefined) return Effect.succeed(CENTRE);
	const [x, y, ...rest] = text.split(",").map((part) => Number(part.trim()));
	const isFraction = (n: number | undefined): n is number =>
		n !== undefined && Number.isFinite(n) && n >= 0 && n <= 1;
	return isFraction(x) && isFraction(y) && rest.length === 0
		? Effect.succeed({ x, y })
		: Effect.fail(
				fail(
					"usage",
					`--focus ${text} isn't two fractions of the clip, like 0.5,0.5.`,
					"Give x,y between 0 and 1: 0 is the left or top edge, 0.5 the centre, 1 the right or bottom.",
				),
			);
};

/** The beat `index` of `post`, or a usage error naming the beats there are. */
export const beatOf = (post: Post, index: number): Effect.Effect<Beat, ShortsError> => {
	const beat = post.beats?.items.find((b) => b.index === index);
	return beat !== undefined
		? Effect.succeed(beat)
		: Effect.fail(
				fail(
					"usage",
					`No beat ${index} in ${post.slug}.`,
					post.beats === undefined
						? `Plan the beats first: beat plan --post ${post.slug}`
						: `See them with: post show --post ${post.slug}`,
				),
			);
};

/**
 * The refusal for a beat with an AI clip paid for and not on the beat yet: `command` would drop
 * it. Its fix finishes the clip at no cost.
 */
export const clipRequestHeld = (slug: string, beat: Beat, command: string): ShortsError =>
	fail(
		"conflict",
		`Beat ${beat.index} has an AI clip already paid for and not on the beat yet, so ${command} changed nothing.`,
		`Run ${fetchClipCommand(slug, beat.index)} first: it finishes that clip at no cost.`,
	);

/** Fails while `beat` has an AI clip paid for and not on the beat yet (`clipRequestHeld`). */
export const refuseClipRequest = (
	slug: string,
	beat: Beat,
	command: string,
): Effect.Effect<void, ShortsError> =>
	beat.clipRequest === undefined ? Effect.void : Effect.fail(clipRequestHeld(slug, beat, command));

/** The run of `clip animate` that fetches or converts a beat's saved clip request, at no cost. */
export const fetchClipCommand = (slug: string, beat: number): string =>
	`clip animate --post ${slug} --beat ${beat}`;

/** What a too-short clip can do instead, as a fix: start earlier, a shorter beat, or hold. */
const coverFixes = (probe: ClipProbe, beat: Beat): string => {
	const latest = latestStartFor(probe.durationSec, beat);
	return [
		...(latest === undefined ? [] : [`start earlier, at most --from ${Number(latest.toFixed(3))}`]),
		"cut the beats so this one is shorter (beat plan)",
		"or pass --hold to keep its last frame still for the rest of the beat",
	].join("; ");
};

/** Fails unless the clip, from `from`, can fill the beat as asked. Nothing's converted before. */
const checkFits = (
	input: { readonly sound: ClipSound; readonly hold: boolean },
	source: string,
	probe: ClipProbe,
	from: number,
	beat: Beat,
): Effect.Effect<void, ShortsError> => {
	const name = basename(source);
	if (frameOf(from) >= frameOf(probe.durationSec)) {
		return Effect.fail(
			fail(
				"usage",
				`--from ${from} is past the end of ${name}, which lasts ${secondsText(probe.durationSec)}.`,
				"Give a start within the clip.",
			),
		);
	}
	const frames = framesAvailable(probe.durationSec, from);
	if (!coversBeat({ frames, hold: input.hold }, beat)) {
		return Effect.fail(
			fail(
				"usage",
				`Beat ${beat.index} lasts ${secondsText(framesOf(beat) / FRAME.fps)}, and ${name} has only ${secondsText(frames / FRAME.fps)} from ${secondsText(from)}, so nothing was imported.`,
				`To use it: ${coverFixes(probe, beat)}.`,
			),
		);
	}
	if (input.sound === "under" && !probe.hasSound) {
		return Effect.fail(
			fail("usage", `${name} has no sound to play under.`, "Leave --sound out: it's muted."),
		);
	}
	if (probe.colours.kind === "unknown") {
		return Effect.fail(
			fail(
				"missing-tool",
				`${name} can't be converted: ${probe.colours.why}.`,
				"Export it as SDR first (on an iPhone: share it with Most Compatible, or turn off HDR Video), then import that.",
			),
		);
	}
	return Effect.void;
};

/** What the user should know about how the clip will look. */
const notesOn = (probe: ClipProbe): ReadonlyArray<string> => {
	const size = workingSize(probe);
	const share = (kept: number) => `${Math.round(kept * 100)} %`;
	return [
		...(size.keptWidth < 0.9 ? [`the crop keeps about ${share(size.keptWidth)} of its width`] : []),
		...(size.keptHeight < 0.9
			? [`the crop keeps about ${share(size.keptHeight)} of its height`]
			: []),
		...(size.scale > 1.05
			? [`it's ${probe.width}×${probe.height}, so it's enlarged ${size.scale.toFixed(1)}×`]
			: []),
		...(probe.colours.kind === "hdr" ? ["it's HDR, converted to SDR"] : []),
	];
};

/**
 * The working copy's name: the original's hash, its start frame and the way it's converted. The
 * same clip from the same start shares one copy, and a new way of converting makes a new one.
 */
export const workingCopyOf = (sourceHash: string, from: number, convertVersion: number): string =>
	posix.join(CLIPS_DIR, `${sourceHash.slice(0, 16)}-f${frameOf(from)}-c${convertVersion}.mp4`);

/**
 * Makes the working copy, or counts the frames of the one already there. Writes to a temporary
 * name first, so a stopped conversion never leaves a copy that looks finished.
 */
export const ensureWorkingCopy = Effect.fnUntraced(function* (
	dir: string,
	source: string,
	from: number,
	file: string,
) {
	const tools = yield* ClipTools;
	const target = join(dir, file);
	if (existsSync(target)) return { frames: yield* tools.frames(target), reused: true };
	yield* ensureDir(join(dir, CLIPS_DIR));
	const converting = `${target}.converting.mp4`;
	const { frames } = yield* tools.convert({ input: source, from, output: converting }).pipe(
		Effect.tap(() =>
			fileStep(() => renameSync(converting, target), `Check that ${dir} is writable.`),
		),
		Effect.ensuring(Effect.sync(() => rmSync(converting, { force: true }))),
	);
	return { frames, reused: false };
});

/** Puts `clip` on `beat`, unless the beats were cut again while the clip was converting. */
const attachClip = (ctx: Context, slug: string, beat: Beat, clip: BeatClip) =>
	updatePost(ctx, slug, "clip import", (current) => {
		const now = current.beats?.items.find((b) => b.index === beat.index);
		if (now?.start !== beat.start || now.end !== beat.end) {
			return Effect.fail(
				fail(
					"conflict",
					`${slug}'s beats were cut again while the clip was converting, so beat ${beat.index} isn't the beat it was. Its working copy is kept in ${CLIPS_DIR}/.`,
					`See the beats with post show --post ${slug}, then run clip import again: it reuses the copy.`,
				),
			);
		}
		return Effect.succeed(mapBeats(current, (b) => (b.index === beat.index ? { ...b, clip } : b)));
	});

export const clipImport = defineOperation({
	name: "clip_import",
	description:
		"Use a video (your own footage, or someone else's with origin others) on one beat, in place of its image. It's converted once into clips/ (upright, 30 fps, SDR, at most 60 s from --from) and shown cropped to 1080×1920 at --focus, with no zoom or pan, for exactly the beat's frames. Its own sound is muted unless --sound under. A clip shorter than its beat is refused unless --hold keeps its last frame.",
	params: {
		post: p.string("Post slug"),
		beat: p.int("Beat index"),
		file: p.string(`Path to a video file; ${RELATIVE_PATH}`),
		origin: p.literals(Origin.literals, "Who made the video: mine, others (a saved reel) or ai"),
		from: p.optional(p.number("Where in the video to start, in seconds (default 0)")),
		focus: p.optional(
			p.string("Where to centre the crop, as x,y fractions of the video (default 0.5,0.5)"),
		),
		sound: p.optional(
			p.literals(ClipSound.literals, "The video's own sound: mute (default) or under the audio"),
		),
		hold: p.boolean("Keep the last frame still when the video is shorter than the beat"),
	},
	output: Schema.Struct({
		file: Schema.String,
		beat: Schema.Int,
		frames: Schema.Int,
		/** The working copy was already there, from the same video and start. */
		reused: Schema.Boolean,
		/** How the clip will look: cropped, enlarged, converted from HDR. */
		notes: Schema.Array(Schema.String),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["beat", "file", "from", "focus", "hold"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("clip_import")(function* (input, ctx, mode: RunMode) {
		const source = yield* inputFile(input.file, "Check the path and try again.");
		const focus = yield* focusOf(input.focus);
		const sound = input.sound ?? "mute";
		if (input.from !== undefined && input.from < 0) {
			return yield* fail("usage", `--from ${input.from} is before the start.`, "Give 0 or more.");
		}
		const from = onFrame(input.from ?? 0);
		const post = yield* readPost(ctx, input.post);
		yield* refuseArchived(post, "clip import");
		const beat = yield* beatOf(post, input.beat);
		yield* refuseClipRequest(post.slug, beat, "clip import");
		const tools = yield* ClipTools;
		const probe = yield* tools.probe(source);
		if (probe === undefined) {
			return yield* fail(
				"usage",
				`${source} has no video.`,
				"Choose a video file. For a still image, use image import.",
			);
		}
		yield* checkFits({ sound, hold: input.hold }, source, probe, from, beat);
		const sourceHash = yield* fileHash(source);
		const file = workingCopyOf(sourceHash, from, tools.convertVersion);
		const dir = postDir(ctx, input.post);

		return yield* withRender(ctx, input.post, "clip import", mode, (inSlot) =>
			Effect.gen(function* () {
				ctx.log(`Converting ${basename(source)} for beat ${beat.index}…`);
				const copy = yield* inSlot(ensureWorkingCopy(dir, source, from, file));
				// The probe's length can be a frame longer than what converting gives.
				if (!coversBeat({ frames: copy.frames, hold: input.hold }, beat)) {
					return yield* fail(
						"usage",
						`Beat ${beat.index} needs ${framesOf(beat)} frames, and ${basename(source)} gave only ${copy.frames} from ${secondsText(from)}. Its working copy is kept in ${CLIPS_DIR}/.`,
						`To use it: ${coverFixes(probe, beat)}.`,
					);
				}
				const clip: BeatClip = {
					file,
					hash: yield* fileHash(join(dir, file)),
					sourceHash,
					source: basename(source),
					from,
					frames: copy.frames,
					hasSound: probe.hasSound,
					focus,
					sound,
					...(input.hold ? { hold: true } : {}),
					origin: input.origin,
				};
				const written = yield* attachClip(ctx, input.post, beat, clip);
				return {
					file: join(dir, file),
					beat: beat.index,
					frames: copy.frames,
					reused: copy.reused,
					notes: notesOn(probe),
					...(yield* nextOf(ctx, written)),
				};
			}),
		);
	}),
	render: (o) =>
		[
			`${o.reused ? "Reused" : "Converted"} ${o.file} for beat ${o.beat} (${o.frames} frames).`,
			...o.notes.map((note) => `  Note: ${note}.`),
			`Next: ${o.next}`,
		].join("\n"),
});

export const clipRemove = defineOperation({
	name: "clip_remove",
	description:
		"Take the clip off a beat, so it shows its image again. The working copy stays in clips/, so clip import can put it back without converting again.",
	params: {
		post: p.string("Post slug"),
		beat: p.int("Beat index"),
	},
	output: Schema.Struct({
		beat: Schema.Int,
		/** False when the beat had no clip. */
		removed: Schema.Boolean,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	perPost: ["beat"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("clip_remove")(function* (input, ctx) {
		const post = yield* readPost(ctx, input.post);
		yield* refuseArchived(post, "clip remove");
		const beat = yield* beatOf(post, input.beat);
		if (beat.clip === undefined) {
			return { beat: beat.index, removed: false, ...(yield* nextOf(ctx, post)) };
		}
		const written = yield* updatePost(ctx, input.post, "clip remove", (current) =>
			Effect.succeed(
				mapBeats(current, (b) => (b.index === input.beat ? Struct.omit(b, ["clip"]) : b)),
			),
		);
		return { beat: beat.index, removed: true, ...(yield* nextOf(ctx, written)) };
	}),
	render: (o) =>
		`${o.removed ? `Took the clip off beat ${o.beat}.` : `Beat ${o.beat} has no clip.`}\nNext: ${o.next}`,
});
