// Whether a post's draft, clips and carousel still match its inputs: what the draft is made from,
// its look, and render's share of the post's freshness. Part of the Freshness service
// (manifest/freshness.ts).

import { existsSync } from "node:fs";
import { join } from "node:path";
import { MUSIC } from "@shorts-studio/domain/audio/numbers";
import { editsFor } from "@shorts-studio/domain/caption-edits";
import { type CaptionStyle, DEFAULT_CAPTION_STYLE } from "@shorts-studio/domain/captions";
import { coversBeat } from "@shorts-studio/domain/clip";
import type { Layout } from "@shorts-studio/domain/layouts";
import { FRAME } from "@shorts-studio/domain/manifest/numbers";
import { type ResolvedLook, resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import { type Beat, currentReview, type Post } from "@shorts-studio/domain/post";
import { TEXT_MOTION } from "@shorts-studio/domain/render/numbers";
import type { CaptionGroup } from "@shorts-studio/domain/story/caption-groups";
import { CAPTION_LIMITS } from "@shorts-studio/domain/story/numbers";
import {
	MIXED_TEXT_ORDER,
	type TextOrder,
	textOrderOf,
} from "@shorts-studio/domain/text-direction";
import { shownHook } from "@shorts-studio/domain/text-timeline";
import { hashOf } from "@shorts-studio/kernel";
import { Effect, Result } from "effect";
import { carouselFreshness } from "../carousel-checks.ts";
import type { Context } from "../context.ts";
import { type BeatHints, hasHints, knownHintsOf, NO_HINTS } from "../draft-hints.ts";
import { loadTextFonts, lookFontsHash } from "../fonts.ts";
import { captionLayoutOf } from "../layouts.ts";
import type { ClipWhy, Freshness } from "../manifest/freshness.ts";
import { postCaptions } from "../post-captions.ts";
import { postDir } from "../post-store.ts";
import { type PictureJob, Renderer, type TextRenderer } from "./ports.ts";
import { WIDE_WORDS_LOOKS, type WideWordsLook, wideWordsLook } from "./wide-words.ts";

/** How captions look and read: the brand's look, and whether words light up as they're spoken. */
export const captionStyle = (ctx: Context, look: ResolvedLook = resolveLook(ctx.brand.look)) => {
	const style: CaptionStyle = {
		font: look.fonts.captions,
		fontSize: look.textSize,
		highlight: ctx.config.captions?.highlight ?? DEFAULT_CAPTION_STYLE.highlight,
		colours: { text: look.colours.text, accent: look.colours.accent },
	};
	return style;
};

/** The caption edits made on the post's transcript as post.json records it; none otherwise. */
export const appliedEdits = (post: Post) =>
	editsFor(post.captionEdits, post.transcript?.hash ?? "");

/**
 * The post's own inputs to its draft: audio, transcript, beats, images, clips, each beat's world
 * draft hints, hook and music bed, plus the video renderer's version. Hashed as named fields, so a
 * later input (a clip, a caption fix, a hint) that an older post doesn't have leaves its hash as it
 * was. What `capcut export` checks.
 */
export const draftInputHash = (post: Post, videoVersion: number, hints: BeatHints): string =>
	hashOf({
		audio: post.audio?.hash,
		audioKind: post.audio?.kind,
		transcript: post.transcript?.hash,
		beats: (post.beats?.items ?? []).map((b, i) => ({
			start: b.start,
			end: b.end,
			image: b.image?.hash,
			moment: b.moment,
			motion: b.motion,
			clip: b.clip && {
				hash: b.clip.hash,
				sourceHash: b.clip.sourceHash,
				from: b.clip.from,
				focus: b.clip.focus,
				sound: b.clip.sound,
				hold: b.clip.hold,
				origin: b.clip.origin,
			},
			// Undefined, so left out of the JSON, for a beat without hints.
			draft: hints[i],
		})),
		hook: post.script?.hook,
		// With how it's mixed: a new level or ducking makes another draft.
		music: post.music && {
			hash: post.music.hash,
			underVoiceLu: MUSIC.underVoiceLu,
			duck: MUSIC.duck,
		},
		// Absent when no edit applies, so a post without edits keeps the hash it had.
		captionEdits: appliedEdits(post),
		videoVersion,
	});

/**
 * The hash drafts recorded before the look was split from the post's own inputs, which mixed
 * both. Kept so their approvals still export. The caption defaults and renderer version are
 * those of that time, written out, so a new default font can't change it.
 */
export const legacyDraftInputHash = (ctx: Context, post: Post): string =>
	hashOf(
		post.audio?.hash,
		post.audio?.kind,
		post.transcript?.hash,
		(post.beats?.items ?? []).map((b) => [b.start, b.end, b.image?.hash, b.moment, b.motion]),
		post.script?.hook,
		{ font: "Arial", fontSize: 80, highlight: ctx.config.captions?.highlight ?? false },
		// RENDERER_VERSION at the time.
		2,
	);

/**
 * Whether the draft was rendered from the post's own inputs as they are now. A draft from before
 * the look split was rendered before clips, music beds and hints existed, so any means it's out of
 * date: its older hash can't see them.
 */
export const ownInputsMatch = (
	ctx: Context,
	post: Post,
	videoVersion: number,
	hints: BeatHints,
): boolean => {
	const draft = post.draft;
	if (draft === undefined) return false;
	if (draft.look !== undefined)
		return draft.inputHash === draftInputHash(post, videoVersion, hints);
	// Its older hash can see neither clips, music beds, caption edits nor hints, all of which came later.
	const hasClips = (post.beats?.items ?? []).some((b) => b.clip !== undefined);
	return (
		!hasClips &&
		!hasHints(hints) &&
		post.music === undefined &&
		appliedEdits(post) === undefined &&
		draft.inputHash === legacyDraftInputHash(ctx, post)
	);
};

/**
 * Whether a reviewed draft keeps its review when only its look changed. A fix request can be the
 * new look itself, so it renders, unless the draft predates the look and its notes are still open.
 */
export const keepsReviewedDraft = (post: Post): boolean => {
	const review = currentReview(post);
	return review !== undefined && (review.decision !== "fix" || post.draft?.look === undefined);
};

/** How a draft's text looks: what draws it, that renderer's version, and one hash of the look. */
export type DraftLook = NonNullable<NonNullable<Post["draft"]>["look"]>;

/** What a draft's look is hashed from. */
export interface LookInputs {
	readonly text: TextRenderer;
	readonly textVersion: string;
	readonly style: CaptionStyle;
	/** The caption layout, or `unavailable` when it can't be drawn. */
	readonly layout: Layout | "unavailable";
	/** One hash of every font file's bytes, or `unavailable` when one is missing. */
	readonly fonts: string;
}

/** What Takumi does to a draft's texts beyond its settings: orders them, and makes words fit. */
type TextDrawing = TextOrder & WideWordsLook;

/**
 * The look of text drawn from `inputs`. Only Takumi animates text, orders right-to-left lines
 * itself and makes a long word fit, so only its look has motion and `drawing`.
 */
export const lookOf = (inputs: LookInputs, drawing: TextDrawing): DraftLook => ({
	text: inputs.text,
	textVersion: inputs.textVersion,
	hash: hashOf({
		...inputs,
		captionLimits: CAPTION_LIMITS,
		...(inputs.text === "takumi" ? { textMotion: TEXT_MOTION, ...drawing } : {}),
	}),
});

/** The texts a draft shows: its captions and its hook, if it has one. */
export const shownTexts = (
	captions: ReadonlyArray<{ readonly text: string }>,
	hook: string | undefined,
): ReadonlyArray<string> => [...captions.map((caption) => caption.text), hook ?? ""];

/**
 * What Takumi does to a draft's captions and hook, drawn as `design` sets them. Fails when they
 * can't be measured.
 */
export const textDrawingOf = (
	design: Pick<PictureJob, "layout" | "look" | "fonts">,
	captions: ReadonlyArray<CaptionGroup>,
	hook: string | undefined,
) => {
	const text = {
		caption: captions.flatMap((caption) => caption.words.map((word) => word.text)),
		hook: shownHook(hook) ?? "",
	};
	return Effect.map(
		wideWordsLook([{ ...design, size: FRAME, text }]),
		(wideWords): TextDrawing => ({ ...textOrderOf(shownTexts(captions, hook)), ...wideWords }),
	);
};

/**
 * What Takumi does to the draft's texts as they are now. Undefined when that can't be known: the
 * transcript its captions come from is gone or can't be read, or a long word can't be measured.
 */
const draftTextDrawing = (ctx: Context, post: Post, look: ResolvedLook) =>
	Effect.gen(function* () {
		const { captions, transcriptHash } = yield* postCaptions(ctx, post);
		const gone =
			post.audio?.kind === "speech" &&
			post.transcript !== undefined &&
			transcriptHash === undefined;
		if (gone) return undefined;
		const layout = yield* captionLayoutOf(ctx, look, "takumi");
		const fonts = yield* loadTextFonts(ctx, look);
		return yield* textDrawingOf({ layout, look, fonts }, captions, post.script?.hook);
	}).pipe(Effect.orElseSucceed(() => undefined));

/** Every way Takumi may have drawn a draft's texts. */
const TEXT_DRAWINGS: ReadonlyArray<TextDrawing> = [{}, MIXED_TEXT_ORDER].flatMap((order) =>
	WIDE_WORDS_LOOKS.map((wideWords) => ({ ...order, ...wideWords })),
);

/**
 * The look the post's draft gets now. A text renderer that won't load, a font with no file or a
 * layout that can't be drawn reads as `unavailable`, never failing: `post show` must still work.
 */
export const draftLook = (ctx: Context, post: Post) =>
	Effect.gen(function* () {
		const renderer = yield* Renderer;
		const look = resolveLook(ctx.brand.look);
		const unavailable = () => "unavailable" as const;
		const inputs: LookInputs = {
			text: renderer.text,
			textVersion: yield* renderer.textVersion.pipe(Effect.orElseSucceed(unavailable)),
			style: captionStyle(ctx, look),
			layout: yield* captionLayoutOf(ctx, look, renderer.text).pipe(
				Effect.orElseSucceed(unavailable),
			),
			fonts: yield* lookFontsHash(ctx, look).pipe(Effect.orElseSucceed(unavailable)),
		};
		// Only Takumi's look depends on the captions.
		const drawing = renderer.text === "takumi" ? yield* draftTextDrawing(ctx, post, look) : {};
		if (drawing !== undefined) return lookOf(inputs, drawing);
		// Captions that can't be judged never count as a changed look: the draft keeps the one it was
		// drawn in, whichever way that was.
		const looks = TEXT_DRAWINGS.map((each) => lookOf(inputs, each));
		return looks.find(({ hash }) => hash === post.draft?.look?.hash) ?? lookOf(inputs, {});
	});

export const clipWhy = (ctx: Context, post: Post, beat: Beat): ClipWhy | undefined => {
	const clip = beat.clip;
	if (clip === undefined) return undefined;
	if (!existsSync(join(postDir(ctx, post.slug), clip.file))) return "file-gone";
	if (!coversBeat(clip, beat)) return "too-short";
	// A beat re-cut with no image yet keeps its clip: it still shows the image it was made from.
	const image = beat.image?.hash;
	return clip.ai !== undefined && image !== undefined && image !== clip.ai.image
		? "image-changed"
		: undefined;
};

/**
 * Render's share of a post's freshness: the clips that can't be shown as they are, the AI clips
 * paid for and not on their beat yet, what `draft render` and `capcut export` would see, and each
 * rendered platform of the carousel.
 */
export const renderFreshness = (ctx: Context, post: Post) =>
	Effect.gen(function* () {
		const renderer = yield* Renderer;
		const look = yield* draftLook(ctx, post);
		const known = yield* knownHintsOf(ctx, post);
		const beats = post.beats?.items ?? [];
		const clips = beats.flatMap((beat) => {
			const why = clipWhy(ctx, post, beat);
			return why === undefined ? [] : [{ beat: beat.index, why }];
		});
		const draft = post.draft;
		// While a world can't be read, a draft rendered without hints is judged without them: a world
		// can only have changed one rendered with them.
		const canJudgeDraft = Result.isSuccess(known) || draft?.hinted !== true;
		const hints = Result.getOrElse(known, () => NO_HINTS);
		const exportMatches = canJudgeDraft && ownInputsMatch(ctx, post, renderer.videoVersion, hints);
		const draftFreshness = (): Freshness["draft"] => {
			if (draft === undefined) return "none";
			if (!exportMatches || !existsSync(join(postDir(ctx, post.slug), draft.file))) return "stale";
			return draft.look?.hash === look.hash ? "current" : "look";
		};
		const share: Pick<
			Freshness,
			"clips" | "clipRequests" | "draft" | "canJudgeDraft" | "exportMatches" | "carousel"
		> = {
			clips,
			clipRequests: beats.flatMap((beat) => (beat.clipRequest === undefined ? [] : [beat.index])),
			draft: draftFreshness(),
			canJudgeDraft,
			exportMatches,
			carousel: yield* carouselFreshness(ctx, post),
		};
		return share;
	});
