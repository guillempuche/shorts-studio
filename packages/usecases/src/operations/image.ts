// `image generate`: one image per beat, from the beat's prompt and the brand's style suffix.
//
// It spends money, so it needs the approved script (the morning check), `--yes` on the CLI,
// and room under the spending caps. Each paid call is reserved in the ledger before it is sent.
// The provider's request is saved in post.json before waiting for the image. So if a run is cut
// short, the next run picks that request up again instead of paying twice. Beats whose image is
// already up to date are skipped. `--reroll` gives the chosen beats a new seed. `--try` makes
// images beside the current ones instead, one per model (`image-try.ts`).
//
// Every image it makes is kept as an attempt in the post's history, in a file of its own. One real
// run at a time makes a post's images (`images.lock`), and it fetches every saved request before
// it sends a new one. No command drops a saved request before it's fetched.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { sameReferences } from "@shorts-studio/domain/characters";
import {
	continuityOf,
	gapWords,
	madeAgainAfter,
	plannedTogether,
	previousBeat,
	referencesFor,
} from "@shorts-studio/domain/continuity";
import { type WorldName, worldNameOf } from "@shorts-studio/domain/manifest/world";
import {
	type Beat,
	isScriptApproved,
	type Post,
	referencesIn,
	worldsInUse,
} from "@shorts-studio/domain/post";
import { agentStep, beatsNamed, beatsOfPost, fail, type ShortsError } from "@shorts-studio/kernel";
import { Effect, Result, Schema } from "effect";
import type { Context } from "../context.ts";
import { readHistory } from "../history.ts";
import { avoidRouteOf, fitsBeat, type SentWorld, sentWorldOf } from "../image-look.ts";
import { imageFits, imageInputHash, rerolledSeed } from "../images/freshness.ts";
import { ImageMaker } from "../images/ports.ts";
import { Budget, budgetFor, budgetLine } from "../ledger.ts";
import { seedOf } from "../manifest/beat-seed.ts";
import { clipRequestHeld } from "../manifest/clip-requests.ts";
import { approvalBeforeFetching } from "../manifest/user-decisions.ts";
import { chooseModel, modelsFor, type NamedModel } from "../models.ts";
import { roundUsd, usd } from "../money.ts";
import { defineOperation, p, type RunMode } from "../operation.ts";
import { postDir, readPost, refuseArchived, withImagesLock } from "../post-store.ts";
import { checkWorldPictures, knownWorld, type UsableWorld, usableWorld } from "../worlds.ts";
import {
	PRICE_ONLY,
	planBeforeApproval,
	type WaitsFor,
	WaitsForField,
	waitsForLine,
} from "./before-approval.ts";
import {
	callsProvider,
	checkCanRun,
	checkFetchable,
	checkReady,
	fetchSavedFix,
	fitPictures,
	freeFetchSteps,
	requestCost,
	runPlan,
	STEP_ASIDE_WORDS,
	type Step,
	sendableBy,
} from "./image-requests.ts";
import { checkTryable, planTries, type TryOf } from "./image-try.ts";
import {
	beatsWithoutPrompt,
	keptOff,
	lookNotPicked,
	NextFields,
	nextAfterDryRun,
	nextBeforeApproval,
	nextOf,
} from "./post.ts";

const Planned = Schema.Struct({
	beat: Schema.Int,
	model: Schema.String,
	action: Schema.Literals(["generate", "resume", "skip"]),
	estimateUsd: Schema.Finite,
	/**
	 * The beat's saved request was sent for an earlier prompt, seed, pictures or world (a try's for
	 * another model or world). It's paid for, so it's fetched first, at no cost; `action` says what
	 * the beat needs after that.
	 */
	fetchesSaved: Schema.optionalKey(Schema.Literal(true)),
	/** Made by `--try`, beside the beat's image. */
	tried: Schema.optionalKey(Schema.Literal(true)),
	/** How many reference pictures go with its request. */
	pictures: Schema.optionalKey(Schema.Int),
	/** Skipped: this very request came back flagged by the provider's safety checker. */
	flagged: Schema.optionalKey(Schema.Literal(true)),
	/** The world it's made in. */
	world: Schema.optionalKey(Schema.String),
	/**
	 * How its world's avoid list goes: in the model's negative prompt, as a "Leave out:" sentence,
	 * or not at all, for a model that would draw what it names.
	 */
	avoid: Schema.optionalKey(Schema.Literals(["negative", "exclude", "omitted"])),
	/** It continues from this beat, made earlier in the same run, and is sent its new image. */
	follows: Schema.optionalKey(Schema.Int),
	/** Made because this later beat continues from it, and its image is out of date. */
	neededBy: Schema.optionalKey(Schema.Int),
	/** For a continuing beat: whether the image of the beat before goes with it, and if not, why. */
	continuity: Schema.optionalKey(Schema.String),
});

/**
 * The worlds whose avoid list isn't sent because their beats' model would draw what it names, with
 * the positive wording to use instead. Empty when every list goes, or there's none.
 */
