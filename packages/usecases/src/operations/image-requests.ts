// Paid image requests, as `image generate` and its `--try` send them: reserve, send, save the
// request in post.json, fetch the image, record it as an attempt, settle.
//
// The request is saved before waiting, so a run cut short picks it up again instead of paying
// twice. Every fetched image is kept as an attempt in a file of its own; the run decides whether
// it also becomes the beat's image. One real run at a time makes a post's images (`images.lock`),
// and no command drops a saved request before it's fetched.

import { join } from "node:path";
import { fail, failBecause, RequestEnded, type ShortsError } from "@shorts-studio/domain/errors";
import { imageAmount } from "@shorts-studio/domain/models";
import {
	type Beat,
	changesSinceApproval,
	isScriptApproved,
	mapBeats,
	type Pending,
	type Post,
	withoutPending,
} from "@shorts-studio/domain/post";
import { Effect } from "effect";
import type { Context } from "../context.ts";
import { ensureDir, hashBytes, writeFileAtomic } from "../files.ts";
import { fullPrompt, imageInputHash, seedOf } from "../freshness.ts";
import { attemptFile, attemptIdOf, recordAttempt, styleOf } from "../history.ts";
import { requireKey } from "../inputs.ts";
import { release, releaseIfNothingBilled, reserve, settingsRefusal, settle } from "../ledger.ts";
import { busyPost, withLock } from "../lock.ts";
import { costOf, type NamedModel } from "../models.ts";
import type { RunMode } from "../operation.ts";
import { sendUninterrupted, withSubmitDeadline } from "../paid-request.ts";
import type { ImageMaker, ImageRequest } from "../ports.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { withRequestSlot } from "../slots.ts";
import { agentStep, userStep } from "../steps.ts";
import { nextOf } from "./post.ts";

export type Maker = ImageMaker["Service"];

/** How many beats are generated at once. */
export const CONCURRENCY = 3;

/** What one image at `IMAGE_SIZE` costs with `model`. */
export const imageCost = (model: NamedModel) => costOf(model, imageAmount(model));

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
) =>
	withLock(join(postDir(ctx, slug), "images.lock"), command, busyPost(slug), use, {
		processStartedAt: ctx.processStartedAt,
		machine: ctx.machineId(),
	});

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
	request: { readonly tried: boolean; readonly model: string; readonly seed: number },
): string =>
	request.tried
		? `image generate --post ${slug} --beat ${beat.index} --model ${request.model} --try${request.seed === seedOf(slug, beat) ? "" : " --reroll"} --yes`
		: `image generate --post ${slug} --yes`;

/**
 * The free fetch of `beats`' saved requests, all sent with `model`: its `args`, its command, and
 * what it does. A request sent by `--try` is fetched with `--try`, so it stays beside the current
 * image; `model` is the one that sent them, so the fetch doesn't plan new images with another.
 */
const freeFetch = (slug: string, beats: ReadonlyArray<Beat>, model?: string) => {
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
 * Whether fetching `beat`'s saved request with the model that sent it also makes a new image: its
 * prompt, seed or style changed since the request was sent, and its image doesn't fit either.
 */
const fetchAlsoGenerates = (ctx: Context, slug: string, beat: Beat): boolean => {
	const saved = beat.pending;
	if (saved === undefined || beat.prompt === undefined) return false;
	const seed = triedRerolled(slug, beat) ? saved.seed : seedOf(slug, beat);
	const hash = imageInputHash(ctx, saved.model, beat, seed);
	return (
		saved.inputHash !== hash && beat.image?.inputHash !== hash && beat.image?.source !== "imported"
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
		const key = `${beat.pending.model}\u0000${beat.pending.tried === true}\u0000${triedRerolled(slug, beat)}`;
		groups.set(key, [...(groups.get(key) ?? []), beat]);
	}
	return [...groups.values()];
};

/**
 * How a refusal's fix fetches `beats`' saved requests: one command per model that sent them, so
 * none plans a new image with another model. It says when a beat changed since its request, since
 * the same run then also pays for a new image.
 */
export const fetchSavedFix = (ctx: Context, slug: string, beats: ReadonlyArray<Beat>) => {
	const saved = beats.filter((beat) => beat.pending !== undefined);
	const cli = fetchGroups(slug, saved)
		.map((group) => freeFetch(slug, group, group[0]?.pending?.model).cli)
		.join(", then ");
	const changed = saved.filter((beat) => fetchAlsoGenerates(ctx, slug, beat)).map((b) => b.index);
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
		return agentStep("image_generate", fetch.args, { note: fetch.what });
	});

/** What a new request is sent for, besides its model and seed. */
export interface RequestFor {
	readonly beat: Beat;
	readonly seed: number;
	readonly inputHash: string;
	/** Sent by `--try`: the beat's seed stays as it is, and its image is made beside the current one. */
	readonly tried: boolean;
	readonly experiment?: string | undefined;
}

/**
 * Sends one beat's request and saves it, with the new seed of a reroll, in the same write. Nothing
 * interrupts it (`sendUninterrupted`): stopped mid-send, the request would be paid for and lost.
 */
export const sendRequest = Effect.fn("sendRequest")(function* (
	ctx: Context,
	maker: Maker,
	model: NamedModel,
	slug: string,
	{ beat, seed, inputHash, tried, experiment }: RequestFor,
) {
	const cost = imageCost(model);
	const style = styleOf(ctx);
	const again = againOf(slug, beat, { tried, model: model.name, seed });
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
				maker.submit(model, fullPrompt(ctx, beat.prompt ?? ""), seed),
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
							...(tried ? { tried: true as const } : {}),
							...(experiment === undefined ? {} : { experiment }),
						},
					})),
				),
			);
			ctx.log(`beat ${beat.index}: submitted (${submitted.requestId})`);
			return sent;
		}),
	);
});

