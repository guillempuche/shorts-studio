// `world offer` and `world pick`: a few looks for a story's opening, before anything else is drawn,
// and the user's choice of one.
//
// An offer draws the post's opening beat once in each of two or three worlds. It needs no
// approved script, so it sends only each world's own pictures, never a character's: a person's
// photo reaches a provider only once the user approves it for the post. It spends as the post's
// own, under every cap, dry run first. Each image is an attempt of the opening beat, marked as
// offered, beside its image: no run judges or picks it. The history records which looks each run
// showed, some drawn long before, so that a pick takes what the user saw.
//
// Picking one is the user's decision, in their terminal or on the review page.
// It sets the post's world and makes the offer the opening's image, which the next run keeps
// while its prompt and pictures still fit the approved beat.

import { existsSync } from "node:fs";
import { join } from "node:path";
import {
	attemptsOf,
	type HistoryLine,
	inWorldOf,
	lastOffers,
	offersOf,
	openingPrompt,
} from "@shorts-studio/domain/attempts";
import { LOOK_COPY_MAX } from "@shorts-studio/domain/images/numbers";
import type { WorldReference } from "@shorts-studio/domain/manifest/characters";
import type { WorldName } from "@shorts-studio/domain/manifest/world";
import type { Beat, Post } from "@shorts-studio/domain/post";
import { agentStep, fail, type NextStep, typed, userStep } from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import type { Context } from "../context.ts";
import { makeCurrent, readHistory } from "../history.ts";
import { sentWorldOf } from "../image-look.ts";
import { imageInputHash, type LookShown, pickEffects } from "../images/freshness.ts";
import { ImageMaker } from "../images/ports.ts";
import { Budget, budgetFor } from "../ledger.ts";
import { markPicked, verdictLine } from "../manifest/attempt-lines.ts";
import { seedOf } from "../manifest/beat-seed.ts";
import { AttemptHistory } from "../manifest/ports.ts";
import { confirmByUser, isScriptApproval, requireUser } from "../manifest/user-decisions.ts";
import { chooseModel, modelsFor } from "../models.ts";
import { roundUsd, usd } from "../money.ts";
import { defineOperation, p, type RunMode } from "../operation.ts";
import { postDir, readPost, refuseArchived, updatePost, withImagesLock } from "../post-store.ts";
import { viaOf } from "../review-page/decider.ts";
import { knownWorld, type UsableWorld, usableWorld } from "../worlds.ts";
import {
	callsProvider,
	checkCanRun,
	fetchSavedFix,
	fitPictures,
	requestCost,
	runPlan,
	type Step,
} from "./image-requests.ts";
import {
	NextFields,
	nextAfterDryRun,
	nextFields,
	nextOf,
	pickCosts,
	pickLookStep,
} from "./post.ts";

/** How many looks an offer draws: enough to choose from, few enough to stay cheap. */
const OFFER_SIZE = { min: 2, max: 3 } as const;

/** `--name a,b,c` as known worlds, two or three, each once. */
const worldsNamed = (ctx: Context, input: { readonly post: string; readonly name: string }) =>
	Effect.gen(function* () {
		const names = [
			...new Set(
				input.name
					.split(",")
					.map((name) => name.trim())
					.filter((name) => name !== ""),
			),
		];
		if (names.length < OFFER_SIZE.min || names.length > OFFER_SIZE.max) {
			return yield* fail(
				"usage",
				`An offer draws the opening in ${OFFER_SIZE.min} or ${OFFER_SIZE.max} worlds, and ${names.length} ${names.length === 1 ? "was" : "were"} named, so nothing was drawn.`,
				"Name two or three worlds that suit the story, comma-separated (world list shows them).",
				[agentStep("world_list", {})],
			);
		}
		return yield* Effect.forEach(names, (name) =>
			knownWorld(ctx, name, (near) =>
				agentStep(
					"world_offer",
					{
						post: input.post,
						name: names.map((other) => (other === name ? near : other)).join(","),
						dryRun: true,
					},
					{ note: "it spends nothing" },
				),
			),
		);
	});

/** A world's own pictures as an offer sends them: as they are now, sorted as approval records them. */
const offerReferences = (world: UsableWorld): ReadonlyArray<WorldReference> =>
	world.pictures
		.map(({ hash }) => hash)
		.sort()
		.map((hash) => ({ world: world.name, hash }));