const avoidLine = ({
	planned,
}: {
	readonly planned: ReadonlyArray<{
		readonly world?: string | undefined;
		readonly avoid?: "negative" | "exclude" | "omitted" | undefined;
		readonly model: string;
	}>;
}): string => {
	const unsent = planned.filter((item) => item.avoid === "omitted" && item.world !== undefined);
	if (unsent.length === 0) return "";
	const worlds = [...new Set(unsent.map((item) => item.world))].join(", ");
	const models = [...new Set(unsent.map((item) => item.model))].join(", ");
	return `\nThe avoid list of ${worlds} isn't sent to ${models}: these models draw what a prompt names, even to forbid it. Say what the image shows instead in the world's style, e.g. "clean, unmarked surfaces" for "no text".`;
};

/**
 * The beats a safety checker flagged: those this run fetched, kept as attempts and not placed,
 * and those it skipped because their unchanged request was flagged before.
 */
const flaggedLine = ({
	planned,
	flagged,
}: {
	readonly planned: ReadonlyArray<typeof Planned.Type>;
	readonly flagged: ReadonlyArray<number>;
}): string => {
	const skipped = planned.filter((item) => item.flagged === true).map((item) => item.beat);
	return [
		...(flagged.length === 0
			? []
			: [`\nThe safety checker flagged ${beatsNamed(flagged)}: ${keptOff(flagged)}.`]),
		...(skipped.length === 0
			? []
			: [
					`\nSkipped ${beatsNamed(skipped)}: the same request was flagged by the safety checker before.`,
				]),
	].join("");
};

// How a continuity note starts when the image before stays out; `chainLines` reads it back.
const NOT_SENT = "not sent: ";

/**
 * For a beat that continues and is made in this run: whether the image of the beat before goes
 * with it, and if not, why. A beat made from a picture made earlier in the run is sent it.
 */
const continuityNote = (post: Post, step: Step): string | undefined => {
	if (step.action !== "generate" || step.beat.continues !== true || step.tried) return undefined;
	if (step.continuity !== undefined) return `${NOT_SENT}${STEP_ASIDE_WORDS[step.continuity]}`;
	if (step.follows !== undefined) return `sent: beat ${step.follows}'s new image`;
	const continuity = continuityOf(post, step.beat);
	if (continuity === undefined) return undefined;
	return "reference" in continuity
		? `sent: beat ${continuity.reference.beat}'s image`
		: `${NOT_SENT}${gapWords(continuity)}`;
};

/**
 * The beats a run makes because of continuity: those made after a beat they continue from, and
 * those made first because a later one needs them. Then each continuing beat whose earlier image
 * can't go, said once: it's made all the same.
 */
const chainLines = ({
	planned,
}: {
	readonly planned: ReadonlyArray<typeof Planned.Type>;
}): string => {
	const lines: Array<string> = [];
	const byLeader = new Map<number, Array<number>>();
	for (const item of planned) {
		if (item.follows === undefined) continue;
		// A chain is named by its first beat: beat 5 follows 4, which follows 3.
		const leader = [...byLeader].find(([, beats]) => beats.includes(item.follows as number))?.[0];
		const key = leader ?? item.follows;
		byLeader.set(key, [...(byLeader.get(key) ?? []), item.beat]);
	}
	for (const [leader, beats] of byLeader) {
		const one = beats.length === 1;
		lines.push(
			`\n${beatsNamed(beats).replace(/^b/u, "B")} follow${one ? "s" : ""} beat ${leader}: ${one ? "it continues" : "they continue"} from it, so ${one ? "it's" : "they're"} made again after it.`,
		);
	}
	for (const item of planned) {
		if (item.neededBy !== undefined) {
			lines.push(
				`\nBeat ${item.beat} is made first: beat ${item.neededBy} continues from it, and its image is out of date.`,
			);
		}
		if (item.continuity?.startsWith(NOT_SENT) === true) {
			lines.push(
				`\nBeat ${item.beat} is made without the image before it, ${item.continuity.slice(NOT_SENT.length)}.`,
			);
		}
	}
	return lines.join("");
};

/** The beat's request came back flagged before, unchanged: sending it again pays for the same. */
const flaggedBefore = (beat: Beat, inputHash: string): boolean =>
	beat.flagged?.inputHash === inputHash;

/**
 * Refuses to reroll a beat whose request is saved but not fetched: the reroll would drop an image
 * already paid for, and a reroll run again after Ctrl-C would pay a third time.
 */
const checkRerollable = (
	ctx: Context,
	chosen: ReadonlyArray<Beat>,
	post: Post,
): Effect.Effect<void, ShortsError> => {
	const waiting = chosen.filter((b) => b.pending !== undefined);
	const saved = waiting.map((b) => b.index);
	if (saved.length === 0) return Effect.void;
	const fetch = fetchSavedFix(ctx, post, waiting);
	const one = saved.length === 1;
	const named = beatsNamed(saved);
	return Effect.fail(
		fail(
			"conflict",
			`${named.charAt(0).toUpperCase()}${named.slice(1)} ${one ? "has a request" : "have requests"} already paid for and not fetched yet, so nothing was rerolled.`,
			// A saved try sent with the next seed is fetched with --reroll, as its command says.
			`Run ${fetch.cli}${fetch.cli.startsWith("image generate") && !fetch.cli.includes("--reroll") ? " without --reroll" : ""} first: it ${fetch.what}. Then reroll ${one ? "it" : "them"}.`,
		),
	);
};

