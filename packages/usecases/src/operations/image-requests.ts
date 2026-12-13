// Paid image requests, as `image generate` and its `--try` send them: reserve, send, save the
// request in post.json, fetch the image, record it as an attempt, settle.
//
// The request is saved before waiting, so a run cut short picks it up again instead of paying
// twice. Every fetched image is kept as an attempt in a file of its own; the run decides whether
// it also becomes the beat's image. One real run at a time makes a post's images (`images.lock`),
// and no command drops a saved request before it's fetched.

import { join } from "node:path";
import { MAX_REFERENCE_BYTES } from "@shorts-studio/domain/characters";
import { referencesFor } from "@shorts-studio/domain/continuity";
import {
	fail,
	failBecause,
	ProviderFailed,
	RequestEnded,
	RequestGone,
	type Said,
	type ShortsError,
} from "@shorts-studio/domain/errors";
import type { ContinuityStepAside, Reference } from "@shorts-studio/domain/manifest/characters";
import { worldNameOf } from "@shorts-studio/domain/manifest/world";
import { imageAmount, picturesUsd } from "@shorts-studio/domain/models";
import {
	type Beat,
	changesSinceApproval,
	isScriptApproved,
	mapBeats,
	type Pending,
	type Post,
	type SavedMedia,
	savedMediaOf,
	withoutPending,
} from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { approvedPictureBytes, traitsByName } from "../characters.ts";
import type { Context } from "../context.ts";
import { ensureDir, hashBytes, writeFileAtomic } from "../files.ts";
import { imageInputHash, seedOf } from "../freshness.ts";
import { attemptFile, attemptIdOf, recordAttempt } from "../history.ts";
import { avoidRouteOf, fitsBeat, imageTextOf, type SentWorld, styleOf } from "../image-look.ts";
import { requireKey } from "../inputs.ts";
import { release, releaseIfNothingBilled, reserve, settingsRefusal, settle } from "../ledger.ts";

import { costOf, type NamedModel } from "../models.ts";
import type { RunMode } from "../operation.ts";
import { sendUninterrupted, withSubmitDeadline } from "../paid-request.ts";
import type { ImageMaker, ImageMedia, ImageRequest } from "../ports.ts";
import { postDir, readPost, updatePost, withPostFileLock } from "../post-store.ts";
import { withRequestSlot } from "../slots.ts";
import { agentStep, userStep } from "../steps.ts";
import { nextOf } from "./post.ts";

export type Maker = ImageMaker["Service"];

/** How many beats are generated at once. */
export const CONCURRENCY = 3;

/** What one image at `IMAGE_SIZE` costs with `model`, with `pictures` reference pictures sent along. */
export const requestCost = (model: NamedModel, pictures: number) => {
	const image = costOf(model, imageAmount(model));
	if (pictures === 0) return image;
	return {
		...image,
		usd: image.usd + picturesUsd(model, pictures),
		pictures,
		usdPerPicture: model.reference?.usdPerPicture ?? 0,
	};
};

/** `beat 4`, or `beats 1, 4`. */
export const beatsNamed = (beats: ReadonlyArray<number>): string =>
	beats.length === 1 ? `beat ${beats[0]}` : `beats ${beats.join(", ")}`;

export const withBeat = (post: Post, index: number, change: (beat: Beat) => Beat): Post =>
	mapBeats(post, (b) => (b.index === index ? change(b) : b));

/**
 * Runs `use` holding the post's `images.lock`, so one run at a time makes a post's images and two
 * can't both pay for one beat. It's taken before post.json's or the ledger's lock, never while
 * holding them, so the three can't deadlock.
 */
export const withImagesLock = <A, E, R>(
	ctx: Context,
	slug: string,
	command: string,
	use: Effect.Effect<A, E, R>,
) => withPostFileLock(ctx, slug, "images.lock", command, use);

/** A saved request sent by `--try` with the beat's next seed, so fetching it needs `--reroll`. */
const triedRerolled = (slug: string, beat: Beat): boolean =>
	beat.pending?.tried === true && beat.pending.seed !== seedOf(slug, beat);

/**
 * The command that runs a request's own step again with `--yes`: a plain run of the post, or the
 * beat's own try, so a failed try never leads to a plain run that pays for the other beats.
 */
export const againOf = (
	slug: string,
	beat: Beat,
	request: {
		readonly tried: boolean;
		readonly offered?: boolean | undefined;
		readonly model: string;
		readonly seed: number;
	},
): string =>
	request.offered === true
		? `world offer --post ${slug} --name <the same worlds> --yes`
		: request.tried
			? `image generate --post ${slug} --beat ${beat.index} --model ${request.model} --try${request.seed === seedOf(slug, beat) ? "" : " --reroll"} --yes`
			: `image generate --post ${slug} --yes`;

/**
 * The free fetch of `beats`' saved requests, all sent with `model`: its `args`, its command, and
 * what it does. A request sent by `--try` is fetched with `--try`, so it stays beside the current
 * image; `model` is the one that sent them, so the fetch doesn't plan new images with another.
 */
const freeFetch = (slug: string, beats: ReadonlyArray<Beat>, model?: string) => {
	// A look offered before the script is approved is fetched by `world offer`, which needs no
	// approval: any offer on the post fetches the one waiting first.
	if (beats[0]?.pending?.offered === true) {
		return {
			tool: "world_offer",
			args: { post: slug, name: "<worlds>" },
			cli: `world offer --post ${slug} --name <worlds>`,
			what: "fetches the look already paid for, at no cost, before any look it draws",
		};
	}
	const beatList = beats.map((b) => b.index).join(",");
	const tried = beats[0]?.pending?.tried === true;
	const rerolled = beats[0] !== undefined && triedRerolled(slug, beats[0]);
	const flags = [
		`--post ${slug}`,
		`--beat ${beatList}`,
		...(model === undefined ? [] : [`--model ${model}`]),
		...(tried ? ["--try"] : []),
		...(rerolled ? ["--reroll"] : []),
	];
	return {
		tool: "image_generate",
		args: {
			post: slug,
			beat: beatList,
			...(model === undefined ? {} : { model }),
			...(tried ? { try: true } : {}),
			...(rerolled ? { reroll: true } : {}),
		},
		cli: `image generate ${flags.join(" ")}`,
		what: `fetches ${beats.length === 1 ? "the image" : `the ${beats.length} images`} already paid for, at no cost`,
	};
};

