// Whether each output of a post still matches the post's own inputs: the audio for a transcript,
// the transcript (or the audio, for music) for beats, a beat's prompt and seed for its image, and
// `draft render`'s own rule for the draft. Next steps and the commands that use an output ask here.
//
// A new provider, model, brand style or world style doesn't count, so nothing already paid for is
// sent back to be made again.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { hasTries, offersOf } from "@shorts-studio/domain/attempts";
import { MUSIC } from "@shorts-studio/domain/audio/numbers";
import { PLANNER_VERSION, sectionsOf } from "@shorts-studio/domain/beats";
import { editsFor } from "@shorts-studio/domain/caption-edits";
import { type CaptionStyle, DEFAULT_CAPTION_STYLE } from "@shorts-studio/domain/captions";
import { sameReferences } from "@shorts-studio/domain/characters";
import { coversBeat } from "@shorts-studio/domain/clip";
import { referencesFor } from "@shorts-studio/domain/continuity";
import { IMAGE_SIZE } from "@shorts-studio/domain/images/numbers";
import type { Layout } from "@shorts-studio/domain/layouts";
import { type ResolvedLook, resolveLook } from "@shorts-studio/domain/look";
import type { CarouselPlatform } from "@shorts-studio/domain/manifest/carousel";
import type { Reference } from "@shorts-studio/domain/manifest/characters";
import { worldNameOf } from "@shorts-studio/domain/manifest/world";
import { type Beat, currentReview, type Post } from "@shorts-studio/domain/post";
import { TEXT_MOTION } from "@shorts-studio/domain/render/numbers";
import { CAPTION_LIMITS } from "@shorts-studio/domain/story/numbers";
import { Effect } from "effect";
import { type CarouselFreshness, carouselFreshness } from "./carousel-checks.ts";
import type { Context } from "./context.ts";
import {
	type BeatHints,
	hasHints,
	type KnownHints,
	knownHintsOf,
	NO_HINTS,
} from "./draft-hints.ts";
import { hashOf } from "./files.ts";
import { lookFontsHash } from "./fonts.ts";
import { readHistory } from "./history.ts";
import { legacyImageText, type SentWorld } from "./image-look.ts";
import { captionLayoutOf } from "./layouts.ts";
import type { NamedModel } from "./models.ts";
import { Renderer, type TextRenderer } from "./ports.ts";
import { postDir } from "./post-store.ts";

// 2^31 - 1: seeds stay within a signed 32-bit integer.
const SEED_LIMIT = 2_147_483_647;

/** A fixed default seed for each beat, so running again without --reroll gives the same image. */
const defaultSeed = (slug: string, index: number): number =>
	Number.parseInt(hashOf(slug, index).slice(0, 8), 16) % SEED_LIMIT;

/** The seed a beat's image is made with: its own, else its default. */
export const seedOf = (slug: string, beat: Beat): number =>
	beat.seed ?? defaultSeed(slug, beat.index);

/** The seed a reroll makes a beat's image with. */
export const rerolledSeed = (slug: string, beat: Beat): number =>
	(seedOf(slug, beat) + 1) % SEED_LIMIT;

/**
 * Hashes the model's name, as earlier versions did: hashing anything else would make saved
 * images look out of date, and they would be paid for again. For the same reason, reference
 * pictures join the hash only when there are some, and a world only when there is one. Beats
 * without a prompt are always skipped, so the empty fallback is never sent.
 *
 * The hash names one request, for a try's "made already" and the attempt's record: whether an
 * image still fits its beat is `fitsBeat`'s rule (image-look.ts), which no style counts in.
 */
export const imageInputHash = (
	ctx: Context,
	model: string | Pick<NamedModel, "name" | "negativePrompt">,
	beat: Beat,
	seed: number,
	references: ReadonlyArray<Reference>,
	world?: SentWorld,
) => {
	const named = typeof model === "string" ? { name: model } : model;
	const text = legacyImageText(ctx, beat.prompt ?? "", world, named);
	return hashOf(
		text.prompt,
		named.name,
		seed,
		IMAGE_SIZE,
		...(references.length === 0 ? [] : [references]),
		...(world === undefined ? [] : [world.name, text.negativePrompt ?? ""]),
	);
};

/** What the plan is made from: the transcript for speech, the audio itself for music. */
export const planInputHash = (post: Post): string | undefined => {
	if (post.audio === undefined) return undefined;
	if (post.audio.kind === "music") return hashOf("music", post.audio.hash, PLANNER_VERSION);
	return post.transcript === undefined
		? undefined
		: hashOf("speech", post.transcript.hash, post.audio.durationSec, PLANNER_VERSION);
};

/** What a re-cut by moment of a plan cut from `planHash` records. */
export const recutInputHash = (planHash: string, beats: ReadonlyArray<Beat>): string =>
	hashOf("by-moment", planHash, sectionsOf(beats));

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
const appliedEdits = (post: Post) => editsFor(post.captionEdits, post.transcript?.hash ?? "");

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
 * date: its older hash can't see them. While a world can't be read (`unknown`), a draft rendered
 * without hints is judged without them: a world can only have changed one rendered with them.
 */