/**
 * Plans one beat: resume its saved request, generate it, or skip it. A saved request that no
 * longer fits is still fetched first (`fetchesSaved`). A reroll plans the next seed, and saves it
 * only with the new request.
 */
const planBeat = (
	ctx: Context,
	{ modelOf, worldOf }: BeatSetup,
	post: Post,
	beat: Beat,
	reroll: boolean,
): Step => {
	const model = modelOf(beat);
	const world = worldOf(beat);
	const worldName = worldNameOf(post, beat);
	const seed = reroll ? rerolledSeed(post.slug, beat) : seedOf(post.slug, beat);
	const { references, continuity } = sendableBy(model, referencesFor(post, beat, worldName));
	const inputHash = imageInputHash(ctx, model, beat, seed, references, world);
	// An image the user brought (Midjourney, a photo) or chose (`attempt pick`) stays unless
	// the beat is rerolled or its prompt or pictures change. A beat without a prompt (allowed
	// only with an imported image) is never sent, rerolled or not.
	const keepsImported = beat.image?.source === "imported" && !reroll;
	const keepsPicked =
		beat.image?.picked === true &&
		beat.image.prompt === beat.prompt &&
		sameReferences(
			beat.image.references,
			referencesFor(post, beat, worldName, beat.image.continuity),
		) &&
		!reroll;
	// A saved try resumes only as the request it was; the beat's own request resumes while it
	// still fits the beat, whatever model, style or world sent it.
	const saved = beat.pending;
	const resumes =
		saved !== undefined &&
		(saved.tried === true
			? saved.inputHash === inputHash
			: fitsBeat(
					saved,
					beat,
					seed,
					referencesFor(post, beat, worldName, saved.continuity),
					worldName,
					() => saved.inputHash === imageInputHash(ctx, saved.model, beat, seed, references),
				));
	// A generated image whose file is gone is made again, with the same seed.
	const fileThere =
		beat.image === undefined || existsSync(join(postDir(ctx, post.slug), beat.image.file));
	const upToDate =
		keepsImported || (fileThere && (keepsPicked || imageFits(ctx, post, beat, seed)));
	const action =
		beat.prompt === undefined
			? "skip"
			: resumes
				? "resume"
				: upToDate || flaggedBefore(beat, inputHash)
					? "skip"
					: "generate";
	return {
		beat,
		model,
		seed,
		inputHash,
		references,
		action,
		fetchesSaved: beat.pending !== undefined && !resumes,
		tried: false,
		world,
		...(continuity === undefined ? {} : { continuity }),
	};
};

/**
 * Plans the chosen beats, and the beats their images carry on into:
 * - before them, an out-of-date beat a chosen one continues from, made first so a picture that no
 *   longer fits its own beat is never sent (`neededBy`);
 * - after them, every beat that continues from one this run makes or resumes, in the same world,
 *   made once that image is saved (`follows`). An image the user brought stays unless its beat is
 *   rerolled. A beat that shows a clip joins only when named, and one with a clip paid for never
 *   does: its clip is made from the image it shows now.
 * A follower is priced with the image it will be sent, which doesn't exist yet.
 */
const planOf = (
	ctx: Context,
	setup: BeatSetup,
	post: Post,
	chosen: ReadonlyArray<Beat>,
	{ reroll, named }: { readonly reroll: boolean; readonly named: ReadonlySet<number> | undefined },
): ReadonlyArray<Step> => {
	const items = [...(post.beats?.items ?? [])].sort((a, b) => a.index - b.index);
	const rerolled = new Set(reroll ? chosen.map((beat) => beat.index) : []);
	// Whether a new image of `earlier` is sent for `beat`: an image the user brought stays unless rerolled.
	const madeWith = (earlier: Beat, beat: Beat): boolean =>
		rerolled.has(beat.index)
			? plannedTogether(post, earlier, beat)
			: madeAgainAfter(post, earlier, beat);

	// Each beat to plan, with the later beat that needs it made first; undefined for a chosen one.
	// Walking back from each chosen beat adds every out-of-date beat it continues from.
	const wanted = new Map<number, number | undefined>(chosen.map((beat) => [beat.index, undefined]));
	for (const beat of chosen) {
		let later = beat;
		let earlier = previousBeat(post, later);
		while (
			earlier !== undefined &&
			!wanted.has(earlier.index) &&
			madeWith(earlier, later) &&
			earlier.image?.source !== "imported" &&
			planBeat(ctx, setup, post, earlier, false).action === "generate"
		) {
			wanted.set(earlier.index, later.index);
			later = earlier;
			earlier = previousBeat(post, later);
		}
	}

	// In beat order, so a beat knows whether the one before is made or resumed in this run.
	const remade = new Set<number>();
	const steps: Array<Step> = [];
	for (const beat of items) {
		const earlier = previousBeat(post, beat);
		const followsRemade =
			earlier !== undefined &&
			remade.has(earlier.index) &&
			madeWith(earlier, beat) &&
			(beat.clip === undefined || named?.has(beat.index) === true);
		if (!wanted.has(beat.index) && !followsRemade) continue;
		const planned = planBeat(ctx, setup, post, beat, rerolled.has(beat.index));
		const neededBy = wanted.get(beat.index);
		const step: Step =
			followsRemade && earlier !== undefined
				? {
						...planned,
						action: "generate",
						fetchesSaved: beat.pending !== undefined,
						follows: earlier.index,
						...sendableBy(planned.model, [
							...referencesIn(post, beat, worldNameOf(post, beat)),
							// Its hash is known once the beat before is made: the step is planned again then.
							{ beat: earlier.index, hash: "" },
						]),
					}
				: { ...planned, ...(neededBy === undefined ? {} : { neededBy }) };
		if (step.action === "generate" || step.action === "resume") remade.add(beat.index);
		steps.push(step);
	}
	return steps;
};