/** The opening beat, with a prompt to draw. */
const openingOf = (post: Post) => {
	const opening = post.beats?.items.find((beat) => beat.index === 0);
	return opening?.prompt === undefined
		? Effect.fail(
				fail(
					"usage",
					`${post.slug}'s opening beat has no prompt yet, so there's nothing to draw.`,
					`Give beat 0 a prompt first: beat set --post ${post.slug} --beat 0 --prompt <text>`,
					[agentStep("beat_set", { post: post.slug, beat: 0, prompt: "<prompt>" })],
				),
			)
		: Effect.succeed(opening);
};

/**
 * Refuses an opening whose own request, not an offer's, is paid for and not fetched: it's meant to
 * become the beat's image, which only a plain run does. A saved offer is fetched by the run.
 */
const refuseOwnRequest = (ctx: Context, post: Post, opening: Beat) =>
	opening.pending === undefined || opening.pending.offered === true
		? Effect.void
		: Effect.fail(
				fail(
					"conflict",
					`${post.slug}'s opening has its image's request already paid for and not fetched yet, so no look was offered.`,
					`Run ${fetchSavedFix(ctx, post, [opening]).cli} first: it fetches it at no cost. Then offer again.`,
				),
			);

/** The opening's image attempts whose file is still there, so what an offer skips is what it shows. */
const drawnForOpening = (ctx: Context, slug: string) =>
	Effect.map(readHistory(ctx, slug), (lines) =>
		attemptsOf(lines).filter(
			(attempt) =>
				attempt.beat === 0 &&
				attempt.job === "image" &&
				existsSync(join(postDir(ctx, slug), attempt.file)),
		),
	);

/**
 * One step per world: the opening's prompt and seed in that world, with its model unless `model`
 * is given. A look already drawn the same way, by any command, is skipped while its file is still
 * there.
 */
const planOffers = Effect.fnUntraced(function* (
	ctx: Context,
	maker: ImageMaker["Service"],
	post: Post,
	opening: Beat,
	worlds: ReadonlyArray<UsableWorld>,
	model: string | undefined,
) {
	const made = yield* drawnForOpening(ctx, post.slug);
	const seed = seedOf(post.slug, opening);
	const steps = yield* Effect.forEach(worlds, (world) =>
		Effect.gen(function* () {
			const chosen = yield* chooseModel(ctx, maker, "image", model ?? world.world.model);
			const sent = sentWorldOf(world);
			const references = offerReferences(world);
			const inputHash = imageInputHash(ctx, chosen, opening, seed, references, sent);
			const resumes = opening.pending?.offered === true && opening.pending.inputHash === inputHash;
			const drawn = made.some((attempt) => attempt.inputHash === inputHash);
			return {
				beat: opening,
				model: chosen,
				seed,
				inputHash,
				references,
				action: resumes ? "resume" : drawn ? "skip" : "generate",
				fetchesSaved: false,
				tried: true,
				offered: true,
				world: sent,
			} satisfies Step;
		}),
	);
	// A look already paid for in a world not named now is fetched first, by the first step, at no
	// cost, as a try's is: the dry run and the next step then say so.
	const waiting =
		opening.pending?.offered === true && !steps.some((step) => step.action === "resume");
	return steps.map((step, i) => (waiting && i === 0 ? { ...step, fetchesSaved: true } : step));
});

/** The step when every look was flagged: the same offer again would show the same pictures. */
const offerOthersStep = (slug: string): NextStep =>
	agentStep(
		"world_offer",
		{ post: slug, name: "<worlds>", dryRun: true },
		{ note: "other worlds, or the same ones with another model" },
	);

const asksToApprove = (post: Post, next: ReadonlyArray<NextStep>): boolean =>
	next.some((step) => isScriptApproval(step, post.slug));

/** `next`, or `post show` when it asks for the script's approval, which goes with its price there. */
const nextWithPrice = (post: Post, next: ReadonlyArray<NextStep>): ReadonlyArray<NextStep> =>
	asksToApprove(post, next)
		? [
				agentStep(
					"post_show",
					{ post: post.slug },
					{ note: "the price to tell the user before they approve the script" },
				),
			]
		: next;

