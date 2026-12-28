// `world offer` and `world pick`: a few looks for a story's opening, before anything else is drawn,
// and the user's choice of one.
//
// An offer draws the post's opening beat once in each of two or three worlds. It needs no
// approved script, so it sends only each world's own pictures, never a character's: a person's
// photo reaches a provider only once the user approves it for the post. It spends as the post's
// own, under every cap, dry run first. Each image is an attempt of the opening beat, marked as
// offered, beside its image: no run judges or picks it.
//
// Picking one is the user's decision, in their terminal or on the review page with a passkey.
// It sets the post's world and makes the offer the opening's image, which the next run keeps
// while its prompt and pictures still fit the approved beat.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { type AttemptLine, attemptsOf } from "@shorts-studio/domain/attempts";
import { LOOK_COPY_MAX } from "@shorts-studio/domain/images/numbers";
import type { WorldReference } from "@shorts-studio/domain/manifest/characters";
import type { WorldName } from "@shorts-studio/domain/manifest/world";
import type { Beat, Post } from "@shorts-studio/domain/post";
import { agentStep, fail, typed, userStep } from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import type { Context } from "../context.ts";
import { makeCurrent, readHistory } from "../history.ts";
import { sentWorldOf } from "../image-look.ts";
import { imageInputHash } from "../images/freshness.ts";
import { ImageMaker } from "../images/ports.ts";
import { Budget, budgetFor } from "../ledger.ts";
import { markPicked, verdictLine } from "../manifest/attempt-lines.ts";
import { seedOf } from "../manifest/beat-seed.ts";
import { AttemptHistory } from "../manifest/ports.ts";
import { confirmByUser, requireUser } from "../manifest/user-decisions.ts";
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
import { NextFields, nextAfterDryRun, nextFields, nextOf } from "./post.ts";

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

/**
 * One step per world: the opening's prompt and seed in that world, with its model unless `model`
 * is given. A look already drawn the same way, as an attempt or the opening's image, is skipped
 * while its file is still there.
 */