/**
 * `steps` once their pictures are fitted, without a follower whose beat before isn't made after
 * all (only its saved request is fetched): a chosen one is planned on its own again, and one that
 * only following brought in is left out, so the estimate counts only what the run pays for. The
 * same `steps` when nothing changed.
 */
const settleFollowers = (
	steps: ReadonlyArray<Step>,
	chosen: ReadonlySet<number>,
	planAlone: (beat: Beat) => Step,
): ReadonlyArray<Step> => {
	const remade = new Set<number>();
	const settled: Array<Step> = [];
	let changed = false;
	for (const step of steps) {
		const orphan = step.follows !== undefined && !remade.has(step.follows);
		const kept = !orphan ? step : chosen.has(step.beat.index) ? planAlone(step.beat) : undefined;
		changed ||= orphan;
		if (kept === undefined) continue;
		if (kept.action === "generate" || kept.action === "resume") remade.add(kept.beat.index);
		settled.push(kept);
	}
	return changed ? settled : steps;
};

/** How each beat is made: its model and its world, as the run resolved them, and what a try makes. */
export interface BeatSetup {
	readonly modelOf: (beat: Beat) => NamedModel;
	readonly worldOf: (beat: Beat) => SentWorld | undefined;
	readonly triesOf: (beat: Beat) => ReadonlyArray<TryOf>;
	/**
	 * Stops, before anything is reserved, steps that would send a request in a world that can't be
	 * used now, or whose pictures changed since the user approved them.
	 */
	readonly refuse: (steps: ReadonlyArray<Step>) => Effect.Effect<void, ShortsError>;
}

/**
 * Each beat's world, read once for the run, and its model: `--model` when given, else its world's
 * preferred model, else the configured one. A try makes one image per model asked, or per world
 * in `tryWorlds`, each with its own model unless `--model` names some.
 */
const setupOf = Effect.fnUntraced(function* (
	ctx: Context,
	maker: ImageMaker["Service"],
	post: Post,
	models: ReadonlyArray<NamedModel>,
	modelGiven: boolean,
	tryWorlds: ReadonlyArray<WorldName>,
) {
	// The first --model, else the configured one: `modelsAsked` always gives at least one.
	const runModel = models[0] as NamedModel;
	// A world of the post's that can't be used stops only the requests that would be sent in it
	// (`refuse`): a request already paid for is still fetched, before the provider drops it.
	const worlds = new Map<WorldName, UsableWorld>();
	const unusable = new Map<WorldName, ShortsError>();
	for (const worldName of worldsInUse(post)) {
		const read = yield* Effect.result(usableWorld(ctx, worldName));
		if (Result.isSuccess(read)) worlds.set(worldName, read.success);
		else unusable.set(worldName, read.failure);
	}
	// A world a try names is asked for by name, so one that can't be used stops the run.
	for (const worldName of tryWorlds) {
		if (!worlds.has(worldName)) worlds.set(worldName, yield* usableWorld(ctx, worldName));
	}
	const preferredModels = new Map<string, NamedModel>();
	for (const [worldName, { world }] of worlds) {
		const modelName = world.model;
		if (modelName === undefined || modelGiven || preferredModels.has(modelName)) continue;
		const chosen = yield* Effect.result(chooseModel(ctx, maker, "image", modelName));
		if (Result.isSuccess(chosen)) preferredModels.set(modelName, chosen.success);
		else unusable.set(worldName, chosen.failure);
	}
	const sentOf = (worldName: WorldName | undefined) => {
		const world = worldName === undefined ? undefined : worlds.get(worldName);
		return world === undefined ? undefined : sentWorldOf(world);
	};
	const modelIn = (worldName: WorldName | undefined) => {
		const modelName = worldName === undefined ? undefined : worlds.get(worldName)?.world.model;
		return (modelName === undefined ? undefined : preferredModels.get(modelName)) ?? runModel;
	};
	const modelsIn = (worldName: WorldName | undefined) =>
		modelGiven ? models : [modelIn(worldName)];
	return {
		modelOf: (beat) => modelIn(worldNameOf(post, beat)),
		worldOf: (beat) => sentOf(worldNameOf(post, beat)),
		triesOf: (beat) =>
			(tryWorlds.length === 0 ? [worldNameOf(post, beat)] : tryWorlds).flatMap((worldName) =>
				modelsIn(worldName).map((model) => ({ model, world: sentOf(worldName) })),
			),
		refuse: (steps) =>
			Effect.gen(function* () {
				const sending = [
					...new Set(
						steps
							.filter((step) => step.action === "generate")
							.flatMap((step) => step.world?.name ?? worldNameOf(post, step.beat) ?? []),
					),
				];
				for (const worldName of sending) {
					const problem = unusable.get(worldName);
					if (problem !== undefined) return yield* Effect.fail(problem);
				}
				// Pictures go only as the user approved them: a world a try names included.
				yield* checkWorldPictures(post, worlds, sending);
			}),
	} satisfies BeatSetup;
});

