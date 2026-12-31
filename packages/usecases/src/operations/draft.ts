// `draft render`: the draft video the user reviews, as a 1080×1920 MP4. Each beat shows its
// image, which moves the way its story moment calls for, or its clip. Captions timed to the words
// are burned in, over the post's audio.
//
// It also writes `captions.srt` for CapCut desktop. It skips the work when the draft is up to
// date with the post's own inputs and the caption look, and keeps a reviewed draft whose look
// alone changed, since rendering again would need a new review.
//
// The video, its captions and its record in post.json change together, once the render is done. The
// record says what this run rendered, even if the post changed meanwhile.

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { toSrt } from "@shorts-studio/domain/captions";
import {
	agentStep,
	beatsNamed,
	fail,
	fileHash,
	MediaTools,
	type NextStep,
	Problem,
	problemLines,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import {
	currentReview,
	defineOperation,
	draftBeatsOf,
	draftSoundWarning,
	type Freshness,
	freshnessOf,
	type InRenderSlot,
	OutboxField,
	outboxWarningLines,
	type Post,
	p,
	postDir,
	type RunMode,
	readPost,
	refuseArchived,
	resolveLook,
	SoundWarningField,
	soundWarningLines,
	syncOutbox,
	updatePost,
	withRender,
} from "@shorts-studio/manifest";
import { Effect, Schema } from "effect";
import { clipProblems } from "../clip-problems.ts";
import { beatHintsOf, hasHints } from "../draft-hints.ts";
import { draftProblems } from "../draft-problems.ts";
import { loadTextFonts } from "../fonts.ts";
import { captionLayoutOf } from "../layouts.ts";
import { LengthWarningsField, lengthWarningLines, postLengthWarnings } from "../length-warnings.ts";
import { postCaptions } from "../post-captions.ts";
import {
	captionStyle,
	draftInputHash,
	draftLook,
	keepsReviewedDraft,
	lookOf,
	ownInputsMatch,
	textDrawingOf,
} from "../render/freshness.ts";
import { type DraftText, Renderer } from "../render/ports.ts";
import { renderBeatOf } from "../render-beats.ts";
import { flaggedFix, NextFields, nextFields, nextOf, nextStep } from "./post.ts";

const DRAFT_FILE = "draft.mp4";
const CAPTIONS_FILE = "captions.srt";

/** For a draft whose post got other audio, or another bed, while it rendered. */
const EARLIER_AUDIO =
	"This draft plays the post's earlier audio: other audio came in while it rendered. Don't show it to the user as the one with the new audio; follow the next steps, which end in a new draft.";

/**
 * Fails unless every clip can be shown: its working copy is there, and it covers its beat, which
 * can have grown since the clip was imported.
 */
const checkClips = (post: Post, clips: Freshness["clips"]) => {
	if (clips.length === 0) return Effect.void;
	const problems = clipProblems(post.slug, post.beats?.items ?? [], clips);
	const reason = clips.some(({ why }) => why === "file-gone") ? "not-found" : "conflict";
	return Effect.fail(
		fail(
			reason,
			`${post.slug} can't be rendered: ${problems.map(({ what }) => what).join("; ")}.`,
			`To fix it: ${problems.map(({ fix }) => fix).join("; ")}.`,
		),
	);
};

/**
 * Fails before anything is written unless every part the draft shows is there and up to date, so a
 * render never shows an old image, or words from other audio. A missing image says how to make it.
 */
const checkUpToDate = (ctx: Context, post: Post) =>
	Effect.gen(function* () {
		const fresh = yield* freshnessOf(ctx, post);
		yield* checkClips(post, fresh.clips);
		const missing = fresh.images.filter(({ why }) => why === "none" || why === "file-gone");
		if (missing.length > 0) {
			// A flagged beat's own request is skipped, so a plain image generate wouldn't make it.
			const flagged = missing.filter((image) => image.flagged === true).map(({ beat }) => beat);
			const fixes = missing
				.filter((image) => image.flagged !== true)
				.map(({ beat, imported }) =>
					imported
						? `image import --post ${post.slug} --beat ${beat} --file <image>`
						: `image generate --post ${post.slug} --beat ${beat} --dry-run`,
				);
			const makeThem = `Make ${fixes.length === 1 ? "it" : "them"} first: ${fixes.join("; ")}`;
			return yield* fail(
				"not-found",
				`${post.slug} has no image file for ${beatsNamed(missing.map(({ beat }) => beat))}, so nothing was rendered.`,
				[
					...(flagged.length === 0 ? [] : [`${flaggedFix(post.slug, flagged)}.`]),
					...(fixes.length === 0 ? [] : [makeThem]),
				].join(" "),
			);
		}
		const outOfDate = [
			...(fresh.transcript === "other-audio" ? ["the transcript was made from other audio"] : []),
			...(fresh.beats === "stale"
				? [
						`the beats were cut from ${post.audio?.kind === "music" ? "earlier audio" : "an earlier transcript"}`,
					]
				: []),
			...(["changed", "pending"] as const).flatMap((why) => {
				const beats = fresh.images.filter((image) => image.why === why).map(({ beat }) => beat);
				if (beats.length === 0) return [];
				return why === "changed"
					? [`the image of ${beatsNamed(beats)} no longer matches its prompt and seed`]
					: [
							`${beatsNamed(beats)} ${beats.length === 1 ? "has" : "have"} an image request in flight, which image generate picks up without paying again`,
						];
			}),
		];
		if (outOfDate.length > 0) {
			return yield* fail(
				"stale",
				`${post.slug} can't be rendered yet: ${outOfDate.join("; ")}.`,
				yield* nextStep(ctx, post),
			);
		}
	});

/**
 * The text a draft shows: the transcript's words grouped into captions with the post's caption
 * edits, the brand's look, its caption layout and font files, and the hook. Music has no words to
 * show. The CapCut overlay and previews draw the same text. Fails before anything is drawn when a
 * font or the layout can't be used.
 */
export const draftText = (ctx: Context, post: Post) =>
	Effect.map(draftTextAndCaptions(ctx, post), ({ text }) => text);

/** The draft's text, and its captions with each word's number in the transcript, for checks. */
export const draftTextAndCaptions = Effect.fnUntraced(function* (ctx: Context, post: Post) {
	const renderer = yield* Renderer;
	const look = resolveLook(ctx.brand.look);
	const { captions } = yield* postCaptions(ctx, post);
	const text: DraftText = {
		groups: captions,
		style: captionStyle(ctx, look),
		hook: post.script?.hook,
		look,
		layout: yield* captionLayoutOf(ctx, look, renderer.text),
		fonts: yield* loadTextFonts(ctx, look),
	};
	return { text, captions };
});

/** The look of a draft drawn from `text`: the fonts' bytes as read for this render. */
export const lookOfText = Effect.fnUntraced(function* (text: DraftText) {
	const renderer = yield* Renderer;
	const inputs = {
		text: renderer.text,
		textVersion: yield* renderer.textVersion,
		style: text.style,
		layout: text.layout,
		fonts: text.fonts.hash,
	};
	// Only Takumi's look depends on the texts: with libass, this doesn't measure them.
	const drawing =
		renderer.text === "takumi" ? yield* textDrawingOf(text, text.groups, text.hook) : {};
	return lookOf(inputs, drawing);
});

/** What to do about a draft rendered with problems, before the user is asked to review it. */
const checkStep = (slug: string) =>
	agentStep(
		"draft_check",
		{ post: slug },
		{
			note: "before the user reviews: it says how to fix each problem; then render again. Skip it once the user has seen them and is happy",
		},
	);

/**
 * A draft's problems as `draft render` returns them, and the post's next steps after them. Once
 * the user approves the draft its captions can't be fixed, so the agent looks first.
 */
const problemFields = (
	slug: string,
	found: Found,
	next: { readonly next: string; readonly nextSteps: ReadonlyArray<NextStep> },
) => ({
	...foundFields(found),
	...(found.problems.length > 0 ? nextFields([checkStep(slug), ...next.nextSteps]) : next),
});

type Found = Pick<Effect.Success<ReturnType<typeof draftProblems>>, "problems" | "notChecked">;

/** What was found, without what to do about it. */
const foundFields = ({ problems, notChecked }: Found) => ({
	...(notChecked.length > 0 ? { notChecked } : {}),
	...(problems.length > 0 ? { problems } : {}),
});

/**
 * The run itself, under the post's render lock: it reads the post again there, and holds a render
 * slot only while ffmpeg runs.
 */
const runDraftRender = Effect.fnUntraced(function* (
	input: { readonly post: string; readonly force: boolean },
	ctx: Context,
	inSlot: InRenderSlot,
) {
	const post = yield* readPost(ctx, input.post);
	yield* refuseArchived(post, "draft render");
	const dir = postDir(ctx, input.post);
	const beats = post.beats?.items ?? [];
	if (post.audio === undefined || beats.length === 0) {
		return yield* fail(
			"not-found",
			`${input.post} isn't ready to render: it needs audio, beats and an image or clip for every beat.`,
			yield* nextStep(ctx, post),
		);
	}
	yield* checkUpToDate(ctx, post);
	const renderer = yield* Renderer;
	const media = yield* MediaTools;
	// Read once, so the hash recorded and the frames rendered come from the same hints.
	const hints = yield* beatHintsOf(ctx, post);
	const inputHash = draftInputHash(post, renderer.videoVersion, hints);
	const look = yield* draftLook(ctx, post);
	const existing = post.draft;
	if (
		!input.force &&
		existing !== undefined &&
		existsSync(join(dir, existing.file)) &&
		ownInputsMatch(ctx, post, renderer.videoVersion, hints)
	) {
		// Rendering again would clear the user's review, which a new look alone shouldn't do.
		const lookChanged = existing.look?.hash !== look.hash;
		if (!lookChanged || keepsReviewedDraft(post)) {
			// A draft the user already reviewed isn't questioned again. A check that can't run (its
			// transcript is gone) doesn't stop an up-to-date draft either.
			const found =
				currentReview(post) !== undefined
					? { problems: [], notChecked: [] }
					: yield* draftTextAndCaptions(ctx, post).pipe(
							Effect.flatMap((shown) => draftProblems(ctx, post, shown, renderer.text)),
							Effect.catch((error) =>
								Effect.succeed({ problems: [], notChecked: [`its text: ${error.message}`] }),
							),
						);
			return {
				file: join(dir, existing.file),
				durationSec: existing.durationSec,
				skipped: true,
				...(lookChanged ? { lookChanged } : {}),
				...postLengthWarnings(post),
				...draftSoundWarning(post),
				...problemFields(post.slug, found, yield* nextOf(ctx, post)),
			};
		}
	}

	const shown = yield* draftTextAndCaptions(ctx, post);
	const { text } = shown;
	// The same checks as draft check, so every render reports what the edits broke.
	const found = yield* draftProblems(ctx, post, shown, renderer.text);
	const { missingLetters } = found;
	if (missingLetters.length > 0) {
		ctx.log(
			`No font file has ${missingLetters.join(" ")}: ${renderer.text === "takumi" ? "they show as boxes" : "libass takes them from a system font"}. Add a font that has them (font add) and name it in brand.json's look.`,
		);
	}
	const drawnLook = yield* lookOfText(text);
	const sound = { hash: post.audio.hash, origin: post.audio.origin };

	// The render lock keeps these names to one run at a time.
	const video = "draft.rendering.mp4";
	const srt = "captions.rendering.srt";
	ctx.log(`Rendering ${beats.length} beats, ${post.audio.durationSec.toFixed(1)} s…`);
	const { updated, durationSec } = yield* Effect.gen(function* () {
		// The renderer writes captions.ass beside the post, so it runs under the post's lock too.
		yield* inSlot(
			renderer.render({
				cwd: dir,
				beats: beats.map((b, i) => renderBeatOf(b, false, hints[i])),
				audio: post.audio?.file,
				music: post.music?.file,
				text,
				output: video,
			}),
		);
		yield* writeFileAtomic(join(dir, srt), toSrt(text.groups));
		const durationSec = yield* media.duration(join(dir, video));
		const hash = yield* fileHash(join(dir, video));
		const updated = yield* updatePost(
			ctx,
			input.post,
			"draft render",
			(current) =>
				Effect.succeed({
					...current,
					draft: {
						file: DRAFT_FILE,
						hash,
						inputHash,
						rendererVersion: renderer.videoVersion,
						durationSec,
						look: drawnLook,
						// The beats this run rendered, not `current`'s: they may have been cut again meanwhile.
						beats: draftBeatsOf(beats),
						...(hasHints(hints) ? { hinted: true as const } : {}),
						// Like the beats, the audio this run rendered, not `current`'s.
						sound,
					},
				}),
			[
				{ staged: join(dir, video), file: join(dir, DRAFT_FILE) },
				{ staged: join(dir, srt), file: join(dir, CAPTIONS_FILE) },
			],
		);
		return { updated, durationSec };
	}).pipe(
		Effect.ensuring(
			Effect.sync(() => {
				for (const file of [video, srt]) rmSync(join(dir, file), { force: true });
			}),
		),
	);
	const playsEarlierAudio =
		updated.audio?.hash !== post.audio.hash || updated.music?.hash !== post.music?.hash;
	const next = yield* nextOf(ctx, updated);
	return {
		file: join(dir, DRAFT_FILE),
		durationSec,
		skipped: false,
		...(missingLetters.length > 0 ? { missingLetters } : {}),
		...postLengthWarnings(updated),
		...draftSoundWarning(updated),
		// Its problems are still listed, but the check ends in rendering again, which the new audio's
		// own steps come before.
		...(playsEarlierAudio
			? { earlierAudio: EARLIER_AUDIO, ...foundFields(found), ...next }
			: problemFields(input.post, found, next)),
	};
});

export const draftRender = defineOperation({
	name: "draft_render",
	description:
		"Render the post's draft video (1080×1920, 30 fps). Each beat's image moves as its story moment calls for, or its clip plays cropped at its focus, with burned-in captions, the optional hook title and the audio. Also writes captions.srt for CapCut. Skips the work when the draft is up to date. Lists what draft check finds (problems), such as a link too wide for its captions, until the user reviews the draft, and renders anyway. Warns when the post runs past a platform's limit (lengthWarnings) and when it plays someone else's sound (soundWarning): tell the user. Says when other audio came in while it rendered, so the draft plays the earlier one (earlierAudio).",
	params: {
		post: p.string("Post slug"),
		force: p.boolean("Render again even if the draft is up to date"),
	},
	output: Schema.Struct({
		file: Schema.String,
		durationSec: Schema.Finite,
		skipped: Schema.Boolean,
		/**
		 * Skipped although the look changed since the render, because the user already reviewed
		 * this draft; `--force` renders it with the new look, and the user reviews it again.
		 */
		lookChanged: Schema.optionalKey(Schema.Boolean),
		/** Letters of the captions and hook no font file has; see the log for how they were drawn. */
		missingLetters: Schema.optionalKey(Schema.Array(Schema.String)),
		/** What draft check finds in a draft the user hasn't reviewed; it rendered anyway. */
		problems: Schema.optionalKey(Schema.Array(Problem)),
		/** Checks that couldn't run here, and why. */
		notChecked: Schema.optionalKey(Schema.Array(Schema.String)),
		/** Other audio came in while it rendered, and the draft plays the earlier one. */
		earlierAudio: Schema.optionalKey(Schema.String),
		...LengthWarningsField,
		...SoundWarningField,
		...OutboxField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("draft_render")(function* (input, ctx, mode: RunMode) {
		// Read first outside the lock: a post that isn't there has no folder to lock.
		yield* readPost(ctx, input.post);
		const rendered = yield* withRender(ctx, input.post, "draft render", mode, (inSlot) =>
			runDraftRender(input, ctx, inSlot),
		);
		// Also when skipped: a copy that failed before is made now. After the render lock, so a
		// long copy never holds up the next render.
		return { ...rendered, ...(yield* syncOutbox(ctx, input.post, "draft render")) };
	}),
	render: (o) => {
		const head = o.lookChanged
			? `Kept the reviewed draft, though the caption look changed since (draft render --force renders it again, and it needs a new review)`
			: o.skipped
				? "Draft is up to date"
				: "Rendered";
		const missing =
			o.missingLetters === undefined
				? ""
				: `\nNo font file has ${o.missingLetters.join(" ")}: add one with them (font add).`;
		const problems =
			o.problems === undefined
				? ""
				: `\nIt has ${o.problems.length} ${o.problems.length === 1 ? "problem" : "problems"} (draft check says how to fix them):\n${problemLines(o.problems)}`;
		const notChecked = (o.notChecked ?? []).map((why) => `\nNot checked: ${why}`).join("");
		const warnings = [
			...(o.earlierAudio === undefined ? [] : [o.earlierAudio]),
			...lengthWarningLines(o.lengthWarnings),
			...soundWarningLines(o.soundWarning),
			...outboxWarningLines(o.outboxWarning),
		].map((line) => `\n${line}`);
		return `${head}: ${o.file} (${o.durationSec.toFixed(1)} s)${missing}${problems}${notChecked}${warnings.join("")}\nNext: ${o.next}`;
	},
});
