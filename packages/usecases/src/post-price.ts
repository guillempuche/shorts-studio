// What a post will cost, put together from the images', the voice's and the music's own planning.
// The manifest declares the record and the service (manifest/post-price.ts); this is the app's
// composition. It plans as the dry runs do before the approval (operations/before-approval.ts), so
// its amounts are theirs.

import type { Post } from "@shorts-studio/domain/post";
import { agentNote, type KeySpec, type NextStep, type ShortsError } from "@shorts-studio/kernel";
import { Effect, Layer, Struct } from "effect";
import type { MusicMaker, Transcriber, VoiceMaker } from "./audio/ports.ts";
import type { Context } from "./context.ts";
import type { ImageMaker } from "./images/ports.ts";
import { budgetFor } from "./ledger.ts";
import type { AttemptHistory } from "./manifest/ports.ts";
import { type PostPrice, PostPrices, type Priced } from "./manifest/post-price.ts";
import type { PostStatusChecks } from "./manifest/post-status.ts";
import { isScriptApproval } from "./manifest/user-decisions.ts";
import { roundUsd } from "./money.ts";
import { transcribeMinutePrice } from "./operations/audio.ts";
import { musicMinutePrice, musicPrice } from "./operations/audio-music.ts";
import { voicePrice } from "./operations/audio-voice.ts";
import { imagesPrice } from "./operations/image.ts";
import { audioToMake, awaitsAudio, clearTheWay, lookIsOpen, wantsBed } from "./operations/post.ts";

/** Part of a price: what's known now, the keys its runs need, and what can't be counted yet. */
interface Parts {
	readonly now: ReadonlyArray<Priced>;
	readonly keys: ReadonlyArray<KeySpec>;
	readonly later: ReadonlyArray<Priced>;
}

const NOTHING: Parts = { now: [], keys: [], later: [] };

/**
 * One picture's price, when how many isn't known: the beats aren't cut, or new audio will cut them
 * again. While the user has a look to pick, one of the looks drawn for that has its price too.
 */
const onePicture = Effect.fnUntraced(function* (ctx: Context, post: Post) {
	const { usd } = yield* imagesPrice(ctx, Struct.omit(post, ["beats"]));
	const countNote = "how many is known once the audio is there";
	if (!lookIsOpen(post)) return [{ what: "pictures", usd, per: "each", note: countNote }];
	return [
		{ what: "the opening drawn in 2 or 3 looks for them to pick from", usd, per: "each" },
		{ what: "pictures", usd, per: "each", note: `${countNote}; the look they pick may change it` },
	];
});

/** The music under the voice-over the post has, when it's still to be made. */
const bedParts = Effect.fnUntraced(function* (ctx: Context, post: Post) {
	if (!wantsBed(post)) return NOTHING;
	const { usd, keys } = yield* musicPrice(ctx, post, { under: true });
	return { ...NOTHING, now: [{ what: "the music under the voice-over", usd }], keys };
});

/** Speech is transcribed once it's there, for its beats and captions: only a minute has a price. */
const transcription = Effect.fnUntraced(function* (ctx: Context) {
	const usd = yield* transcribeMinutePrice(ctx);
	return { what: "timing its words for the captions", usd, per: "a minute" };
});

/**
 * The audio's part: what the script asks an AI voice or music for, as the next steps will. `stays`
 * says the post keeps the audio its beats were cut from.
 */