/**
 * Whether fetching `beat`'s saved request also makes a new image: its prompt, seed or approved
 * pictures changed since the request was sent, and its image doesn't fit either.
 */
const fetchAlsoGenerates = (ctx: Context, post: Post, beat: Beat): boolean => {
	const saved = beat.pending;
	if (saved === undefined || beat.prompt === undefined) return false;
	const seed = triedRerolled(post.slug, beat) ? saved.seed : seedOf(post.slug, beat);
	return (
		!savedRequestFits(ctx, post, beat) &&
		!imageFits(ctx, post, beat, seed) &&
		beat.image?.source !== "imported"
	);
};

/**
 * Whether `beat`'s saved request still fits the beat as approved: the same prompt, seed and
 * pictures, whatever model, style or world sent it. One sent before prompts were recorded is
 * judged by its hash with today's style, as earlier versions did.
 */
export const savedRequestFits = (ctx: Context, post: Post, beat: Beat): boolean => {
	const saved = beat.pending;
	if (saved === undefined || beat.prompt === undefined) return false;
	const seed = triedRerolled(post.slug, beat) ? saved.seed : seedOf(post.slug, beat);
	const references = referencesFor(post, beat, worldNameOf(post, beat), saved.continuity);
	return fitsBeat(
		saved,
		beat,
		seed,
		references,
		worldNameOf(post, beat),
		() => saved.inputHash === imageInputHash(ctx, saved.model, beat, seed, references),
	);
};

/** Whether `beat`'s image still fits the beat made with `seed`, by `savedRequestFits`'s rule. */
export const imageFits = (ctx: Context, post: Post, beat: Beat, seed: number): boolean => {
	const image = beat.image;
	if (image === undefined) return false;
	const references = referencesFor(post, beat, worldNameOf(post, beat), image.continuity);
	return fitsBeat(
		image,
		beat,
		seed,
		references,
		worldNameOf(post, beat),
		() => image.inputHash === imageInputHash(ctx, image.model, beat, seed, references),
	);
};

/** The saved requests of `beats`, grouped by what fetches them: the model, and whether `--try` sent them. */
const fetchGroups = (
	slug: string,
	beats: ReadonlyArray<Beat>,
): ReadonlyArray<ReadonlyArray<Beat>> => {
	const groups = new Map<string, Array<Beat>>();
	for (const beat of beats) {
		if (beat.pending === undefined) continue;
		// NUL-separated, so no model name can run into the flags after it.
		const key = `${beat.pending.model}\u0000${beat.pending.tried === true}\u0000${beat.pending.offered === true}\u0000${triedRerolled(slug, beat)}`;
		groups.set(key, [...(groups.get(key) ?? []), beat]);
	}
	return [...groups.values()];
};

/**
 * How a refusal's fix fetches `beats`' saved requests: one command per model that sent them, so
 * none plans a new image with another model. It says when a beat changed since its request, since
 * the same run then also pays for a new image.
 */
export const fetchSavedFix = (ctx: Context, post: Post, beats: ReadonlyArray<Beat>) => {
	const saved = beats.filter((beat) => beat.pending !== undefined);
	const cli = fetchGroups(post.slug, saved)
		.map((group) => freeFetch(post.slug, group, group[0]?.pending?.model).cli)
		.join(", then ");
	const changed = saved.filter((beat) => fetchAlsoGenerates(ctx, post, beat)).map((b) => b.index);
	const fetches = `fetches ${saved.length === 1 ? "the image" : `the ${saved.length} images`} already paid for`;
	return {
		cli,
		what:
			changed.length === 0
				? `${fetches}, at no cost`
				: `${fetches}, and pays for a new one for ${beatsNamed(changed)}, changed since its request: check its estimate with a dry run first`,
	};
};

/**
 * The free fetches of `beats`' saved requests as agent's steps, without `--yes`: they pay for
 * nothing, so they confirm nothing. A plain run's own requests use the run's `model`.
 */
export const freeFetchSteps = (slug: string, beats: ReadonlyArray<Beat>, model?: string) =>
	fetchGroups(slug, beats).map((group) => {
		const tried = group[0]?.pending?.tried === true;
		const fetch = freeFetch(slug, group, tried ? group[0]?.pending?.model : model);
		return agentStep(fetch.tool, fetch.args, { note: fetch.what });
	});

/** What a new request is sent for, besides its model and seed. */
export interface RequestFor {
	readonly beat: Beat;
	readonly seed: number;
	readonly inputHash: string;
	/** The reference pictures it's sent with, as the user approved them. */
	readonly references: ReadonlyArray<Reference>;
	/** Sent by `--try`: the beat's seed stays as it is, and its image is made beside the current one. */
	readonly tried: boolean;
	readonly experiment?: string | undefined;
	/** The world it's made in, as planned. */
	readonly world?: SentWorld | undefined;
	/** Why the image of the beat before stays out of its pictures, for the model's sake. */
	readonly continuity?: ContinuityStepAside | undefined;
	/** Sent by `world offer`: a look offered for the opening beat. */
	readonly offered?: boolean | undefined;
}

/**
 * Sends one beat's request and saves it, with the new seed of a reroll, in the same write. Nothing
 * interrupts it (`sendUninterrupted`): stopped mid-send, the request would be paid for and lost.
 */