/** What an image was made from, as its attempt records it. */
export interface MadeWith {
	readonly inputHash: string;
	readonly provider: string;
	readonly model: string;
	readonly seed: number;
	/** The beat's prompt, without the brand's style; unknown for an old request sent for an older one. */
	readonly prompt?: string | undefined;
	readonly usd?: number | undefined;
	/** The brand's style as it was sent; unknown for an old request. */
	readonly style?: string | undefined;
	readonly experiment?: string | undefined;
	readonly tried: boolean;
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
		experiment: saved.experiment,
		tried: saved.tried === true,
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
		const flag = { attempt, prompt: made.prompt, seed: made.seed, inputHash: made.inputHash };
		return { ...fetched, flagged: flag };
	};

/**
 * Fetches a sent request's image, keeps it in a file of its own and records it as an attempt, then
 * settles the request's reservation. With `current`, the image also becomes the beat's, unless the
 * provider's safety checker flagged it. Returns whether it did.
 */
export const collectAndSave = Effect.fn("collectAndSave")(function* (
	ctx: Context,
	maker: Maker,
	slug: string,
	index: number,
	request: ImageRequest & { readonly ledgerId: string },
	made: MadeWith,
	placement: Placement,
	again: string,
) {
	const forgetRequest = release(ctx, request.ledgerId).pipe(
		Effect.andThen(
			updatePost(ctx, slug, "image generate", (post) =>
				Effect.succeed(withBeat(post, index, withoutPending)),
			),
		),
		Effect.ignore,
	);
	const { bytes, flagged } = yield* maker.collect(request).pipe(
		Effect.catchReasons("ShortsError", {
			// The provider ended this request without an image, so it will never finish: forget it
			// and free the reservation.
			RequestEnded: (reason) =>
				forgetRequest.pipe(
					Effect.andThen(
						failBecause(
							new RequestEnded({
								message: reason.message,
								fix: `Run ${again} to send a new request.`,
							}),
						),
					),
				),
			// The fix leaves out --reroll: running again with it would pick a new seed and pay again.
			ProviderFailed: (reason) =>
				Effect.fail(
					fail(
						"provider",
						reason.message,
						made.tried
							? `Run ${again}: it resumes this request.`
							: `Run ${again} (without --reroll): it resumes this request.`,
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
			...(made.usd === undefined ? {} : { usd: made.usd }),
			ledgerId: request.ledgerId,
			file,
			hash: hashBytes(bytes),
			inputHash: made.inputHash,
			...(made.experiment === undefined ? {} : { experiment: made.experiment }),
			...(made.tried ? { tried: true as const } : {}),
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
		let first: ShortsError | undefined;
		const stopped = () => stopAfterFailure && first !== undefined;
		return Effect.forEach(
			items,
			(item) =>
				Effect.suspend(() =>
					stopped()
						? Effect.void
						: one(item, stopped).pipe(
								Effect.catch((error) =>
									Effect.sync(() => {
										first ??= error;
									}),
								),
							),
				),
			{ concurrency: CONCURRENCY, discard: true },
		).pipe(
			Effect.andThen(
				Effect.suspend(() => (first === undefined ? Effect.void : Effect.fail(first))),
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
	slug: string,
): Effect.Effect<void, ShortsError> => {
	const elsewhere = chosen.find(
		(b) => b.pending !== undefined && b.pending.provider !== maker.provider,
	);
	if (elsewhere?.pending === undefined) return Effect.void;
	const { provider } = elsewhere.pending;
	const fetch = fetchSavedFix(ctx, slug, [elsewhere]);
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
	readonly action: Action;
	/** Its saved request no longer fits the plan, but is fetched first all the same. */
	readonly fetchesSaved: boolean;
	/** Made by `--try`, beside the beat's image. */
	readonly tried: boolean;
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
	const waiting = yield* readPost(ctx, slug).pipe(
		Effect.map((post) => (post.beats?.items ?? []).filter((b) => b.pending !== undefined)),
		// Unreadable now, it can't say more than the cap's own error.
		Effect.orElseSucceed((): ReadonlyArray<Beat> => []),
	);
	const pending = waiting.map((b) => b.index);
	const fetch = fetchSavedFix(ctx, slug, waiting);
	return yield* fail(
		"over-budget",
		[
			stopped.message,
			saved.length === 0
				? "No image was saved before it stopped."
				: `Saved before it stopped: ${savedNamed(saved)}.`,
			...(pending.length === 0 ? [] : [`Paid for but not fetched yet: ${beatsNamed(pending)}.`]),
		].join(" "),
		pending.length === 0 ? stopped.fix : `${stopped.fix} Run ${fetch.cli}: it ${fetch.what}.`,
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
	step: Step,
	experiment: string | undefined,
) {
	const request = yield* sendRequest(ctx, maker, step.model, slug, { ...step, experiment });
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
			usd: imageCost(step.model).usd,
			style: styleOf(ctx),
			experiment,
			tried: step.tried,
		},
		// A try is made beside the beat's image; anything else replaces it.
		{ current: !step.tried, planned: true },
		againOf(slug, step.beat, { tried: step.tried, model: step.model.name, seed: step.seed }),
	);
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
		byBeat(steps.filter((step) => step.action === "generate")),
		(group, stopped) =>
			Effect.forEach(
				group,
				(step) =>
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