/**
 * Whether a plain run's fetched request becomes the beat's image: the one it resumes, and an older
 * one of its own kind that the run then replaces anyway, or that stands in for a request skipped
 * because it was flagged before. A request sent by `--try` stays beside the beat's image unless
 * the run asked for exactly that image.
 */
const fetchedIsCurrent = (step: Step): boolean =>
	step.action === "resume" ||
	((step.action === "generate" || flaggedBefore(step.beat, step.inputHash)) &&
		step.beat.pending?.tried !== true);

/**
 * Beats whose saved request is all they need: no step of theirs sends a new one. Fetching them
 * costs nothing, so a dry run offers it even when the new requests can't go ahead. A try plans
 * several steps per beat, so each beat comes once, in plan order.
 */
const fetchOnlyBeats = (plan: ReadonlyArray<Step>): ReadonlyArray<Beat> => {
	const generating = new Set(
		plan.filter((step) => step.action === "generate").map((step) => step.beat),
	);
	return [...new Set(plan.map((step) => step.beat))].filter(
		(beat) => beat.pending !== undefined && !generating.has(beat),
	);
};

/**
 * The comma-separated `--model` as a list; several only with `--try`. Never empty: without
 * `--model` it's one `undefined`, which `chooseModel` reads as the default.
 */
const modelsAsked = (model: string | undefined, tries: boolean) => {
	const names = (model ?? "")
		.split(",")
		.map((name) => name.trim())
		.filter((name) => name !== "");
	if (names.length > 1 && !tries) {
		return Effect.fail(
			fail(
				"usage",
				`--model names ${names.length} models, and a beat shows one image at a time.`,
				`Add --try to make one image per model beside each beat's current one, then the user picks one with attempt pick. Or name one model.`,
			),
		);
	}
	return Effect.succeed(names.length === 0 ? [undefined] : [...new Set(names)]);
};

/** `--world a,b` as known worlds; only with `--try`, since a beat shows one image at a time. */
const worldsAsked = (ctx: Context, input: Asked) =>
	Effect.gen(function* () {
		if (input.world === undefined) return [];
		const names = [
			...new Set(
				input.world
					.split(",")
					.map((name) => name.trim())
					.filter((name) => name !== ""),
			),
		];
		if (!input.try) {
			return yield* fail(
				"usage",
				"--world compares worlds, and a beat shows one image at a time.",
				"Add --try to make one image per world beside each beat's current one, then the user picks one with attempt pick. To move a beat to a world: beat set --world.",
			);
		}
		// A misspelt world is offered back as a dry run of the same list with the closest name:
		// a try costs money, so the user sees its estimate first.
		return yield* Effect.forEach(names, (name) =>
			knownWorld(ctx, name, (near) =>
				dryRunOf(input.post, {
					...input,
					world: names.map((other) => (other === name ? near : other)).join(","),
				}),
			),
		);
	});

interface Asked {
	readonly post: string;
	readonly world?: string | undefined;
	readonly beat?: string | undefined;
	readonly reroll: boolean;
	readonly model?: string | undefined;
	readonly try: boolean;
	readonly experiment?: string | undefined;
}

/** The same call as a dry run: it plans and estimates, and spends nothing. */
const dryRunOf = (slug: string, input: Asked) =>
	agentStep(
		"image_generate",
		{ ...argsOf(slug, input), dryRun: true },
		{ note: "it spends nothing" },
	);

/** The call's own arguments, as a next step repeats them. */
const argsOf = (slug: string, input: Asked) => ({
	post: slug,
	...(input.beat === undefined ? {} : { beat: input.beat }),
	...(input.reroll ? { reroll: true } : {}),
	...(input.model === undefined ? {} : { model: input.model }),
	...(input.try ? { try: true } : {}),
	...(input.world === undefined ? {} : { world: input.world }),
	...(input.experiment === undefined ? {} : { experiment: input.experiment }),
});

/**
 * The real run of what a dry run planned: the same call without `dryRun`. On the CLI it takes
 * `--yes` only when it pays: `--yes` would also confirm a paid run if the post changed meanwhile.
 */
const realRunOf = (slug: string, input: Asked, pays: boolean) =>
	agentStep(
		"image_generate",
		argsOf(slug, input),
		pays
			? { yes: true, note: "once the user has seen the estimate" }
			: { note: "it spends nothing" },
	);