/**
 * The steps after the looks of `shown` were shown: the user's pick comes before `next`, the post's
 * own steps, which name it only for a storyteller whose opening has no image yet. The post is read
 * again instead when `next` may no longer hold: the pick may undo the script's approval, or change
 * the price that goes with asking for it.
 */
const stepsAfterOffer = (
	ctx: Context,
	post: Post,
	shown: ReadonlyArray<string>,
	lines: ReadonlyArray<HistoryLine>,
	next: ReadonlyArray<NextStep>,
): ReadonlyArray<NextStep> => {
	const looks = offersOf(lines, openingPrompt(post));
	const pickable = looks.flatMap((look) => look.world ?? []);
	if (pickable.length === 0) return [offerOthersStep(post.slug), ...nextWithPrice(post, next)];
	const effects = pickEffects(ctx, post, looks);
	const first = pickLookStep(
		post,
		effects,
		shown.filter((world) => pickable.includes(world)),
		pickable.filter((world) => !shown.includes(world)),
	);
	return effects.unapproves.length > 0 || asksToApprove(post, next)
		? [first, agentStep("post_show", { post: post.slug }, { note: "once they've picked" })]
		: [first, ...next.filter((step) => step.cli !== first.cli)];
};

/** What the user should hear before they accept the price of these looks, after the step's note. */
const beforePaying = (ctx: Context, post: Post, looks: ReadonlyArray<LookShown>): string => {
	const facts = [
		...(post.lookPicked === undefined
			? []
			: [
					"A look was picked already, so the review page won't list these: they pick with world pick, in their own terminal.",
				]),
		...pickCosts(post, pickEffects(ctx, post, looks)),
	];
	return facts.length === 0 ? "" : `. Tell them first: ${facts.join(" ")}`;
};

const Offered = Schema.Struct({
	world: Schema.String,
	model: Schema.String,
	action: Schema.Literals(["generate", "resume", "skip"]),
	estimateUsd: Schema.Finite,
	/** How many of the world's pictures go with it. */
	pictures: Schema.optionalKey(Schema.Int),
	/** The look's picture, once drawn; a dry run names none. */
	file: Schema.optionalKey(Schema.String),
	/** The provider's safety checker flagged it, so world pick doesn't take it. */
	flagged: Schema.optionalKey(Schema.Literal(true)),
});

/** A look's name, as its picture's label. */
const nameOf = ({ world, flagged }: typeof Offered.Type): string =>
	flagged ? `${world} (flagged by the provider's safety checker, so it can't be picked)` : world;

/**
 * The look each step drew, or found drawn, keyed by its input's hash, once recorded as shown.
 * Called after the run with the images lock still held, so what's recorded is what's returned.
 */
const showLooks = Effect.fnUntraced(function* (
	ctx: Context,
	slug: string,
	steps: ReadonlyArray<Step>,
) {
	const dir = postDir(ctx, slug);
	const made = yield* drawnForOpening(ctx, slug);
	const shown = steps.flatMap(
		(step) => made.findLast((attempt) => attempt.inputHash === step.inputHash) ?? [],
	);

	const at = ctx.now().toISOString();
	// The update holds the post's lock, which history lines are written under.
	yield* updatePost(ctx, slug, "world offer", (post) =>
		AttemptHistory.use((history) =>
			history.append(
				dir,
				shown.map((look) => ({ type: "offer", at, attempt: look.id })),
			),
		).pipe(Effect.as(post)),
	);

	return new Map(
		shown.map((look): [string, Pick<typeof Offered.Type, "file" | "flagged">] => [
			look.inputHash,
			{ file: join(dir, look.file), ...(look.flagged === true ? { flagged: true } : {}) },
		]),
	);
});