export const sendRequest = Effect.fn("sendRequest")(function* (
	ctx: Context,
	maker: Maker,
	model: NamedModel,
	post: Post,
	{ beat, seed, inputHash, references, tried, experiment, world, continuity, offered }: RequestFor,
) {
	const slug = post.slug;
	// Read and checked before anything is reserved: once it's paid for, nothing is read from disk.
	const pictures = yield* approvedPictureBytes(ctx, post, references);
	const traits = yield* traitsByName(
		ctx,
		references.flatMap((reference) => ("character" in reference ? [reference.character] : [])),
	);
	const cost = requestCost(model, pictures.length);
	const style = styleOf(ctx, world);
	const text = imageTextOf(ctx, beat.prompt ?? "", world, model, { references, traits });
	const again = againOf(slug, beat, { tried, offered, model: model.name, seed });
	return yield* sendUninterrupted(
		ctx,
		`beat ${beat.index}`,
		Effect.gen(function* () {
			const ledgerId = yield* reserve(ctx, {
				...cost,
				post: slug,
				note: `beat ${beat.index}`,
			});
			const submitted = yield* withSubmitDeadline(
				maker.submit(model, { ...text, seed, pictures }),
				{ what: `beat ${beat.index}'s request`, again },
			).pipe(Effect.tapError((error) => releaseIfNothingBilled(ctx, ledgerId, error)));
			const sent = { ...submitted, ledgerId };
			// The seed is saved only with its request: a reroll stopped before sending keeps the old
			// one. A try never changes the beat's seed.
			yield* updatePost(ctx, slug, "image generate", (post) =>
				Effect.succeed(
					withBeat(post, beat.index, (b) => ({
						...b,
						...(tried ? {} : { seed }),
						pending: {
							provider: maker.provider,
							model: model.name,
							inputHash,
							seed,
							...sent,
							...(beat.prompt === undefined ? {} : { prompt: beat.prompt }),
							usd: cost.usd,
							...(style === undefined ? {} : { style }),
							...worldRecord(world, model),
							...(tried ? { tried: true as const } : {}),
							...(offered === true ? { offered: true as const } : {}),
							...(experiment === undefined ? {} : { experiment }),
							...(references.length === 0 ? {} : { references }),
							...(continuity === undefined ? {} : { continuity }),
						},
					})),
				),
			);
			ctx.log(`beat ${beat.index}: submitted (${submitted.requestId})`);
			return sent;
		}),
	);
});

/**
 * The world a request or attempt records: its name, and its avoid list when the model got it. A
 * list left out for a model that would draw it isn't recorded, so the record says what was sent.
 */
const worldRecord = (world: SentWorld | undefined, model: NamedModel) =>
	world === undefined
		? {}
		: {
				world: world.name,
				...(sentAvoid(world, model) === undefined ? {} : { avoid: world.avoid }),
			};

/** The world's avoid list when it reaches `model`, else undefined. */
const sentAvoid = (world: SentWorld | undefined, model: NamedModel) =>
	world === undefined || world.avoid.length === 0 || avoidRouteOf(model) === "omitted"
		? undefined
		: world.avoid;

/** What an image was made from, as its attempt records it. */
export interface MadeWith {
	readonly inputHash: string;
	readonly provider: string;
	readonly model: string;
	readonly seed: number;
	/** The beat's prompt, without the brand's style; unknown for an old request sent for an older one. */
	readonly prompt?: string | undefined;
	readonly usd?: number | undefined;
	/** The styles as they were sent, the world's then the brand's; unknown for an old request. */
	readonly style?: string | undefined;
	/** The world it was made in, and what that world asked it to leave out. */
	readonly world?: string | undefined;
	readonly avoid?: ReadonlyArray<string> | undefined;
	readonly experiment?: string | undefined;
	readonly tried: boolean;
	/** The reference pictures it was sent with; none for an old request. */
	readonly references?: ReadonlyArray<Reference> | undefined;
	/** Why a continuing beat's request went without the image before it, for the model's sake. */
	readonly continuity?: ContinuityStepAside | undefined;
	/** Sent by `world offer`. */
	readonly offered?: boolean | undefined;
}

/** What a saved request was made from, as the request itself records it. */
export const madeWithSaved = (saved: Pending, fallbackPrompt?: string): MadeWith => {
	return {
		inputHash: saved.inputHash,
		provider: saved.provider,
		model: saved.model,
		seed: saved.seed,
		prompt: saved.prompt ?? fallbackPrompt,
		usd: saved.usd,
		style: saved.style,
		world: saved.world,
		avoid: saved.avoid,
		experiment: saved.experiment,
		tried: saved.tried === true,
		references: saved.references,
		continuity: saved.continuity,
		offered: saved.offered === true,
	};
};

/** Where a fetched image goes. */
export interface Placement {
	/** It becomes the beat's image, unless the provider flagged it. */
	readonly current: boolean;
	/**
	 * It's the request the run planned for the beat, not an older one fetched on the way, so a
	 * flag on it is the beat's to fix.
	 */
	readonly planned: boolean;
}

/**
 * The beat once its image is fetched: no longer waiting for it, and with the image's seed when the
 * image becomes the beat's. A flagged image doesn't; when it was planned for the beat, the beat
 * records the flag instead, so the same request isn't paid for again and next steps name it.
 */
const beatAfterFetch =
	(made: MadeWith, attempt: string, flagged: boolean, { current, planned }: Placement) =>
	(beat: Beat): Beat => {
		const fetched = withoutPending(beat);
		if (!current) return fetched;
		if (!flagged) return { ...fetched, seed: made.seed };
		if (!planned || made.prompt === undefined) return fetched;
		const flag = {
			attempt,
			prompt: made.prompt,
			seed: made.seed,
			...(made.references === undefined || made.references.length === 0
				? {}
				: { references: made.references }),
			...(made.continuity === undefined ? {} : { continuity: made.continuity }),
			inputHash: made.inputHash,
		};
		return { ...fetched, flagged: flag };
	};