const planOffers = Effect.fnUntraced(function* (
	ctx: Context,
	maker: ImageMaker["Service"],
	post: Post,
	opening: Beat,
	worlds: ReadonlyArray<UsableWorld>,
	model: string | undefined,
) {
	const isThere = (file: string) => existsSync(join(postDir(ctx, post.slug), file));
	const made = attemptsOf(yield* readHistory(ctx, post.slug)).filter(
		(attempt) => attempt.beat === opening.index && attempt.job === "image" && isThere(attempt.file),
	);
	const seed = seedOf(post.slug, opening);
	const steps = yield* Effect.forEach(worlds, (world) =>
		Effect.gen(function* () {
			const chosen = yield* chooseModel(ctx, maker, "image", model ?? world.world.model);
			const sent = sentWorldOf(world);
			const references = offerReferences(world);
			const inputHash = imageInputHash(ctx, chosen, opening, seed, references, sent);
			const resumes = opening.pending?.offered === true && opening.pending.inputHash === inputHash;
			const drawn =
				(opening.image?.inputHash === inputHash && isThere(opening.image.file)) ||
				made.some((attempt) => attempt.inputHash === inputHash);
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
 * The picture each step drew, or found drawn, and whether it was flagged, keyed by its input's
 * hash. Read after the run.
 */
const drawnLooks = Effect.fnUntraced(function* (ctx: Context, post: Post) {
	const dir = postDir(ctx, post.slug);
	const { image } = yield* openingOf(post);
	const looks = new Map<string, Pick<typeof Offered.Type, "file" | "flagged">>();
	// An image made before posts kept a history has no attempt there.
	if (image !== undefined) looks.set(image.inputHash, { file: join(dir, image.file) });
	for (const attempt of attemptsOf(yield* readHistory(ctx, post.slug))) {
		if (attempt.beat === 0 && attempt.job === "image") {
			looks.set(attempt.inputHash, {
				file: join(dir, attempt.file),
				...(attempt.flagged === true ? { flagged: true } : {}),
			});
		}
	}
	return looks;
});

export const worldOffer = defineOperation({
	name: "world_offer",
	description:
		"Draw a post's opening beat once in each of 2 or 3 worlds (world list), for the user to pick a look before anything else is made: needs no approved script. Sends each world's own pictures, never a character's, so a person in the opening is drawn from the prompt alone until the user approves their pictures. Each image is kept as an offered attempt of beat 0; the user picks one on the review page or with world pick. Spends money: try dryRun first.",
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

		const plan = mode.dryRun
			? yield* planFor(post)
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
						return steps;
					}),
				);
		const after = yield* readPost(ctx, input.post);
		const looks = mode.dryRun ? undefined : yield* drawnLooks(ctx, after);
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
				? next
				: plan.some(callsProvider)
					? nextAfterDryRun(
							budget,
							realRun(
								total > 0
									? { yes: true, note: "once the user has seen the estimate" }
									: { note: "it spends nothing" },
							),
						)
					: nextFields([
							realRun({ note: "every look is drawn already: this shows them, and costs nothing" }),
							...next.nextSteps,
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
		const offer = yield* offerIn(ctx, input.post, input.name);
		yield* refuseStaleOffer(before, offer);
		// Asked once the offer is found, so a world that wasn't offered fails before the user is asked.
		yield* confirmByUser(ctx, command);
		const post = yield* withImagesLock(
			ctx,
			input.post,
			"world pick",
			updatePost(ctx, input.post, "world pick", (current) =>
				Effect.gen(function* () {
					yield* refuseArchived(current, "world pick");
					const lines = yield* readHistory(ctx, input.post, { locked: true });
					const attempt = yield* offerIn(ctx, input.post, input.name, lines);
					yield* refuseStaleOffer(current, attempt);
					if (current.beats?.items.find((beat) => beat.index === 0)?.pending !== undefined) {
						return yield* fail(
							"conflict",
							`${input.post}'s opening has a request paid for and not fetched yet, so no look was picked.`,
							`Run ${fetchSavedFix(ctx, current, current.beats?.items.slice(0, 1) ?? []).cli} first, then pick again.`,
						);
					}
					const at = ctx.now().toISOString();
					const picked = { ...current, world: attempt.world as WorldName };
					// The opening goes back to the post's world, now the picked one, with the offer's seed.
					const next = makeCurrent(picked, 0, attempt, at, (beat) => {
						const { world: _, ...rest } = beat;
						return attempt.seed === undefined ? rest : { ...rest, seed: attempt.seed };
					});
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
			attempt: offer.id,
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

/**
 * Refuses an offer drawn from another prompt than the opening has now: it would show a picture of
 * the old prompt, and the next run would pay to make it again.
 */
const refuseStaleOffer = (post: Post, offer: AttemptLine) => {
	const prompt = post.beats?.items.find((beat) => beat.index === 0)?.prompt;
	return offer.prompt === undefined || offer.prompt === prompt
		? Effect.void
		: Effect.fail(
				fail(
					"conflict",
					`The look of ${offer.world ?? "that world"} was drawn from the opening's earlier prompt, so it wasn't picked.`,
					`Offer the looks again for the opening as it reads now: world offer --post ${post.slug} --name <worlds> --dry-run`,
					[agentStep("world_offer", { post: post.slug, name: "<worlds>", dryRun: true })],
				),
			);
};

/** The latest look offered for `slug`'s opening in `world`; refused when there's none. */
const offerIn = (
	ctx: Context,
	slug: string,
	world: string,
	lines?: Parameters<typeof attemptsOf>[0],
) =>
	Effect.gen(function* () {
		const offers = attemptsOf(lines ?? (yield* readHistory(ctx, slug))).filter(
			(attempt) => attempt.offered === true && attempt.flagged !== true && attempt.beat === 0,
		);
		const offer = offers.filter((attempt) => attempt.world === world).at(-1);
		if (offer !== undefined) return offer;
		const worlds = [...new Set(offers.flatMap((attempt) => attempt.world ?? []))];
		return yield* fail(
			"usage",
			worlds.length === 0
				? `No look was offered for ${slug}'s opening yet, so there's nothing to pick.`
				: `${world} wasn't offered for ${slug}'s opening; ${worlds.join(", ")} ${worlds.length === 1 ? "was" : "were"}.`,
			worlds.length === 0
				? `Offer some first: world offer --post ${slug} --name <worlds> --dry-run`
				: `Pick one of them: ${typed(`world pick --post ${slug} --name ${worlds[0]}`)}`,
			worlds.length === 0
				? [agentStep("world_offer", { post: slug, name: "<worlds>", dryRun: true })]
				: [userStep(`world pick --post ${slug} --name ${worlds[0]}`, "the user's decision")],
		);
	});