/** The image models in use that take reference pictures, by name, for a refusal's fix. */
const referenceModelsOf = (ctx: Context, maker: ImageMaker["Service"]) =>
	Effect.map(modelsFor(ctx, maker, "image"), (models) =>
		Object.entries(models).flatMap(([name, model]) =>
			model.reference === undefined ? [] : [name],
		),
	);

/**
 * The models a run makes images with, and its planner. `planApproved` checks that the user approved
 * the post as it stands before it plans each chosen beat (and model). A beat that continues from
 * one made in the same run is planned once more, after that check again (`generateOne`).
 */
const plannerOf = Effect.fnUntraced(function* (
	ctx: Context,
	maker: ImageMaker["Service"],
	input: Asked,
) {
	const asked = yield* modelsAsked(input.model, input.try);
	const tryWorlds = yield* worldsAsked(ctx, input);
	const models = yield* Effect.forEach(asked, (name) => chooseModel(ctx, maker, "image", name));

	const planApproved = Effect.fnUntraced(function* (current: Post) {
		yield* checkReady(ctx, current, input.post);
		const setup = yield* setupOf(ctx, maker, current, models, input.model !== undefined, tryWorlds);
		const items = current.beats?.items ?? [];
		// Again on this read: under the lock the plan may have changed since the first check.
		const only =
			input.beat === undefined
				? undefined
				: yield* beatsOfPost(
						input.beat,
						input.post,
						items.map((b) => b.index),
					);
		// A beat with a clip shows the clip, so its image is made, or a saved request for it
		// fetched, only when it's named: anything else could pay for a picture nobody sees.
		const chosen = items.filter((b) =>
			only === undefined ? b.clip === undefined : only.includes(b.index),
		);
		if (input.try) {
			yield* checkTryable(ctx, chosen, current);
		} else if (input.reroll) {
			yield* checkRerollable(ctx, chosen, current);
		}
		yield* checkFetchable(ctx, chosen, maker, current);
		// Without --try, `modelsAsked` gave exactly one model.
		const steps = input.try
			? planTries(ctx, setup.triesOf, current, chosen, {
					reroll: input.reroll,
					history: yield* readHistory(ctx, input.post),
				})
			: planOf(ctx, setup, current, chosen, {
					reroll: input.reroll,
					named: only === undefined ? undefined : new Set(only),
				});
		yield* setup.refuse(steps);
		// A clip paid for is made from the image the beat shows now: replacing it would waste it.
		const animating = steps.find(
			(step) => step.action === "generate" && !step.tried && step.beat.clipRequest !== undefined,
		);
		if (animating !== undefined) {
			return yield* clipRequestHeld(input.post, animating.beat, "image generate");
		}
		const referenceModels = yield* referenceModelsOf(ctx, maker);
		const fitted = yield* fitPictures(ctx, current, steps, referenceModels);
		const settled = input.try
			? fitted
			: settleFollowers(fitted, new Set(chosen.map((beat) => beat.index)), (beat) =>
					planBeat(ctx, setup, current, beat, input.reroll),
				);
		// A follower planned on its own again is fitted like any other step.
		return settled === fitted ? fitted : yield* fitPictures(ctx, current, settled, referenceModels);
	});
	return { models, planApproved };
});

/** What the step's new request costs, its reference pictures included. */
const priceOf = (step: Step): number =>
	roundUsd(requestCost(step.model, step.references.length).usd);

/** Stands in for a prompt not written yet: an image costs the same whatever its prompt says. */
const STAND_IN_PROMPT = "a prompt not written yet";

/**
 * `post` with stand-ins for what isn't written yet: its script, its beats (one, for the price of an
 * image) and their prompts. The same post when nothing is missing.
 */
const withStandIns = (post: Post): Post => {
	const unwritten = new Set(beatsWithoutPrompt(post));
	const beats = post.beats;
	const hasBeats = beats !== undefined && beats.items.length > 0;
	if (post.script !== undefined && hasBeats && unwritten.size === 0) return post;
	return {
		...post,
		script: post.script ?? { file: "script.md", hash: "" },
		beats: hasBeats
			? {
					...beats,
					items: beats.items.map((beat) =>
						unwritten.has(beat.index) ? { ...beat, prompt: STAND_IN_PROMPT } : beat,
					),
				}
			: {
					inputHash: "",
					items: [{ index: 0, start: 0, end: 1, text: "", prompt: STAND_IN_PROMPT }],
				},
	};
};

/** Whether an image or clip is paid for and not fetched yet. */
const waitsToFetch = (post: Post): boolean =>
	(post.beats?.items ?? []).some(
		(beat) => beat.pending !== undefined || beat.clipRequest !== undefined,
	);

/**
 * `planBeforeApproval` for images. What's paid for and in the way is a conflict whose own fix is to
 * fetch it, and before the approval a fetch waits for that too: so the approval is the next step.
 */
const planImages = <A, R>(
	ctx: Context,
	post: Post,
	mode: RunMode,
	plan: (post: Post) => Effect.Effect<A, ShortsError, R>,
) =>
	planBeforeApproval(ctx, post, mode, plan, {
		withStandIns: withStandIns(post),
		onApprovedCopy: (error) => {
			if (error.code !== "conflict" || !waitsToFetch(post)) return error;
			const { fix, nextSteps } = approvalBeforeFetching(post.slug);
			return fail("needs-approval", error.message, fix, nextSteps);
		},
	});