/** A caught provider failure with the command that acts on it after the provider's own fix. */
export const withCommand = (reason: Said, then: string): Said => ({
	message: reason.message,
	fix: `${reason.fix} ${then}`,
	...(reason.nextSteps === undefined ? {} : { nextSteps: reason.nextSteps }),
});

/** A saved request as the provider's port takes it, with its media once its result was read. */
export type SentRequest = ImageRequest & {
	readonly ledgerId: string;
	readonly media?: SavedMedia | undefined;
};

/**
 * Fetches a sent request's image, keeps it in a file of its own and records it as an attempt, then
 * settles the request's reservation. With `current`, the image also becomes the beat's, unless the
 * provider's safety checker flagged it. Returns whether it did.
 *
 * Where the image is gets saved with the request before it's downloaded: the provider keeps a
 * result for less time than its media, so a download cut short is fetched from there next time.
 */
export const collectAndSave = Effect.fn("collectAndSave")(function* (
	ctx: Context,
	maker: Maker,
	slug: string,
	index: number,
	request: SentRequest,
	made: MadeWith,
	placement: Placement,
	again: string,
) {
	const withoutRequest = updatePost(ctx, slug, "image generate", (post) =>
		Effect.succeed(withBeat(post, index, withoutPending)),
	);
	const saveMedia = (media: ImageMedia) =>
		updatePost(ctx, slug, "image generate", (post) =>
			Effect.succeed(
				withBeat(post, index, (beat) =>
					beat.pending?.requestId === request.requestId
						? { ...beat, pending: { ...beat.pending, media: savedMediaOf(media) } }
						: beat,
				),
			),
		);
	const findMedia =
		request.media === undefined
			? maker.result(request).pipe(Effect.tap(saveMedia))
			: Effect.succeed({ url: request.media.url, flagged: request.media.flagged === true });
	const { bytes, flagged } = yield* findMedia.pipe(
		Effect.flatMap((found) =>
			maker.download(found).pipe(Effect.map((bytes) => ({ bytes, flagged: found.flagged }))),
		),
		Effect.catchReasons("ShortsError", {
			// The provider ended it without billing it, so it will never finish: forget it and free
			// the reservation.
			RequestEnded: (reason) =>
				release(ctx, request.ledgerId).pipe(
					Effect.andThen(withoutRequest),
					Effect.ignore,
					Effect.andThen(
						failBecause(
							new RequestEnded(withCommand(reason, `Run ${again} to send a new request.`)),
						),
					),
				),
			// It's over and may have been billed: forget it, and keep its cost counted.
			RequestGone: (reason) =>
				settle(ctx, request.ledgerId, request.requestId).pipe(
					Effect.andThen(withoutRequest),
					Effect.ignore,
					Effect.andThen(
						failBecause(
							new RequestGone(
								withCommand(reason, `Then run ${again} to send a new request: it pays again.`),
							),
						),
					),
				),
			// The fix leaves out --reroll: running again with it would pick a new seed and pay again.
			ProviderFailed: (reason) =>
				Effect.fail(
					failBecause(
						new ProviderFailed(
							withCommand(
								reason,
								made.tried
									? `Run ${again}: it resumes this request.`
									: `Run ${again} (without --reroll): it resumes this request.`,
							),
						),
					),
				),
		}),
	);

	// Named by its request, so fetching it again after a cut-off write gives the same file.
	const id = attemptIdOf(request.ledgerId);
	const file = attemptFile(index, id, ".jpg");
	yield* Effect.andThen(
		ensureDir(join(postDir(ctx, slug), "images")),
		writeFileAtomic(join(postDir(ctx, slug), file), bytes),
	).pipe(
		// The image is paid for and its request is still saved, so the next run fetches it free.
		Effect.mapError((error) =>
			fail(
				"failed",
				error.message,
				`Free some disk space or fix the folder's permissions, then run ${again}: it fetches the paid image again without paying.`,
			),
		),
	);

	yield* recordAttempt(
		ctx,
		slug,
		"image generate",
		{
			type: "attempt",
			id,
			at: ctx.now().toISOString(),
			job: "image",
			beat: index,
			source: "generated",
			provider: made.provider,
			model: made.model,
			seed: made.seed,
			...(made.prompt === undefined ? {} : { prompt: made.prompt }),
			...(made.style === undefined ? {} : { style: made.style }),
			...(made.world === undefined ? {} : { world: made.world }),
			...(made.avoid === undefined ? {} : { avoid: made.avoid }),
			...(made.references === undefined || made.references.length === 0
				? {}
				: { references: made.references }),
			...(made.usd === undefined ? {} : { usd: made.usd }),
			ledgerId: request.ledgerId,
			file,
			hash: hashBytes(bytes),
			inputHash: made.inputHash,
			...(made.experiment === undefined ? {} : { experiment: made.experiment }),
			...(made.tried ? { tried: true as const } : {}),
			...(made.offered === true ? { offered: true as const } : {}),
			...(made.continuity === undefined ? {} : { continuity: made.continuity }),
			...(flagged ? { flagged: true as const } : {}),
		},
		{
			current: placement.current && !flagged,
			change: beatAfterFetch(made, id, flagged, placement),
		},
	);

	// The image is saved, so a ledger that can't be closed mustn't fail the run: an open
	// reservation counts the same amount as a settled one.
	yield* Effect.ignore(settle(ctx, request.ledgerId, request.requestId));
	ctx.log(
		flagged
			? `beat ${index}: saved ${file}, flagged by ${maker.provider}'s safety checker, so it isn't the beat's image (attempt ${id})`
			: placement.current
				? `beat ${index}: saved ${file}`
				: `beat ${index}: saved ${file} beside the beat's image (attempt ${id})`,
	);
	return flagged;
});

