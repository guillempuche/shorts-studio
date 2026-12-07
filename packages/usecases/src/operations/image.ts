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
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { approvedReferences, type Beat, type Post } from "@shorts-studio/domain/post";
import { Effect, Schema } from "effect";
import type { Context } from "../context.ts";
import { imageInputHash, rerolledSeed, seedOf } from "../freshness.ts";
import { readHistory } from "../history.ts";
import { beatsOfPost } from "../inputs.ts";
import { Budget, budgetFor, budgetLine } from "../ledger.ts";
import { chooseModel, modelsFor, type NamedModel } from "../models.ts";
import { roundUsd, usd } from "../money.ts";
import { defineOperation, p, type RunMode } from "../operation.ts";
import { ImageMaker } from "../ports.ts";
import { postDir, readPost, refuseArchived } from "../post-store.ts";
import { agentStep } from "../steps.ts";
import { clipRequestHeld } from "./clip.ts";
import {
	beatsNamed,
	callsProvider,
	checkCanRun,
	checkFetchable,
	checkReady,
	fetchSavedFix,
	fitPictures,
	freeFetchSteps,
	requestCost,
	runPlan,
	type Step,
	withImagesLock,
} from "./image-requests.ts";
import { checkTryable, planTries } from "./image-try.ts";
import { keptOff, NextFields, nextAfterDryRun, nextOf } from "./post.ts";

const Planned = Schema.Struct({
	beat: Schema.Int,
	model: Schema.String,
	action: Schema.Literals(["generate", "resume", "skip"]),
	estimateUsd: Schema.Finite,
	/**
	 * The beat's saved request was sent for an earlier prompt, seed, model or style. It's paid
	 * for, so it's fetched first, at no cost; `action` says what the beat needs after that.
	 */
	fetchesSaved: Schema.optionalKey(Schema.Literal(true)),
	/** Made by `--try`, beside the beat's image. */
	tried: Schema.optionalKey(Schema.Literal(true)),
	/** How many reference pictures go with its request. */
	pictures: Schema.optionalKey(Schema.Int),
	/** Skipped: this very request came back flagged by the provider's safety checker. */
	flagged: Schema.optionalKey(Schema.Literal(true)),
});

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
			`Run ${fetch.cli}${fetch.cli.includes("--reroll") ? "" : " without --reroll"} first: it ${fetch.what}. Then reroll ${one ? "it" : "them"}.`,
		),
	);
};

/**
 * Plans each chosen beat: resume its saved request, generate it, or skip it. A saved request that
 * no longer fits is still fetched first (`fetchesSaved`). A reroll plans the next seed, and saves
 * it only with the new request.
 */