const audioParts = Effect.fnUntraced(function* (ctx: Context, post: Post) {
	const toMake = audioToMake(post);
	if (toMake === undefined) {
		if (!awaitsAudio(post)) return { ...(yield* bedParts(ctx, post)), stays: true };
		return { ...NOTHING, later: [yield* transcription(ctx)], stays: false };
	}

	if (toMake.kind === "music") {
		const { seconds, replacesTrack } = toMake;
		const { usd, keys, isCurrentAudio } = yield* musicPrice(ctx, post, { under: false, seconds });
		const note = replacesTrack ? "as long as the track it replaces" : "they choose how long";
		return {
			now: [{ what: `${seconds} s of music`, usd, note }],
			keys,
			later: [],
			stays: isCurrentAudio,
		};
	}

	const { usd, keys, isCurrentAudio } = yield* voicePrice(ctx, post);
	if (isCurrentAudio) return { ...(yield* bedParts(ctx, post)), stays: true };

	// The music lasts as long as the voice-over, which isn't made yet, so only a minute has a price.
	const bedPerMinute =
		post.script?.spoken?.music === undefined
			? []
			: [
					{
						what: "music under the voice-over",
						usd: yield* musicMinutePrice(ctx),
						per: "a minute",
					},
				];
	return {
		now: [{ what: "reading the script aloud", usd }],
		keys,
		later: [yield* transcription(ctx), ...bedPerMinute],
		stays: false,
	};
});

/** The pictures' part: all of them once the beats are cut from the audio the post keeps, else one. */
const pictureParts = Effect.fnUntraced(function* (ctx: Context, post: Post, audioStays: boolean) {
	if (!audioStays || (post.beats?.items ?? []).length === 0) {
		return { ...NOTHING, later: yield* onePicture(ctx, post) };
	}

	const { count, models, usd, keys, flagged } = yield* imagesPrice(ctx, post);
	const pictures = `${count} picture${count === 1 ? "" : "s"} with ${models.join(", ")}`;
	return {
		now: count === 0 ? [] : [{ what: pictures, usd }],
		keys,
		later: flagged.map((image) => ({
			what: `a new picture for beat ${image.beat}, which the safety checker flagged`,
			usd: image.usd,
		})),
	};
});

const priceOf = Effect.fnUntraced(function* (ctx: Context, post: Post) {
	const audio = yield* audioParts(ctx, post);
	const pictures = yield* pictureParts(ctx, post, audio.stays);
	const now: ReadonlyArray<Priced> = [...audio.now, ...pictures.now].filter((part) => part.usd > 0);
	const later: ReadonlyArray<Priced> = [...audio.later, ...pictures.later];

	const usd = roundUsd(now.reduce((sum, part) => sum + part.usd, 0));
	const budget = yield* budgetFor(
		ctx,
		{ post: post.slug, usd },
		{ keys: [...audio.keys, ...pictures.keys], what: "What this post needs now" },
	);
	const { fits, why } = budget;
	return {
		price: { now, usd, later, fits, ...(why === undefined ? {} : { why }) },
		stepsBefore: fits ? [] : clearTheWay(budget),
	};
});

/**
 * Why there's no price, with its fix as steps before the approval: approving first would be wasted,
 * since the fix may change the script. None when the approval is itself the fix.
 */
const problemOf = (
	post: Post,
	{ message, fix, nextSteps }: ShortsError,
): { readonly price: PostPrice; readonly stepsBefore: ReadonlyArray<NextStep> } => ({
	price: { problem: `${message} ${fix}` },
	stepsBefore:
		nextSteps.length === 0
			? [agentNote(`what keeps the price unknown: ${message} ${fix}`)]
			: nextSteps.filter((step) => !isScriptApproval(step, post.slug)),
});

/** The PostPrices service, built on the makers it prices with; it calls none of them. */
export const postPricesLayer = Layer.effect(
	PostPrices,
	Effect.gen(function* () {
		const services = yield* Effect.context<
			ImageMaker | VoiceMaker | MusicMaker | Transcriber | AttemptHistory | PostStatusChecks
		>();
		return PostPrices.of({
			// Quiet: a plan's log lines belong to the run that makes it.
			of: (ctx, post) =>
				priceOf({ ...ctx, log: () => {} }, post).pipe(
					Effect.provide(services),
					Effect.orElseSucceed((error) => problemOf(post, error)),
					// A price is an extra on a command that has already done its work.
					Effect.catchDefect((defect) =>
						Effect.sync(() => {
							ctx.log(`! The price of ${post.slug} couldn't be worked out: ${String(defect)}`);
							return {
								price: { problem: "An error in shorts-studio, not in the post." },
								stepsBefore: [],
							};
						}),
					),
				),
		});
	}),
);