/**
 * Runs `one` for each item, `CONCURRENCY` at a time, and lets every one that started finish even
 * after another fails, so images already paid for are saved. Then fails with the first failure.
 *
 * With `stopAfterFailure`, no item starts after a failure: during a provider outage every new
 * request would reserve money with an unknown outcome. `one` gets `stopped` to check again just
 * before it spends, since an item may wait for a request slot first. Fetching saved requests costs
 * nothing, so that pass goes through every one.
 */
export const everyBeat = <T, R>(
	items: ReadonlyArray<T>,
	one: (item: T, stopped: () => boolean) => Effect.Effect<void, ShortsError, R>,
	{ stopAfterFailure }: { readonly stopAfterFailure: boolean },
): Effect.Effect<void, ShortsError, R> =>
	Effect.suspend(() => {
		// The first failure in time, not in beat order: the one that stopped the rest.
		let firstFailure: ShortsError | undefined;
		const stopped = () => stopAfterFailure && firstFailure !== undefined;
		return Effect.forEach(
			items,
			(item) =>
				Effect.suspend(() =>
					stopped()
						? Effect.void
						: one(item, stopped).pipe(
								Effect.catch((error) =>
									Effect.sync(() => {
										firstFailure ??= error;
									}),
								),
							),
				),
			{ concurrency: CONCURRENCY, discard: true },
		).pipe(
			Effect.andThen(
				Effect.suspend(() =>
					firstFailure === undefined ? Effect.void : Effect.fail(firstFailure),
				),
			),
		);
	});

/**
 * Refuses a beat whose saved request another image provider holds: this one can't fetch it, and
 * sending a new request would drop it.
 */
export const checkFetchable = (
	ctx: Context,
	chosen: ReadonlyArray<Beat>,
	maker: Maker,
	post: Post,
): Effect.Effect<void, ShortsError> => {
	const elsewhere = chosen.find(
		(b) => b.pending !== undefined && b.pending.provider !== maker.provider,
	);
	if (elsewhere?.pending === undefined) return Effect.void;
	const { provider } = elsewhere.pending;
	const fetch = fetchSavedFix(ctx, post, [elsewhere]);
	return Effect.fail(
		fail(
			"conflict",
			`Beat ${elsewhere.index} has a request already paid for with ${provider}, not ${maker.provider}, the image provider in use, so nothing was sent.`,
			`Set image.provider to ${provider} in config.json, then run ${fetch.cli}: it ${fetch.what}.`,
		),
	);
};

/** What a run does with one image: send a new request, fetch its saved one, or nothing. */
export type Action = "generate" | "resume" | "skip";

/** One planned image: a beat, the model and seed it's made with, and what the run does. */
export interface Step {
	readonly beat: Beat;
	readonly model: NamedModel;
	readonly seed: number;
	readonly inputHash: string;
	/** The reference pictures its request goes with, as the user approved them. */
	readonly references: ReadonlyArray<Reference>;
	readonly action: Action;
	/** Its saved request no longer fits the plan, but is fetched first all the same. */
	readonly fetchesSaved: boolean;
	/** Made by `--try`, beside the beat's image. */
	readonly tried: boolean;
	/** Made by `world offer`: a look offered for the opening beat. */
	readonly offered?: boolean | undefined;
	/** The world it's made in; none for a beat without one. */
	readonly world?: SentWorld | undefined;
	/**
	 * A continuing beat made because the beat before it is made in this same run: it is planned
	 * again once that image is saved, so it's sent the new one.
	 */
	readonly follows?: number | undefined;
	/** Made because a beat after it in this run continues from it, and its image is out of date. */
	readonly neededBy?: number | undefined;
	/** Why the image of the beat before stays out of its pictures, for the model's sake. */
	readonly continuity?: ContinuityStepAside | undefined;
}

/** Whether a step calls the provider: to send a new request, or to fetch a saved one. */
export const callsProvider = (step: Step): boolean => step.action !== "skip" || step.fetchesSaved;

/** Fails unless the user approved the post as it stands and every beat can be made. */
export const checkReady = (ctx: Context, post: Post, slug: string) => {
	if (!isScriptApproved(post)) {
		const changed = changesSinceApproval(post);
		return Effect.fail(
			fail(
				"needs-approval",
				changed.length === 0
					? `${slug}'s script isn't approved, so nothing will be spent on images yet.`
					: `${slug} changed since the user approved it (${changed.join(", ")}), so nothing will be spent on images yet.`,
				`Ask the user to read it and approve it in their own terminal: script approve --post ${slug}`,
				[userStep(`script approve --post ${slug}`, "the user's decision, in their own terminal")],
			),
		);
	}
	const beats = post.beats?.items ?? [];
	const withoutPrompt = beats
		.filter((b) => b.prompt === undefined && b.image?.source !== "imported" && b.clip === undefined)
		.map((b) => b.index);
	if (beats.length === 0 || withoutPrompt.length > 0) {
		return Effect.flatMap(nextOf(ctx, post), ({ next, nextSteps }) =>
			Effect.fail(
				fail(
					"not-found",
					beats.length === 0
						? `${slug} has no beats.`
						: `Beats without a prompt: ${withoutPrompt.join(", ")}.`,
					next,
					nextSteps,
				),
			),
		);
	}
	return Effect.void;
};

/** Why a new request can't carry its beat's pictures with its model, or undefined when it can. */
const picturesProblem = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	step: Step,
): Effect.fn.Return<string | undefined, ShortsError> {
	const reference = step.model.reference;
	const index = step.beat.index;
	if (reference === undefined) {
		const whyPictures = step.references.some((ref) => "world" in ref)
			? `is in the world ${step.world?.name ?? ""}, which has reference pictures`
			: "shows characters";
		return `Beat ${index} ${whyPictures}, and ${step.model.name} takes no reference pictures`;
	}
	if (step.references.length > reference.maxPictures) {
		return `Beat ${index} sends ${step.references.length} reference pictures, and ${step.model.name} takes at most ${reference.maxPictures}`;
	}
	// Read here too, so a picture that's gone or changed stops the run before anything is reserved.
	// The image of a beat made earlier in this run doesn't exist yet: it's read once it does.
	const pictures = yield* approvedPictureBytes(ctx, post, readableNow(step));
	const bytes = pictures.reduce((sum, picture) => sum + picture.length, 0);
	return bytes > MAX_REFERENCE_BYTES
		? `Beat ${index}'s reference pictures come to ${(bytes / 1024 / 1024).toFixed(1)} MB, more than the ${MAX_REFERENCE_BYTES / 1024 / 1024} MB one request carries`
		: undefined;
});