export const worldOffer = defineOperation({
	name: "world_offer",
	description:
		"Draw a post's opening beat once in each of 2 or 3 worlds (world list), for the user to pick a look before anything else is made: needs no approved script. Sends each world's own pictures, never a character's, so a person in the opening is drawn from the prompt alone until the user approves their pictures. Each image is kept as an offered attempt of beat 0; the user picks one on the review page or with world pick. Each world has one look to pick, the last one shown: to go back to an earlier one, offer the same worlds again with the model they had, which costs nothing once they're drawn. Spends money: try dryRun first.",
	params: {
		post: p.string("Post slug"),
		name: p.string("2 or 3 worlds, comma-separated (e.g. daylight,dream,ink)"),
		model: p.optional(
			p.string(
				"Image model for every look (models list); unset: each world's own, else the configured one",
			),
		),
	},
	output: Schema.Struct({
		offered: Schema.Array(Offered),
		estimateUsd: Schema.Finite,
		dryRun: Schema.Boolean,
		budget: Schema.optionalKey(Budget),
		/** The opening names characters: they are drawn from the prompt's words alone for now. */
		charactersNote: Schema.optionalKey(Schema.String),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: true,
	perPost: ["name"],
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: true },
	run: Effect.fn("world_offer")(function* (input, ctx, mode: RunMode) {
		const maker = yield* ImageMaker;
		// An archived post is refused before its worlds are looked at: nothing about it changes.
		const post = yield* readPost(ctx, input.post);
		yield* refuseArchived(post, "world offer");
		const names = yield* worldsNamed(ctx, input);
		const worlds = yield* Effect.forEach(names, (name) => usableWorld(ctx, name));
		const referenceModels = Object.entries(yield* modelsFor(ctx, maker, "image")).flatMap(
			([name, model]) => (model.reference === undefined ? [] : [name]),
		);

		const planFor = Effect.fnUntraced(function* (current: Post) {
			yield* refuseArchived(current, "world offer");
			const opening = yield* openingOf(current);
			yield* refuseOwnRequest(ctx, current, opening);
			const steps = yield* planOffers(ctx, maker, current, opening, worlds, input.model);
			const fitted = yield* fitPictures(ctx, current, steps, referenceModels);
			if (!mode.dryRun) yield* checkCanRun(ctx, maker, input.post, fitted, mode);
			return fitted;
		});

		const { plan, looks } = mode.dryRun
			? { plan: yield* planFor(post), looks: undefined }
			: yield* withImagesLock(
					ctx,
					input.post,
					"world offer",
					Effect.gen(function* () {
						const steps = yield* planFor(yield* readPost(ctx, input.post));
						yield* runPlan(ctx, maker, input.post, steps, {
							fetchedIsCurrent: () => false,
							experiment: undefined,
						});
						return { plan: steps, looks: yield* showLooks(ctx, input.post, steps) };
					}),
				);
		const after = yield* readPost(ctx, input.post);
		const offered = plan.map((step) => {
			return {
				world: step.world?.name ?? "",
				model: step.model.name,
				action: step.action,
				estimateUsd:
					step.action === "generate"
						? roundUsd(requestCost(step.model, step.references.length).usd)
						: 0,
				...(step.references.length === 0 ? {} : { pictures: step.references.length }),
				...looks?.get(step.inputHash),
			};
		});
		const total = roundUsd(offered.reduce((sum, item) => sum + item.estimateUsd, 0));
		const cast = (yield* openingOf(post)).characters ?? [];
		const charactersNote =
			cast.length === 0
				? undefined
				: `The opening shows ${cast.join(", ")}: drawn from the prompt alone, since their pictures go only once the user approves the script.`;
		const budget = mode.dryRun
			? yield* budgetFor(
					ctx,
					{ post: post.slug, usd: total },
					{ plannedUsd: mode.plannedUsd, keys: maker.keys },
				)
			: undefined;
		const made = yield* drawnForOpening(ctx, input.post);
		const looksPlanned = plan.map((step) => ({
			world: step.world?.name,
			hash: made.findLast((attempt) => attempt.inputHash === step.inputHash)?.hash,
		}));
		const next = yield* nextOf(ctx, after);
		const realRun = (options: Parameters<typeof agentStep>[2]) =>
			agentStep(
				"world_offer",
				{
					post: post.slug,
					name: input.name,
					...(input.model === undefined ? {} : { model: input.model }),
				},
				options,
			);
		return {
			offered,
			estimateUsd: total,
			dryRun: mode.dryRun,
			...(budget === undefined ? {} : { budget }),
			...(charactersNote === undefined ? {} : { charactersNote }),
			...(budget === undefined
				? nextFields(
						stepsAfterOffer(ctx, after, names, yield* readHistory(ctx, input.post), next.nextSteps),
					)
				: plan.some(callsProvider)
					? nextAfterDryRun(
							budget,
							realRun(
								total > 0
									? {
											yes: true,
											note: `once the user has seen the estimate${beforePaying(ctx, after, looksPlanned)}`,
										}
									: { note: "it spends nothing" },
							),
						)
					: nextFields([
							realRun({ note: "every look is drawn already: this shows them, and costs nothing" }),
							...nextWithPrice(after, next.nextSteps),
						])),
		};
	}),
	render: (o) =>
		[
			o.dryRun
				? `Would draw the opening in ${o.offered.filter((item) => item.action === "generate").length} world${o.offered.length === 1 ? "" : "s"} (~${usd(o.estimateUsd)}): ${o.offered.map((item) => `${item.world} with ${item.model}${item.action === "skip" ? " (drawn already)" : ""}`).join(", ")}.`
				: `Offered the opening in ${o.offered.map((item) => item.world).join(", ")} (~${usd(o.estimateUsd)}).`,
			...o.offered.flatMap((item) =>
				item.file === undefined ? [] : [`  ${nameOf(item)}: ${item.file}`],
			),
			...(o.charactersNote === undefined ? [] : [o.charactersNote]),
			`Next: ${o.next}`,
		].join("\n"),
	pictures: (o) =>
		o.offered.flatMap((look) =>
			look.file === undefined ? [] : [{ file: look.file, label: nameOf(look) }],
		),
	picturesLongSide: LOOK_COPY_MAX,
});

export const worldPick = defineOperation({
	name: "world_pick",
	description:
		"Record the user's pick of a look offered for a post's opening (world offer): sets the post's world and makes that offer the opening's image. CLI only: the choice is the user's.",
	params: {
		post: p.string("Post slug"),
		name: p.string("The world whose look the user picked, among those offered"),
	},
	output: Schema.Struct({
		world: Schema.String,
		attempt: Schema.String,
		file: Schema.String,
		/** Beats with a world of their own, which keep it. */
		ownWorlds: Schema.Array(Schema.Int),
		...NextFields,
	}),
	surface: "cli-only",
	spends: false,
	perPost: ["name"],
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("world_pick")(function* (input, ctx) {
		const command = `world pick --post ${input.post} --name ${input.name}`;
		yield* requireUser(ctx, command, undefined, { ask: false });
		const before = yield* readPost(ctx, input.post);
		yield* refuseArchived(before, "world pick");
		const look = yield* lookToPick(ctx, before, yield* readHistory(ctx, input.post), input.name);
		// Asked once the look is found, so a world that wasn't offered fails before the user is asked.
		yield* confirmByUser(ctx, command, undefined, [
			`${input.name}'s look, drawn by ${look.model}: ${join(postDir(ctx, input.post), look.file)}`,
		]);
		const post = yield* withImagesLock(
			ctx,
			input.post,
			"world pick",
			updatePost(ctx, input.post, "world pick", (current) =>
				Effect.gen(function* () {
					yield* refuseArchived(current, "world pick");
					const lines = yield* readHistory(ctx, input.post, { locked: true });
					const attempt = yield* lookToPick(ctx, current, lines, input.name);
					if (attempt.id !== look.id) {
						return yield* fail(
							"conflict",
							`Another look of ${input.name} was offered while you were asked, so none was picked.`,
							`Look at the new one, then pick again: ${typed(command)}`,
							[userStep(command, "the user's decision, once they've seen the new look")],
						);
					}
					yield* refusePaidOpening(ctx, current);
					const at = ctx.now().toISOString();
					// The opening's next image starts from the offer's seed.
					const next = makeCurrent(inWorldOf(current, input.name), 0, attempt, at, (beat) =>
						attempt.seed === undefined ? beat : { ...beat, seed: attempt.seed },
					);
					yield* AttemptHistory.use((history) =>
						history.append(postDir(ctx, input.post), [
							...next.lines,
							verdictLine(ctx, attempt, "kept"),
						]),
					);
					return {
						...markPicked(next.post, attempt.id),
						lookPicked: {
							world: attempt.world as WorldName,
							attempt: attempt.id,
							at,
							...viaOf(ctx),
						},
					};
				}),
			),
		);
		const opening = post.beats?.items.find((beat) => beat.index === 0);
		return {
			world: input.name,
			attempt: look.id,
			file: join(postDir(ctx, input.post), opening?.image?.file ?? ""),
			ownWorlds: (post.beats?.items ?? [])
				.filter((beat) => beat.world !== undefined)
				.map((beat) => beat.index),
			...(yield* nextOf(ctx, post)),
		};
	}),
	render: (o) =>
		[
			`The post is in ${o.world}, and its opening shows attempt ${o.attempt}: ${o.file}`,
			...(o.ownWorlds.length === 0
				? []
				: [
						`Beat ${o.ownWorlds.join(", ")} keep${o.ownWorlds.length === 1 ? "s" : ""} a world of its own.`,
					]),
			`Next: ${o.next}`,
		].join("\n"),
});

/** Fails while `post`'s opening has an image paid for and not fetched: a pick would lose it. */
const refusePaidOpening = (ctx: Context, post: Post) =>
	post.beats?.items.find((beat) => beat.index === 0)?.pending === undefined
		? Effect.void
		: Effect.fail(
				fail(
					"conflict",
					`${post.slug}'s opening has a request paid for and not fetched yet, so no look was picked.`,
					`Run ${fetchSavedFix(ctx, post, post.beats?.items.slice(0, 1) ?? []).cli} first, then pick again.`,
				),
			);

/** Fails when `world pick` would refuse the look of `world` on `post` as it is now. */
export const checkLookPick = (
	ctx: Context,
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
	world: string,
) => Effect.andThen(lookToPick(ctx, post, lines, world), refusePaidOpening(ctx, post));

/**
 * The look `world offer` last showed in `world` for `post`'s opening. Refused when there's none,
 * when it was flagged, when its picture is gone, or when it was drawn from another prompt than the
 * opening has now. The last two would have the next run pay to make the opening again.
 */
const lookToPick = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	lines: ReadonlyArray<HistoryLine>,
	world: string,
) {
	const { slug } = post;
	const pickable = offersOf(lines, openingPrompt(post));
	const look = pickable.find((offer) => offer.world === world);
	if (look !== undefined && existsSync(join(postDir(ctx, slug), look.file))) return look;

	const offerAgain = `world offer --post ${slug} --name <worlds> --dry-run`;
	const offerStep = agentStep("world_offer", { post: slug, name: "<worlds>", dryRun: true });
	if (look !== undefined) {
		return yield* fail(
			"not-found",
			`The picture of ${world}'s look, ${look.file}, is gone, so it wasn't picked.`,
			`Offer it again to draw it again, once the user has seen the price: ${offerAgain}`,
			[offerStep],
		);
	}

	const last = lastOffers(lines).get(world);
	if (last !== undefined && last.flagged !== true) {
		return yield* fail(
			"conflict",
			`The look of ${world} was drawn from another prompt than the opening has now, so it wasn't picked.`,
			`Offer the looks again for the opening as it reads now: ${offerAgain}`,
			[offerStep],
		);
	}

	const others = pickable.flatMap((offer) => offer.world ?? []);
	const [first] = others;
	const pickInstead = (why: string, other: string) => {
		const command = `world pick --post ${slug} --name ${other}`;
		return fail(
			"usage",
			why,
			`Pick one that was offered (${others.join(", ")}): ${typed(command)}`,
			[userStep(command, "the user's decision")],
		);
	};
	if (last !== undefined) {
		const why = `The look of ${world} was flagged by the provider's safety checker, so it can't be picked.`;
		if (first !== undefined) return yield* pickInstead(why, first);
		return yield* fail("usage", why, `Offer other worlds, or another model: ${offerAgain}`, [
			offerOthersStep(slug),
		]);
	}

	if (first === undefined) {
		return yield* fail(
			"usage",
			`No look was offered for ${slug}'s opening as it reads now, so there's nothing to pick.`,
			`Offer some first: ${offerAgain}`,
			[offerStep],
		);
	}
	return yield* pickInstead(
		`${world} wasn't offered for ${slug}'s opening; ${others.join(", ")} ${others.length === 1 ? "was" : "were"}.`,
		first,
	);
});