export const ownInputsMatch = (
	ctx: Context,
	post: Post,
	videoVersion: number,
	known: KnownHints,
): boolean => {
	const draft = post.draft;
	if (draft === undefined) return false;
	if (known === "unknown" && draft.hinted === true) return false;
	const hints = known === "unknown" ? NO_HINTS : known;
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
interface LookInputs {
	readonly text: TextRenderer;
	readonly textVersion: string;
	readonly style: CaptionStyle;
	/** The caption layout, or `unavailable` when it can't be drawn. */
	readonly layout: Layout | "unavailable";
	/** One hash of every font file's bytes, or `unavailable` when one is missing. */
	readonly fonts: string;
}

/** The look of text drawn from `inputs`. Only Takumi animates text, so only its look has motion. */
export const lookOf = (inputs: LookInputs): DraftLook => ({
	text: inputs.text,
	textVersion: inputs.textVersion,
	hash: hashOf({
		...inputs,
		captionLimits: CAPTION_LIMITS,
		...(inputs.text === "takumi" ? { textMotion: TEXT_MOTION } : {}),
	}),
});

/**
 * The look drafts get now. A text renderer that won't load, a font with no file or a layout that
 * can't be drawn reads as `unavailable`, never failing: `post show` must still work.
 */
export const draftLook = (ctx: Context) =>
	Effect.gen(function* () {
		const renderer = yield* Renderer;
		const look = resolveLook(ctx.brand.look);
		const unavailable = () => "unavailable" as const;
		return lookOf({
			text: renderer.text,
			textVersion: yield* renderer.textVersion.pipe(Effect.orElseSucceed(unavailable)),
			style: captionStyle(ctx, look),
			layout: yield* captionLayoutOf(ctx, look, renderer.text).pipe(
				Effect.orElseSucceed(unavailable),
			),
			fonts: yield* lookFontsHash(ctx, look).pipe(Effect.orElseSucceed(unavailable)),
		});
	});

/** Why a beat's image needs work: none yet, made from another prompt or seed, in flight, or lost. */
export type ImageWhy = "none" | "changed" | "pending" | "file-gone";

/**
 * Why a beat's clip can't be shown: its working copy is gone, the beat outgrew it, or it's an AI
 * clip of an image the beat no longer shows.
 */
export type ClipWhy = "file-gone" | "too-short" | "image-changed";

export interface Freshness {
	/** For speech only: music is always `none`, since nothing uses its transcript. */
	readonly transcript: "none" | "current" | "other-audio";
	readonly beats: "none" | "current" | "stale";
	/** The beats are a re-cut of their current moments. */
	readonly recut: boolean;
	/** Only the beats whose image needs work; a beat with a clip shows the clip, so never these. */
	readonly images: ReadonlyArray<{
		readonly beat: number;
		readonly imported: boolean;
		readonly why: ImageWhy;
		/** Missing or out of date because its request for the prompt and seed was flagged. */
		readonly flagged?: true;
	}>;
	/** Only the beats whose clip can't be shown as it is. */
	readonly clips: ReadonlyArray<{ readonly beat: number; readonly why: ClipWhy }>;
	/** Beats with an AI clip paid for and not on the beat yet: finishing it costs nothing. */
	readonly clipRequests: ReadonlyArray<number>;
	/**
	 * What `draft render` would do: nothing while `current`; render again when `stale` (the
	 * post's own inputs changed, or the file is gone) or `look` (only the look changed, which
	 * matters only before the user's review).
	 */
	readonly draft: "none" | "current" | "look" | "stale";
	/** What `capcut export` checks: the draft was rendered from the post's own inputs as they are now. */
	readonly exportMatches: boolean;
	/** Each rendered platform of the carousel; one missing here has nothing rendered. */
	readonly carousel: Readonly<Partial<Record<CarouselPlatform, CarouselFreshness>>>;
	/** The worlds `world offer` drew the opening beat in, for the user to pick a look from. */
	readonly offeredWorlds: ReadonlyArray<string>;
	/** Some image was tried beside a beat's own (`image generate --try`). */
	readonly tried: boolean;
}

/** A post whose every output is up to date. */
export const UP_TO_DATE: Freshness = {
	transcript: "current",
	beats: "current",
	recut: false,
	images: [],
	clips: [],
	clipRequests: [],
	draft: "current",
	exportMatches: true,
	carousel: {},
	offeredWorlds: [],
	tried: false,
};

const transcriptOf = (post: Post): Freshness["transcript"] => {
	const { audio, transcript } = post;
	if (audio === undefined || audio.kind === "music" || transcript === undefined) return "none";
	if (transcript.audioHash !== undefined) {
		return transcript.audioHash === audio.hash ? "current" : "other-audio";
	}
	// Older transcripts: the language asked for isn't stored, so both it and detection are tried.
	const madeFrom = (language: string) =>
		hashOf(audio.hash, transcript.provider, transcript.model, language);
	return transcript.inputHash === madeFrom("auto") ||
		transcript.inputHash === madeFrom(transcript.language)
		? "current"
		: "other-audio";
};

const beatsOf = (post: Post): Pick<Freshness, "beats" | "recut"> => {
	const beats = post.beats;
	if (beats === undefined) return { beats: "none", recut: false };
	const plan = planInputHash(post);
	const recut = plan !== undefined && beats.inputHash === recutInputHash(plan, beats.items);
	if (beats.sourceHash !== undefined) {
		return { beats: beats.sourceHash === plan ? "current" : "stale", recut };
	}
	// Older plans: a plain plan or a re-cut of its current moments. A plan with moments next to an
	// older transcript counts too, since an edited re-cut can't be told from a stale plan then.
	const olderRecut =
		post.transcript !== undefined &&
		post.transcript.audioHash === undefined &&
		beats.items.some((b) => b.moment !== undefined);
	return {
		beats: beats.inputHash === plan || recut || olderRecut ? "current" : "stale",
		recut,
	};
};

const imageWhy = (ctx: Context, post: Post, beat: Beat): ImageWhy | undefined => {
	if (beat.pending !== undefined) return "pending";
	const image = beat.image;
	if (image === undefined) return "none";
	if (!existsSync(join(postDir(ctx, post.slug), image.file))) return "file-gone";
	if (image.source === "imported") return undefined;
	const seed = seedOf(post.slug, beat);
	// Older images don't record their prompt, and were made before reference pictures: their hash
	// with today's brand style stands in for it.
	const references = referencesFor(post, beat, worldNameOf(post, beat), image.continuity);
	// A beat moved to another world needs an image made in it, as `image generate` sees it; an
	// image the user picked stays wherever it was made.
	const sameWorld = image.picked === true || image.world === worldNameOf(post, beat);
	const sameInputs =
		image.prompt === undefined
			? references.length === 0 &&
				image.inputHash === imageInputHash(ctx, image.model, beat, seed, [])
			: image.prompt === beat.prompt &&
				image.seed === seed &&
				sameReferences(image.references, references) &&
				sameWorld;
	return sameInputs ? undefined : "changed";
};

/**
 * The beat's image needs work, and the request for its prompt and seed came back flagged, so
 * running `image generate` unchanged skips it. A request in flight is resumed instead, and a lost
 * imported image is imported again; an image that still fits needs nothing.
 */
const flaggedFor = (post: Post, beat: Beat, why: ImageWhy, imported: boolean): boolean =>
	why !== "pending" &&
	!(imported && why === "file-gone") &&
	beat.flagged !== undefined &&
	beat.flagged.prompt === beat.prompt &&
	beat.flagged.seed === seedOf(post.slug, beat) &&
	sameReferences(
		beat.flagged.references,
		referencesFor(post, beat, worldNameOf(post, beat), beat.flagged.continuity),
	);

const clipWhy = (ctx: Context, post: Post, beat: Beat): ClipWhy | undefined => {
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

/** The opening beat's prompt as it reads now: looks offered from another can't be picked. */
const openingPrompt = (post: Post) => post.beats?.items.find((beat) => beat.index === 0)?.prompt;

/** Whether each of `post`'s outputs still matches the post's own inputs. */
export const freshnessOf = (ctx: Context, post: Post) =>
	Effect.gen(function* () {
		const renderer = yield* Renderer;
		const look = yield* draftLook(ctx);
		const hints = yield* knownHintsOf(ctx, post);
		const beats = post.beats?.items ?? [];
		const images = beats.flatMap((beat) => {
			const why = beat.clip === undefined ? imageWhy(ctx, post, beat) : undefined;
			if (why === undefined) return [];
			const imported = beat.image?.source === "imported";
			const flagged = flaggedFor(post, beat, why, imported);
			return [{ beat: beat.index, imported, why, ...(flagged ? { flagged: true as const } : {}) }];
		});
		const clips = beats.flatMap((beat) => {
			const why = clipWhy(ctx, post, beat);
			return why === undefined ? [] : [{ beat: beat.index, why }];
		});
		const draft = post.draft;
		const exportMatches = ownInputsMatch(ctx, post, renderer.videoVersion, hints);
		const draftFreshness = (): Freshness["draft"] => {
			if (draft === undefined) return "none";
			if (!exportMatches || !existsSync(join(postDir(ctx, post.slug), draft.file))) return "stale";
			return draft.look?.hash === look.hash ? "current" : "look";
		};
		const history = yield* readHistory(ctx, post.slug);
		const freshness: Freshness = {
			transcript: transcriptOf(post),
			...beatsOf(post),
			images,
			clips,
			clipRequests: beats.flatMap((beat) => (beat.clipRequest === undefined ? [] : [beat.index])),
			draft: draftFreshness(),
			exportMatches,
			carousel: yield* carouselFreshness(ctx, post),
			offeredWorlds: [
				...new Set(offersOf(history, openingPrompt(post)).flatMap((offer) => offer.world ?? [])),
			],
			tried: hasTries(history),
		};
		return freshness;
	});