/** The pictures of `step` that can be read now: all but the image of a beat made in this run. */
const readableNow = (step: Step): ReadonlyArray<Reference> =>
	step.follows === undefined ? step.references : step.references.filter((ref) => !("beat" in ref));

/**
 * `references` as `model` can take them: without the image of the beat before when the model
 * takes no pictures, or when that image would pass its limit. The reason goes with what's made,
 * so planning knows it before the request's hash is worked out, and a run again skips it.
 */
export const sendableBy = (
	model: NamedModel,
	references: ReadonlyArray<Reference>,
): { readonly references: ReadonlyArray<Reference>; readonly continuity?: ContinuityStepAside } => {
	if (!references.some((ref) => "beat" in ref)) return { references };
	const limit = model.reference?.maxPictures;
	const why: ContinuityStepAside | undefined =
		limit === undefined ? "model" : references.length > limit ? "limit" : undefined;
	return why === undefined
		? { references }
		: { references: references.filter((ref) => !("beat" in ref)), continuity: why };
};

/** Whether `step`'s pictures, the image of the beat before among them, pass one request's size. */
const tooLargeWithContinuity = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	step: Step,
): Effect.fn.Return<boolean, ShortsError> {
	// Its size is known only once the image exists: a beat made earlier in this run is weighed
	// when the step is planned again.
	if (step.follows !== undefined || !step.references.some((ref) => "beat" in ref)) return false;
	const pictures = yield* approvedPictureBytes(ctx, post, step.references);
	return pictures.reduce((sum, picture) => sum + picture.length, 0) > MAX_REFERENCE_BYTES;
});

/** Why the image of the beat before was left out, in words for the log and the dry run. */
export const STEP_ASIDE_WORDS: Readonly<Record<ContinuityStepAside, string>> = {
	model: "the model takes no reference pictures",
	limit: "the approved pictures already fill the model's limit",
	bytes: "it would make the pictures larger than one request carries",
};

/**
 * `step` with the image of the beat before left out when it can't go with its model: the beat is
 * made from its approved pictures alone, as without continuity, and records why, so its image
 * stays current whatever model the next run uses. Never fails the run for it.
 */
export const withContinuitySent = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	step: Step,
): Effect.fn.Return<Step, ShortsError> {
	const byModel = sendableBy(step.model, step.references);
	const why =
		byModel.continuity ?? ((yield* tooLargeWithContinuity(ctx, post, step)) ? "bytes" : undefined);
	if (why === undefined) return step;
	ctx.log(
		`beat ${step.beat.index}: made without the image before it, since ${STEP_ASIDE_WORDS[why]}`,
	);
	const references = step.references.filter((ref) => !("beat" in ref));
	return {
		...step,
		references,
		continuity: why,
		inputHash: imageInputHash(ctx, step.model, step.beat, step.seed, references, step.world),
	};
});

/**
 * `step` reduced to fetching its beat's saved request: resumed as the beat's own when it still
 * fits the beat as approved, else fetched beside the beat's image.
 */
const fetchOnly = (ctx: Context, post: Post, step: Step): Step => {
	const saved = step.beat.pending;
	const fits = saved?.tried !== true && savedRequestFits(ctx, post, step.beat);
	return fits
		? { ...step, action: "resume", fetchesSaved: false }
		: { ...step, action: "skip", fetchesSaved: true };
};

/**
 * Checks, before anything is reserved, that each new request can carry its beat's reference
 * pictures. A beat that can't, but has a request already paid for, is only fetched: refusing it
 * would leave that image stranded, since every fetch plans the same new request. Any other beat
 * that can't fails the run, with the free fetch of the saved requests in its fix.
 */
export const fitPictures = Effect.fn("fitPictures")(function* (
	ctx: Context,
	post: Post,
	steps: ReadonlyArray<Step>,
	referenceModels: ReadonlyArray<string>,
) {
	const fitted: Array<Step> = [];
	const refused: Array<string> = [];
	for (const step of steps) {
		const sent = step.action === "generate" ? yield* withContinuitySent(ctx, post, step) : step;
		const problem =
			sent.action === "generate" && sent.references.length > 0
				? yield* picturesProblem(ctx, post, sent)
				: undefined;
		if (problem === undefined) {
			fitted.push(sent);
		} else if (step.beat.pending !== undefined) {
			ctx.log(`beat ${step.beat.index}: only its saved request is fetched. ${problem}.`);
			fitted.push(fetchOnly(ctx, post, step));
		} else {
			refused.push(problem);
		}
	}
	if (refused.length === 0) return fitted;

	const withSavedRequest = [...new Set(steps.map((step) => step.beat))].filter(
		(beat) => beat.pending !== undefined,
	);
	// Refusing the new requests mustn't hide the free fetch of the saved ones.
	const thenFetch =
		withSavedRequest.length === 0
			? ""
			: ` Saved requests are fetched free: ${fetchSavedFix(ctx, post, withSavedRequest).cli}.`;
	const choose =
		referenceModels.length === 0
			? "No image model in use takes reference pictures: add one under models in config.json (models list shows the fields)"
			: `Use a model that takes them, or takes more: ${referenceModels.join(", ")} (image generate --model <name>, the world's model with world add --model, or image.model in config.json), or name fewer characters with beat set`;
	return yield* fail(
		"usage",
		`${refused.join(". ")}, so nothing was spent.`,
		`${choose}.${thenFetch}`,
	);
});