const planOf = (
	ctx: Context,
	model: NamedModel,
	post: Post,
	chosen: ReadonlyArray<Beat>,
	reroll: boolean,
): ReadonlyArray<Step> =>
	chosen.map((beat) => {
		const seed = reroll ? rerolledSeed(post.slug, beat) : seedOf(post.slug, beat);
		const references = approvedReferences(post, beat);
		const inputHash = imageInputHash(ctx, model.name, beat, seed, references);
		// An image the user brought (Midjourney, a photo) or chose (`attempt pick`) stays unless
		// the beat is rerolled or its prompt or pictures change. A beat without a prompt (allowed
		// only with an imported image) is never sent, rerolled or not.
		const keepsImported = beat.image?.source === "imported" && !reroll;
		const keepsPicked =
			beat.image?.picked === true &&
			beat.image.prompt === beat.prompt &&
			sameReferences(beat.image.references, references) &&
			!reroll;
		const resumes = beat.pending?.inputHash === inputHash;
		// A generated image whose file is gone is made again, with the same seed.
		const fileThere =
			beat.image === undefined || existsSync(join(postDir(ctx, post.slug), beat.image.file));
		const upToDate =
			keepsImported || (fileThere && (keepsPicked || beat.image?.inputHash === inputHash));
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
		};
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

interface Asked {
	readonly beat?: string | undefined;
	readonly reroll: boolean;
	readonly model?: string | undefined;
	readonly try: boolean;
	readonly experiment?: string | undefined;
}

/**
 * The real run of what a dry run planned: the same call without `dryRun`. On the CLI it takes
 * `--yes` only when it pays: `--yes` would also confirm a paid run if the post changed meanwhile.
 */
const realRunOf = (slug: string, input: Asked, pays: boolean) =>
	agentStep(
		"image_generate",
		{
			post: slug,
			...(input.beat === undefined ? {} : { beat: input.beat }),
			...(input.reroll ? { reroll: true } : {}),
			...(input.model === undefined ? {} : { model: input.model }),
			...(input.try ? { try: true } : {}),
			...(input.experiment === undefined ? {} : { experiment: input.experiment }),
		},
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

export const imageGenerate = defineOperation({
	name: "image_generate",
	description:
		"Generate one image per beat from each beat's prompt, with the image provider in config.json (needs the approved script). Skips beats whose image is up to date, and beats with a clip unless named in beat; resumes interrupted requests. With try, makes one image per model beside each beat's current one, for the user to compare and pick. Every image is kept in the post's history. Spends money: try dryRun first.",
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
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: true,
	// With reroll, calling it twice pays twice, and an MCP client may retry an idempotent tool.
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: true },
	run: Effect.fn("image_generate")(function* (input, ctx, mode: RunMode) {
		const maker = yield* ImageMaker;
		const asked = yield* modelsAsked(input.model, input.try);
		const models = yield* Effect.forEach(asked, (name) => chooseModel(ctx, maker, "image", name));

		/** Checks the post can have images made now, then plans each chosen beat (and model). */
		const planFor = Effect.fnUntraced(function* (current: Post) {
			yield* checkReady(ctx, current, input.post);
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
				? planTries(ctx, models, current, chosen, {
						reroll: input.reroll,
						history: yield* readHistory(ctx, input.post),
					})
				: planOf(ctx, models[0] as NamedModel, current, chosen, input.reroll);
			// A clip paid for is made from the image the beat shows now: replacing it would waste it.
			const animating = steps.find(
				(step) => step.action === "generate" && !step.tried && step.beat.clipRequest !== undefined,
			);
			if (animating !== undefined) {
				return yield* clipRequestHeld(input.post, animating.beat, "image generate");
			}
			const fitted = yield* fitPictures(ctx, current, steps, yield* referenceModelsOf(ctx, maker));
			// A dry run reports these in its budget instead.
			if (!mode.dryRun) yield* checkCanRun(ctx, maker, input.post, fitted, mode);
			return fitted;
		});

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
		const { plan, flagged } = mode.dryRun
			? { plan: yield* planFor(post), flagged: [] }
			: yield* withImagesLock(
					ctx,
					input.post,
					"image generate",
					Effect.gen(function* () {
						// Read again under the lock: a run that held it may have saved images or requests.
						const steps = yield* planFor(yield* readPost(ctx, input.post));
						const flaggedBeats = yield* runPlan(ctx, maker, input.post, steps, {
							fetchedIsCurrent: input.try ? () => false : fetchedIsCurrent,
							experiment: input.experiment,
						});
						return { plan: steps, flagged: flaggedBeats };
					}),
				);
		const planned = plan.map(
			({ beat, model, action, fetchesSaved, tried, inputHash, references }) => ({
				beat: beat.index,
				// A resumed request is fetched as it was sent: a beat only fetched for its pictures
				// may have been sent with another model than the run's.
				model: action === "resume" && beat.pending !== undefined ? beat.pending.model : model.name,
				action,
				// Only a new request costs: a saved one is paid for.
				estimateUsd:
					action === "generate" ? roundUsd(requestCost(model, references.length).usd) : 0,
				...(references.length === 0 ? {} : { pictures: references.length }),
				...(fetchesSaved ? { fetchesSaved: true as const } : {}),
				...(tried ? { tried: true as const } : {}),
				...(action === "skip" && !tried && flaggedBefore(beat, inputHash)
					? { flagged: true as const }
					: {}),
			}),
		);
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
		const modelNames = models.map((model) => model.name);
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
			...(budget !== undefined && callsMaker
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
		return `${head}${flaggedLine(o)}${budget}\nNext: ${o.next}`;
	},
});