/** What a dry run's real run waits for, from the refusal it would get now. */
const waitsForOf = (post: Post, refused: ShortsError): typeof WaitsFor.Type => {
	const unwritten = beatsWithoutPrompt(post);
	// With stand-ins, since a look only counts as not picked once the opening has a prompt.
	const lookCaveat = lookNotPicked(withStandIns(post))
		? " The look isn't picked yet, and it may change this price."
		: "";
	return unwritten.length === 0
		? { what: "approval", why: `${refused.message}${lookCaveat}` }
		: {
				what: "prompts",
				why: `no prompt for ${beatsNamed(unwritten)} yet. An image costs the same whatever its prompt says.${lookCaveat}`,
			};
};

/** A dry run on a post with no beats: how many images it needs isn't known, but one's price is. */
const noBeatsYet = Effect.fnUntraced(function* (ctx: Context, post: Post, one: Step | undefined) {
	const { next, nextSteps } = yield* nextBeforeApproval(ctx, post, undefined, false);
	const each =
		one === undefined ? "" : ` One image costs about ${usd(priceOf(one))} with ${one.model.name}.`;
	return yield* fail(
		"not-found",
		`${post.slug} has no beats yet, so how many images it needs isn't known.${each}`,
		next,
		nextSteps,
	);
});

/**
 * What `image generate` would make for the post and cost, whether or not the user approved it. A
 * post without beats gets one image's price.
 */
export const imagesPrice = Effect.fn("imagesPrice")(function* (ctx: Context, post: Post) {
	const maker = yield* ImageMaker;
	const { planApproved } = yield* plannerOf(ctx, maker, {
		post: post.slug,
		reroll: false,
		try: false,
	});
	const { plan } = yield* planImages(ctx, post, PRICE_ONLY, planApproved);
	const newImages = plan.filter((step) => step.action === "generate");
	return {
		count: newImages.length,
		models: [...new Set(newImages.map((step) => step.model.name))],
		usd: roundUsd(newImages.reduce((sum, step) => sum + priceOf(step), 0)),
		keys: plan.some(callsProvider) ? maker.keys : [],
		// Skipped as they are, but each needs a new prompt or seed, and so a new paid image.
		flagged: plan
			.filter((step) => step.action === "skip" && flaggedBefore(step.beat, step.inputHash))
			.map((step) => ({ beat: step.beat.index, usd: priceOf(step) })),
	};
});