/**
 * Fails before anything changes when the real run can't go ahead: a setting that can't be used,
 * only when it would pay for something; a missing key, only when it would send or fetch. So a run
 * that only fetches saved requests goes ahead next to a broken setting, as its dry run says.
 * Without the CLI's `--yes` it may only fetch: the post may have changed since its $0 estimate.
 */
export const checkCanRun = Effect.fn("checkCanRun")(function* (
	ctx: Context,
	maker: Maker,
	slug: string,
	steps: ReadonlyArray<Step>,
	mode: RunMode,
): Effect.fn.Return<void, ShortsError> {
	const pays = steps.some((step) => step.action === "generate");
	if (pays) {
		const refusal = settingsRefusal(ctx);
		if (refusal !== undefined) return yield* refusal;
	}
	if (steps.some(callsProvider)) {
		yield* Effect.forEach(maker.keys, (key) => requireKey(ctx, key), { discard: true });
	}
	if (pays && !mode.confirmed) {
		return yield* fail(
			"needs-confirmation",
			`${slug} changed since its estimate of $0 and now needs new images, which cost money; nothing was spent.`,
			"Run the same command again to see the new estimate; if it fits, run it with --yes.",
		);
	}
});

/** `beats 1, 4`, then each try as `beat 3 with flux-dev`. */
const savedNamed = (saved: ReadonlyArray<Step>): string => {
	const made = saved.filter((step) => !step.tried).map((step) => step.beat.index);
	const tries = saved
		.filter((step) => step.tried)
		.map((step) => `beat ${step.beat.index} with ${step.model.name}`);
	return [
		...(made.length === 0 ? [] : [beatsNamed([...made].sort((a, b) => a - b))]),
		...tries,
	].join(", ");
};

/**
 * Over a cap part-way, the error also names the images saved before it stopped, and the beats
 * whose request is paid for but not fetched, with the free fetch for them. Its code stays
 * `over-budget`.
 */
export const stoppedByCap = Effect.fnUntraced(function* (
	ctx: Context,
	slug: string,
	stopped: { readonly message: string; readonly fix: string },
	saved: ReadonlyArray<Step>,
): Effect.fn.Return<never, ShortsError> {
	// Unreadable now, it can't say more than the cap's own error.
	const post = yield* readPost(ctx, slug).pipe(Effect.orElseSucceed(() => undefined));
	const waiting = (post?.beats?.items ?? []).filter((b) => b.pending !== undefined);
	const pending = waiting.map((b) => b.index);
	const fetch = post === undefined ? undefined : fetchSavedFix(ctx, post, waiting);
	return yield* fail(
		"over-budget",
		[
			stopped.message,
			saved.length === 0
				? "No image was saved before it stopped."
				: `Saved before it stopped: ${savedNamed(saved)}.`,
			...(pending.length === 0 ? [] : [`Paid for but not fetched yet: ${beatsNamed(pending)}.`]),
		].join(" "),
		fetch === undefined || pending.length === 0
			? stopped.fix
			: `${stopped.fix} Run ${fetch.cli}: it ${fetch.what}.`,
	);
});

/**
 * Fetches `beat`'s saved request, whatever the plan: it's paid for. Its image is kept as an attempt
 * either way; with `current` it also becomes the beat's image. Returns whether it was flagged.
 */
const fetchSaved = Effect.fn("fetchSaved")(function* (
	ctx: Context,
	maker: Maker,
	slug: string,
	beat: Beat,
	current: boolean,
	resumed: boolean,
) {
	const saved = beat.pending;
	if (saved === undefined) return false;
	// Logged when the step runs, inside its request slot, not while it still waits for one.
	ctx.log(`beat ${beat.index}: resuming request ${saved.requestId}`);
	// An older request doesn't record its prompt: a resumed one was sent for the beat's as it is.
	const made = madeWithSaved(saved, resumed ? beat.prompt : undefined);
	// Only the resumed request is the one planned: an older one is fetched on the way.
	return yield* collectAndSave(
		ctx,
		maker,
		slug,
		beat.index,
		saved,
		made,
		{ current, planned: resumed },
		againOf(slug, beat, made),
	);
});

/**
 * Sends a new request for one step, then fetches its image and records it. Returns whether it was
 * flagged.
 */
const generateOne = Effect.fn("generateOne")(function* (
	ctx: Context,
	maker: Maker,
	slug: string,
	planned: Step,
	experiment: string | undefined,
) {
	const post = yield* readPost(ctx, slug);
	const step = planned.follows === undefined ? planned : yield* planAgain(ctx, post, planned);
	if (step === undefined) return false;
	const request = yield* sendRequest(ctx, maker, step.model, post, { ...step, experiment });
	return yield* collectAndSave(
		ctx,
		maker,
		slug,
		step.beat.index,
		request,
		{
			inputHash: step.inputHash,
			provider: maker.provider,
			model: step.model.name,
			seed: step.seed,
			prompt: step.beat.prompt ?? "",
			usd: requestCost(step.model, step.references.length).usd,
			style: styleOf(ctx, step.world),
			world: step.world?.name,
			avoid: sentAvoid(step.world, step.model),
			experiment,
			tried: step.tried,
			offered: step.offered,
			references: step.references,
			continuity: step.continuity,
		},
		// A try or an offer is made beside the beat's image; anything else replaces it.
		{ current: !step.tried, planned: true },
		againOf(slug, step.beat, { ...step, model: step.model.name }),
	);
});

/**
 * A continuing beat's step planned again once the beat before it was made in this run, so it's
 * sent that beat's new image; undefined when its own image fits after all (the beat before was
 * flagged, say, and kept its image). It was counted and confirmed with the run, so this never
 * adds a cost the user didn't see.
 */