export const imageGenerate = defineOperation({
	name: "image_generate",
	description:
		"Generate one image per beat from each beat's prompt, with the image provider in config.json. Skips beats whose image is up to date, and beats with a clip unless named in beat; resumes interrupted requests. With try, makes one image per model beside each beat's current one, for the user to compare and pick. Every image is kept in the post's history. Spends money, once the user approved the script: try dryRun first, which gives the price before that too.",
	params: {
		post: p.string("Post slug"),
		beat: p.optional(p.string("Only these beats, comma-separated (e.g. 0,3)")),
		reroll: p.boolean(
			"Give the chosen beats a new seed and generate them again (with try: try the next seed, and keep the beat's)",
		),
		model: p.optional(
			p.string(
				"Image model: one the image provider offers or config.json adds (default: image.model in config.json, else the provider's). With try, several, comma-separated",
			),
		),
		try: p.boolean(
			"Make each model's image beside each chosen beat's current one, which stays as it is",
		),
		world: p.optional(
			p.string(
				"With try: worlds to try, comma-separated (world list), one image each, with each world's model unless model is given",
			),
		),
		experiment: p.optional(
			p.string("Tag the images this run makes, to compare them later with attempt report"),
		),
	},
	output: Schema.Struct({
		/** The first of `models`. */
		model: Schema.String,
		models: Schema.Array(Schema.String),
		planned: Schema.Array(Planned),
		estimateUsd: Schema.Finite,
		dryRun: Schema.Boolean,
		/** On a dry run: whether the estimate fits the caps, and what's left under each. */
		budget: Schema.optionalKey(Budget),
		/** Beats whose image this run fetched and the provider's safety checker flagged. */
		flagged: Schema.Array(Schema.Int),
		...WaitsForField,
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: true,
	pricesBeforeApproval: true,
	// With reroll, calling it twice pays twice, and an MCP client may retry an idempotent tool.
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: true },
	run: Effect.fn("image_generate")(function* (input, ctx, mode: RunMode) {
		const maker = yield* ImageMaker;
		const { models, planApproved } = yield* plannerOf(ctx, maker, input);

		// Read first outside the lock: a post that isn't there has no folder to lock.
		let post = yield* readPost(ctx, input.post);
		yield* refuseArchived(post, "image generate");
		// A bad --beat fails here, before the checks of the post's readiness.
		if (input.beat !== undefined) {
			yield* beatsOfPost(
				input.beat,
				input.post,
				(post.beats?.items ?? []).map((b) => b.index),
			);
		}
		const { plan, flagged, refused } = mode.dryRun
			? {
					...(yield* planImages(ctx, post, mode, planApproved)),
					flagged: [],
				}
			: yield* withImagesLock(
					ctx,
					input.post,
					"image generate",
					Effect.gen(function* () {
						// Read again under the lock: a run that held it may have saved images or requests.
						const steps = yield* planApproved(yield* readPost(ctx, input.post));
						yield* checkCanRun(ctx, maker, input.post, steps, mode);
						const flaggedBeats = yield* runPlan(ctx, maker, input.post, steps, {
							fetchedIsCurrent: input.try ? () => false : fetchedIsCurrent,
							experiment: input.experiment,
						});
						return { plan: steps, flagged: flaggedBeats, refused: undefined };
					}),
				);
		if (refused !== undefined && (post.beats?.items ?? []).length === 0) {
			return yield* noBeatsYet(ctx, post, plan[0]);
		}
		const waitsFor = refused === undefined ? undefined : waitsForOf(post, refused);
		// Refused though the post still reads as approved: only a reference picture changed since.
		const onlyPicturesChanged = waitsFor?.what === "approval" && isScriptApproved(post);
		const planned = plan.map((step) => {
			const { beat, model, action, fetchesSaved, tried, inputHash, references, world } = step;
			const continuity = continuityNote(post, step);
			return {
				beat: beat.index,
				// A resumed request is fetched as it was sent: a beat only fetched for its pictures
				// may have been sent with another model than the run's.
				model: action === "resume" && beat.pending !== undefined ? beat.pending.model : model.name,
				action,
				// Only a new request costs: a saved one is paid for.
				estimateUsd: action === "generate" ? priceOf(step) : 0,
				...(references.length === 0 ? {} : { pictures: references.length }),
				...(fetchesSaved ? { fetchesSaved: true as const } : {}),
				...(tried ? { tried: true as const } : {}),
				...(action === "skip" && !tried && flaggedBefore(beat, inputHash)
					? { flagged: true as const }
					: {}),
				...(world === undefined ? {} : { world: world.name }),
				...(world === undefined || world.avoid.length === 0 ? {} : { avoid: avoidRouteOf(model) }),
				...(step.follows === undefined ? {} : { follows: step.follows }),
				...(step.neededBy === undefined ? {} : { neededBy: step.neededBy }),
				...(continuity === undefined ? {} : { continuity }),
			};
		});
		const total = roundUsd(planned.reduce((sum, item) => sum + item.estimateUsd, 0));

		if (!mode.dryRun) post = yield* readPost(ctx, input.post);
		const callsMaker = plan.some(callsProvider);
		const budget = mode.dryRun
			? yield* budgetFor(
					ctx,
					{ post: post.slug, usd: total },
					{ plannedUsd: mode.plannedUsd, keys: callsMaker ? maker.keys : [] },
				)
			: undefined;
		// Each beat may use its world's model: the run names every model it plans with.
		const modelNames = [
			...new Set(plan.length === 0 ? models.map((m) => m.name) : planned.map((p) => p.model)),
		];
		return {
			model: modelNames[0] ?? "",
			models: modelNames,
			planned,
			estimateUsd: total,
			dryRun: mode.dryRun,
			...(budget === undefined ? {} : { budget }),
			flagged,
			// After a dry run that would make or fetch images, the next step is the real run, or the
			// user's when it can't go ahead, not another dry run.
			...(budget !== undefined && waitsFor !== undefined
				? {
						waitsFor,
						...(yield* nextBeforeApproval(ctx, post, budget, onlyPicturesChanged)),
					}
				: budget !== undefined && callsMaker
					? nextAfterDryRun(
							budget,
							realRunOf(post.slug, input, total > 0),
							freeFetchSteps(post.slug, fetchOnlyBeats(plan), input.try ? undefined : input.model),
						)
					: yield* nextOf(ctx, post)),
		};
	}),
	render: (o) => {
		const counts = { generate: 0, resume: 0, skip: 0 };
		for (const item of o.planned) {
			// A flagged skip isn't up to date: its own line names it.
			if (item.flagged !== true) counts[item.action]++;
			// A saved request that no longer fits is fetched too, before the beat's new request.
			if (item.fetchesSaved === true) counts.resume++;
		}
		const tries = o.planned.some((item) => item.tried === true);
		const made = tries ? "try" : "generate";
		const models = o.models.join(", ");
		const head = o.dryRun
			? `Would ${made} ${counts.generate} image${counts.generate === 1 ? "" : "s"} with ${models} (~${usd(o.estimateUsd)}), resume ${counts.resume}, skip ${counts.skip} ${tries ? "tried already" : "up to date"}.`
			: `${tries ? "Tried" : "Generated"} ${counts.generate}, resumed ${counts.resume}, skipped ${counts.skip} (~${usd(o.estimateUsd)} with ${models}).`;
		const budget = o.budget === undefined ? "" : `\n${budgetLine(o.budget)}`;
		return `${head}${chainLines(o)}${flaggedLine(o)}${avoidLine(o)}${budget}${waitsForLine(o.waitsFor)}\nNext: ${o.next}`;
	},
});