const planAgain = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	step: Step,
): Effect.fn.Return<Step | undefined, ShortsError> {
	const beat = post.beats?.items.find((b) => b.index === step.beat.index) ?? step.beat;
	if (imageFits(ctx, post, beat, step.seed)) return undefined;
	const references = referencesFor(post, beat, step.world?.name);
	const replanned = yield* withContinuitySent(ctx, post, {
		...step,
		beat,
		references,
		follows: undefined,
		continuity: undefined,
		inputHash: imageInputHash(ctx, step.model, beat, step.seed, references, step.world),
	});
	const problem =
		replanned.references.length === 0 ? undefined : yield* picturesProblem(ctx, post, replanned);
	if (problem !== undefined) {
		return yield* fail(
			"usage",
			`${problem}, so nothing was spent on it.`,
			"Run image generate --dry-run again to see the plan as it stands.",
		);
	}
	return replanned;
});

/** `steps`, grouped by beat, each group in plan order. */
const byBeat = (steps: ReadonlyArray<Step>): ReadonlyArray<ReadonlyArray<Step>> => {
	const groups = new Map<number, Array<Step>>();
	for (const step of steps) {
		groups.set(step.beat.index, [...(groups.get(step.beat.index) ?? []), step]);
	}
	return [...groups.values()];
};

/**
 * `steps` grouped by beat, a continuing beat's steps joined to the group of the beat it follows:
 * each group is made one step after another, so a beat is sent the image made just before it.
 * Steps come in beat order, so the beat a step follows always has its group already.
 */
export const chainsOf = (steps: ReadonlyArray<Step>): ReadonlyArray<ReadonlyArray<Step>> => {
	const groups: Array<Array<Step>> = [];
	const groupOfBeat = new Map<number, Array<Step>>();
	for (const step of steps) {
		const joined =
			groupOfBeat.get(step.beat.index) ??
			(step.follows === undefined ? undefined : groupOfBeat.get(step.follows));
		const group = joined ?? [];
		if (joined === undefined) groups.push(group);
		group.push(step);
		groupOfBeat.set(step.beat.index, group);
	}
	return groups;
};

/**
 * A failure of a chain's step, naming the beats after it that were skipped, with nothing reserved.
 * The same kind of reason, so whatever handles that reason still does.
 */
const withSkipped = (error: ShortsError, skipped: ReadonlyArray<number>): ShortsError => {
	if (skipped.length === 0) return error;
	const one = skipped.length === 1;
	const skippedWords = `${beatsNamed(skipped).replace(/^b/u, "B")} continue${one ? "s" : ""} from it, so ${one ? "it was" : "they were"} skipped and nothing was reserved for ${one ? "it" : "them"}.`;
	const Reason = error.reason.constructor as new (
		fields: typeof error.reason,
	) => typeof error.reason;
	return failBecause(new Reason({ ...error.reason, message: `${error.message} ${skippedWords}` }));
};

/**
 * Runs a plan, holding the images lock. Every saved request first, whatever its plan, in a pass of
 * its own: they're paid for, so neither a new request nor a cap that stops one can leave them
 * behind; `fetchedIsCurrent` says, from the beat's step that fetches it, whether its image becomes
 * the beat's. Then the new requests, beats `CONCURRENCY` at a time, a beat's own one after another.
 * Each request holds one of the provider's slots while it's in flight, so posts running at once
 * share the provider's limit. Returns the beats with an image the provider flagged, in order.
 */
export const runPlan = Effect.fn("runPlan")(function* (
	ctx: Context,
	maker: Maker,
	slug: string,
	steps: ReadonlyArray<Step>,
	{
		fetchedIsCurrent,
		experiment,
	}: {
		readonly fetchedIsCurrent: (step: Step) => boolean;
		readonly experiment: string | undefined;
	},
) {
	const saved: Array<Step> = [];
	const markSaved = (step: Step) => Effect.tap(() => Effect.sync(() => saved.push(step)));
	const flaggedBeats = new Set<number>();
	const noteFlagged = (step: Step) =>
		Effect.flatMap((flagged: boolean) =>
			Effect.sync(() => {
				if (flagged) flaggedBeats.add(step.beat.index);
			}),
		);
	const inSlot = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
		withRequestSlot(ctx, maker.provider, "image generate", slug, effect);

	// One fetch per saved request: a try plans several steps for its beat.
	const fetching = byBeat(steps)
		.map((group) => group.find((step) => step.action === "resume") ?? group[0])
		.filter((step): step is Step => step?.beat.pending !== undefined);
	yield* everyBeat(
		fetching,
		(step) => {
			const current = fetchedIsCurrent(step);
			const fetch = fetchSaved(ctx, maker, slug, step.beat, current, step.action === "resume").pipe(
				noteFlagged(step),
			);
			// Only a resumed request finishes its step: the others still need a new image, or keep theirs.
			return inSlot(step.action === "resume" ? fetch.pipe(markSaved(step)) : fetch);
		},
		{ stopAfterFailure: false },
	);
	yield* everyBeat(
		chainsOf(steps.filter((step) => step.action === "generate")),
		(group, stopped) =>
			Effect.forEach(
				group,
				(step, i) =>
					// Checked again once the slot is free: another beat may have failed meanwhile.
					inSlot(
						Effect.suspend(() =>
							stopped()
								? Effect.void
								: generateOne(ctx, maker, slug, step, experiment).pipe(
										noteFlagged(step),
										markSaved(step),
									),
						),
					).pipe(
						Effect.mapError((error) =>
							withSkipped(
								error,
								group.slice(i + 1).map((later) => later.beat.index),
							),
						),
					),
				{ discard: true },
			),
		{ stopAfterFailure: true },
	).pipe(
		Effect.catchReason("ShortsError", "OverBudget", (reason) =>
			stoppedByCap(ctx, slug, reason, saved),
		),
	);
	return [...flaggedBeats].sort((a, b) => a - b);
});
