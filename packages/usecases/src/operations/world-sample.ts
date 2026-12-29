// `world sample`: each world's test scenes drawn in it, to compare worlds before a post uses one.
// It spends like `image generate`: a dry run first, each image reserved under the ledger's caps
// (as `worlds/<name>`), and each request saved the moment it's sent, in the world's
// `samples/pending.json`, so a run cut short or retried fetches it instead of paying again.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { MAX_REFERENCE_BYTES } from "@shorts-studio/domain/characters";
import { LOOK_COPY_MAX } from "@shorts-studio/domain/images/numbers";
import { IMAGE_SIZE } from "@shorts-studio/domain/manifest/image-size";
import type { WorldName } from "@shorts-studio/domain/manifest/world";
import type { NextStep } from "@shorts-studio/kernel";
import {
	agentStep,
	alsoSaying,
	appendText,
	cliOf,
	definedArgs,
	ensureDir,
	fail,
	fileStep,
	hashOf,
	lockBusy,
	readJsonFile,
	requireKey,
	type ShortsError,
	withLock,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import { Effect, Option, Schema } from "effect";
import type { Context } from "../context.ts";
import { imageTextOf, legacyImageText, sentWorldOf } from "../image-look.ts";
import { ImageMaker } from "../images/ports.ts";
import {
	Budget,
	budgetFor,
	budgetLine,
	release,
	releaseIfNothingBilled,
	reserve,
	settingsRefusal,
	settle,
} from "../ledger.ts";
import { chooseModel, type NamedModel } from "../models.ts";
import { roundUsd, usd } from "../money.ts";
import { defineOperation, p, type RunMode } from "../operation.ts";
import { sendUninterrupted, withSubmitDeadline } from "../paid-request.ts";
import { withRequestSlot } from "../slots.ts";
import { worldPicturesFolder, worldsFolder } from "../world-files.ts";
import { knownWorld, type UsableWorld, usableWorld } from "../worlds.ts";
import { requestCost } from "./image-requests.ts";
import { NextFields, nextAfterDryRun, nextFields } from "./post.ts";

type Maker = ImageMaker["Service"];

/** A sample request sent and not fetched yet: enough to fetch it, settle it and record it. */
const PendingSample = Schema.Struct({
	scene: Schema.Int,
	model: Schema.String,
	seed: Schema.Int,
	inputHash: Schema.String,
	usd: Schema.Finite,
	ledgerId: Schema.String,
	requestId: Schema.String,
	statusUrl: Schema.String,
	responseUrl: Schema.String,
});
type PendingSample = typeof PendingSample.Type;
const PendingFile = Schema.Struct({ requests: Schema.Array(PendingSample) });

/** One kept sample: a line of `samples.jsonl`. */
const SampleLine = Schema.Struct({
	at: Schema.String,
	scene: Schema.Int,
	model: Schema.String,
	seed: Schema.Int,
	inputHash: Schema.String,
	usd: Schema.Finite,
	file: Schema.String,
	/** The provider's safety checker flagged it. */
	flagged: Schema.optionalKey(Schema.Literal(true)),
});
type SampleLine = typeof SampleLine.Type;
const decodeSampleLine = Schema.decodeUnknownOption(Schema.fromJsonString(SampleLine));

const samplesFolder = (ctx: Context, name: string) =>
	join(worldPicturesFolder(ctx, name), "samples");
const pendingFile = (ctx: Context, name: string) => join(samplesFolder(ctx, name), "pending.json");
const samplesLog = (ctx: Context, name: string) => join(samplesFolder(ctx, name), "samples.jsonl");

/** What the ledger counts a world's samples under, beside the posts' slugs. */
export const sampleLabel = (name: string): string => `worlds/${name}`;

const readPending = (ctx: Context, name: string) =>
	existsSync(pendingFile(ctx, name))
		? Effect.map(
				readJsonFile(
					pendingFile(ctx, name),
					PendingFile,
					"Fix it by hand: it lists sample requests already paid for, which the next run fetches.",
				),
				(file) => file.requests,
			)
		: Effect.succeed<ReadonlyArray<PendingSample>>([]);

const writePending = (ctx: Context, name: string, requests: ReadonlyArray<PendingSample>) =>
	writeFileAtomic(pendingFile(ctx, name), `${JSON.stringify({ requests }, null, "\t")}\n`);

/** The samples kept so far; a line that can't be read, such as one cut off, is left out. */
const readSamples = (ctx: Context, name: string) =>
	fileStep(
		() =>
			existsSync(samplesLog(ctx, name))
				? readFileSync(samplesLog(ctx, name), "utf8")
						.split("\n")
						.flatMap((line) => Option.toArray(decodeSampleLine(line)))
				: [],
		`Check that ${samplesLog(ctx, name)} is readable.`,
	);

/** One image a run plans for a world: a scene, the model and seed, and what the run does. */
interface Planned {
	readonly world: UsableWorld;
	readonly scene: number;
	readonly model: NamedModel;
	readonly seed: number;
	readonly inputHash: string;
	readonly action: "generate" | "resume" | "skip";
}

// 2^31 - 1, as for the beats' seeds (freshness.ts): seeds stay within a signed 32-bit integer.
const SEED_LIMIT = 2_147_483_647;

/**
 * A scene's seed: fixed, so sampling again draws the same image. `--reroll` moves it on by how
 * many samples the scene has, so each reroll draws one it hasn't.
 */
const seedOf = (name: string, scene: number, rerolls: number): number =>
	(Number.parseInt(hashOf("world sample", name, scene).slice(0, 8), 16) + rerolls) % SEED_LIMIT;

/** Everything a sample is made from: a sample with the same is the same image. */
const inputHashOf = (
	ctx: Context,
	world: UsableWorld,
	scene: number,
	model: NamedModel,
	seed: number,
) => {
	const prompt = world.world.scenes?.[scene] ?? "";
	// The wording before prompts became sentences: a new wording must not draw a sample again.
	const text = legacyImageText(ctx, prompt, sentWorldOf(world), model);
	const pictures = world.pictures.map((picture) => picture.hash);
	return hashOf(text.prompt, text.negativePrompt ?? "", model.name, seed, IMAGE_SIZE, pictures);
};

/**
 * Whether `made`, a sample or a request for one, shows `scene` as `world` and `model` are now. Any
 * seed does, so a reroll's does too; one from before the world's style changed doesn't.
 */
const shows = (
	ctx: Context,
	{ world, scene, model }: Pick<Planned, "world" | "scene" | "model">,
	made: Pick<SampleLine, "scene" | "seed" | "inputHash">,
): boolean =>
	made.scene === scene && made.inputHash === inputHashOf(ctx, world, scene, model, made.seed);

/** A scene's picture: the newest that shows it as its world is now, if its file is still there. */
const pictureOf = (
	ctx: Context,
	step: Pick<Planned, "world" | "scene" | "model">,
	samples: ReadonlyArray<SampleLine>,
): SampleLine | undefined =>
	samples.findLast((sample) => shows(ctx, step, sample) && existsSync(sample.file));

/**
 * One world's plan for `scenes`: fetch a scene's picture that's pending, skip a scene that has one,
 * else draw it. With `reroll`, each scene gets a seed none of its samples used.
 */
const planWorld = (
	ctx: Context,
	world: UsableWorld,
	scenes: ReadonlyArray<number>,
	model: NamedModel,
	pending: ReadonlyArray<PendingSample>,
	samples: ReadonlyArray<SampleLine>,
	reroll: boolean,
): ReadonlyArray<Planned> =>
	scenes.map((scene) => {
		const timesDrawn = samples.filter((sample) => sample.scene === scene).length;
		const seed = seedOf(world.name, scene, reroll ? timesDrawn : 0);
		const inputHash = inputHashOf(ctx, world, scene, model, seed);
		const wanted = { world, scene, model };
		// A reroll wants a new picture, so only a request with its own seed will do.
		const isPending = pending.some((request) =>
			reroll ? request.inputHash === inputHash : shows(ctx, wanted, request),
		);
		const isDrawn = !reroll && pictureOf(ctx, wanted, samples) !== undefined;
		return {
			...wanted,
			seed,
			inputHash,
			action: isPending ? "resume" : isDrawn ? "skip" : "generate",
		};
	});

/** What a step costs: only a scene drawn now is paid for; fetching a sent request is free. */
const stepUsd = (step: Planned): number =>
	step.action === "generate" ? requestCost(step.model, step.world.pictures.length).usd : 0;

const estimateOf = (plan: ReadonlyArray<Planned>): number =>
	plan.reduce((sum, step) => sum + stepUsd(step), 0);

/** What a run was asked for, which every step and command it suggests repeats. */
interface Asked {
	readonly name: string;
	readonly scene: string | undefined;
	readonly model: string | undefined;
	readonly reroll: true | undefined;
}

/**
 * The command that samples `world` alone as `asked`. It keeps the scenes: without them, running it
 * would draw, and pay for, those the user left out.
 */
const sampleCommand = (world: UsableWorld, asked: Asked): string =>
	cliOf("world_sample", definedArgs({ ...asked, name: world.name }));

/** Refuses, before anything is reserved, pictures a model can't take. */
const checkPictures = (world: UsableWorld, model: NamedModel, asked: Asked) =>
	Effect.gen(function* () {
		if (world.pictures.length === 0) return;
		const reference = model.reference;
		const refuse = (why: string, fix: string) =>
			Effect.fail(fail("usage", `${why}, so nothing was spent.`, fix));
		if (reference === undefined) {
			return yield* refuse(
				`The world ${world.name} has reference pictures, and ${model.name} takes none`,
				`Sample it with a model that takes them: ${sampleCommand(world, { ...asked, model: "<model>" })} (models list shows them).`,
			);
		}
		// The same limits as a beat's request (`fitPictures`): checked here, before anything is
		// reserved, rather than refused by the provider after.
		if (world.pictures.length > reference.maxPictures) {
			return yield* refuse(
				`The world ${world.name} has ${world.pictures.length} reference pictures, and ${model.name} takes at most ${reference.maxPictures}`,
				`Sample it with a model that takes more (models list), or keep fewer pictures (world show --name ${world.name} lists them).`,
			);
		}
		const bytes = yield* fileStep(
			() => world.pictures.reduce((sum, picture) => sum + statSync(picture.file).size, 0),
			`Check that the world ${world.name}'s pictures are readable.`,
		);
		if (bytes > MAX_REFERENCE_BYTES) {
			return yield* refuse(
				`The world ${world.name}'s reference pictures come to ${(bytes / 1024 / 1024).toFixed(1)} MB, more than the ${MAX_REFERENCE_BYTES / 1024 / 1024} MB one request carries`,
				`Keep fewer or smaller pictures (world show --name ${world.name} lists them).`,
			);
		}
	});

/** The scene numbers in `asked`, as written: maybe not numbers, or not scenes a world has. */
const scenesAsked = (asked: Asked): ReadonlyArray<string> | undefined =>
	asked.scene?.split(",").map((part) => part.trim());

/** The numbers of the scenes a run draws in `world`: those `asked` names, else all. */
const scenesOf = (world: UsableWorld, asked: Asked): ReadonlyArray<number> => {
	const all = (world.world.scenes ?? []).map((_, scene) => scene);
	const named = scenesAsked(asked)?.map(Number);
	return named === undefined ? all : all.filter((scene) => named.includes(scene));
};

/**
 * Refuses a world with no test scenes, naming the field to set, and a scene a world doesn't have,
 * naming those each world has.
 */
const checkScenes = Effect.fnUntraced(function* (worlds: ReadonlyArray<UsableWorld>, asked: Asked) {
	const bare = worlds.find((world) => (world.world.scenes ?? []).length === 0);
	if (bare !== undefined) {
		return yield* fail(
			"usage",
			`The world ${bare.name} has no test scenes, so there's nothing to sample.`,
			`Give it one to three: world add --name ${bare.name} --scenes '["a quiet street at dawn"]'`,
			[
				agentStep(
					"world_add",
					{ name: bare.name, scenes: "<scenes>" },
					{ note: 'one to three test scenes, e.g. ["a quiet street at dawn"]' },
				),
			],
		);
	}

	const lacking = worlds.flatMap(({ name, world }) => {
		const count = world.scenes?.length ?? 0;
		const unknown = (scenesAsked(asked) ?? []).filter(
			(part) => !/^\d+$/.test(part) || Number(part) >= count,
		);
		return unknown.length === 0 ? [] : [{ name, unknown }];
	});
	if (lacking.length === 0) return;

	const missing = lacking.map(
		({ name, unknown }) =>
			`No scene ${unknown.map((part) => `"${part}"`).join(" or ")} in ${name}.`,
	);
	const scenesOfEach = worlds.map(
		({ name, world }) =>
			`${name} has ${(world.scenes ?? []).map((text, scene) => `${scene} ("${text}")`).join(", ")}`,
	);
	return yield* fail(
		"usage",
		`${missing.join(" ")} ${scenesOfEach.join("; ")}.`,
		"Pass scene numbers separated by commas, e.g. 0,1. They go for every world named, so sample worlds with different scenes one at a time.",
		// One step per world: the number that fits one could draw a scene nobody asked for in another.
		worlds.map(({ name }) =>
			lacking.some((world) => world.name === name)
				? agentStep(
						"world_sample",
						definedArgs({ ...asked, name, scene: "<scene>", dryRun: true }),
						{ note: "with the number of the scene the user meant" },
					)
				: agentStep("world_sample", definedArgs({ ...asked, name, dryRun: true })),
		),
	);
});

/** Fetches one sent request, keeps its image and records it, then settles its reservation. */
const fetchSample = (ctx: Context, maker: Maker, world: UsableWorld, request: PendingSample) =>
	Effect.gen(function* () {
		// Drops it from `pending.json`, once there's nothing left to fetch.
		const forgetRequest = Effect.flatMap(readPending(ctx, world.name), (requests) =>
			writePending(
				ctx,
				world.name,
				requests.filter((other) => other.ledgerId !== request.ledgerId),
			),
		);
		const collected = yield* maker.result(request).pipe(
			Effect.flatMap((media) =>
				Effect.map(maker.download(media), (bytes) => ({ bytes, flagged: media.flagged })),
			),
			Effect.tapError((error) => {
				switch (error.reason._tag) {
					// Ended without billing: it will never finish, so free its reservation.
					case "RequestEnded":
						return Effect.ignore(Effect.andThen(release(ctx, request.ledgerId), forgetRequest));
					// Over and maybe billed: keep its cost counted, and stop asking for it.
					case "RequestGone":
						return Effect.ignore(
							Effect.andThen(settle(ctx, request.ledgerId, request.requestId), forgetRequest),
						);
					default:
						return Effect.void;
				}
			}),
		);
		const file = join(samplesFolder(ctx, world.name), `${request.ledgerId.slice(0, 12)}.jpg`);
		yield* writeFileAtomic(file, collected.bytes);
		const line: SampleLine = {
			at: ctx.now().toISOString(),
			scene: request.scene,
			model: request.model,
			seed: request.seed,
			inputHash: request.inputHash,
			usd: request.usd,
			file,
			...(collected.flagged ? { flagged: true as const } : {}),
		};
		// A run stopped after logging it and before forgetting it fetches it again: log it once.
		const logged = (yield* readSamples(ctx, world.name)).some((sample) => sample.file === file);
		if (!logged) yield* appendText(samplesLog(ctx, world.name), `${JSON.stringify(line)}\n`);
		yield* forgetRequest;
		yield* Effect.ignore(settle(ctx, request.ledgerId, request.requestId));
		return line;
	});

/**
 * Sends one scene's request and saves it as pending in the same step, then fetches it. `again` is
 * the command to run later if the provider doesn't answer.
 */
const drawSample = (ctx: Context, maker: Maker, step: Planned, again: string) =>
	Effect.gen(function* () {
		const { world, scene, model, seed, inputHash } = step;
		const prompt = world.world.scenes?.[scene] ?? "";
		const pictures = yield* Effect.forEach(world.pictures, (picture) =>
			fileStep(
				() => new Uint8Array(readFileSync(picture.file)),
				`Check that ${picture.file} is readable.`,
			),
		);
		const cost = requestCost(model, pictures.length);
		const request = yield* sendUninterrupted(
			ctx,
			`${world.name} scene ${scene}`,
			Effect.gen(function* () {
				const ledgerId = yield* reserve(ctx, {
					...cost,
					post: sampleLabel(world.name),
					note: `scene ${scene}`,
				});
				const submitted = yield* withSubmitDeadline(
					maker.submit(model, {
						...imageTextOf(ctx, prompt, sentWorldOf(world), model, {
							references: world.pictures.map(({ hash }) => ({ world: world.name, hash })),
							traits: new Map(),
						}),
						seed,
						pictures,
					}),
					{ what: `${world.name}'s scene ${scene}`, again },
				).pipe(Effect.tapError((error) => releaseIfNothingBilled(ctx, ledgerId, error)));
				const saved: PendingSample = {
					scene,
					model: model.name,
					seed,
					inputHash,
					usd: cost.usd,
					ledgerId,
					...submitted,
				};
				yield* writePending(ctx, world.name, [...(yield* readPending(ctx, world.name)), saved]);
				return saved;
			}),
		);
		return yield* fetchSample(ctx, maker, world, request);
	});

/**
 * `error` saying what the run had fetched before it failed, since that's paid for and kept: its
 * reader might think the money lost.
 */
const withKept = (error: ShortsError, fetched: number): ShortsError => {
	if (fetched === 0) return error;
	const kept = `The ${fetched === 1 ? "picture drawn before that is kept and comes" : `${fetched} pictures drawn before that are kept and come`} back at no cost when you sample again.`;
	return alsoSaying(error, kept);
};

/** The real run's checks: settings and keys before anything is sent, and the confirmation. */
const checkCanSpend = Effect.fnUntraced(function* (
	ctx: Context,
	maker: Maker,
	plan: ReadonlyArray<Planned>,
	mode: RunMode,
) {
	const pays = plan.some((step) => step.action === "generate");
	if (pays) {
		const refusal = settingsRefusal(ctx);
		if (refusal !== undefined) return yield* refusal;
	}
	if (plan.some((step) => step.action !== "skip")) {
		yield* Effect.forEach(maker.keys, (key) => requireKey(ctx, key), { discard: true });
	}
	if (pays && !mode.confirmed) {
		return yield* fail(
			"needs-confirmation",
			"Sampling costs money, and this run wasn't confirmed; nothing was spent.",
			"Run it with --dry-run to see the estimate; if it fits, run it with --yes.",
		);
	}
});

/**
 * A dry run's budget across worlds. Each world is its own name in the ledger, so earlier worlds'
 * estimates count toward the day's and month's caps of the later ones.
 */
const dryRunBudget = Effect.fnUntraced(function* (
	ctx: Context,
	maker: Maker,
	names: ReadonlyArray<WorldName>,
	plans: ReadonlyArray<ReadonlyArray<Planned>>,
	alreadyPlannedUsd: number,
) {
	let plannedUsd = alreadyPlannedUsd;
	let budget: Budget | undefined;
	for (const [i, plan] of plans.entries()) {
		const name = names[i] ?? "";
		const worldUsd = estimateOf(plan);
		const callsMaker = plan.some((step) => step.action !== "skip");
		const worldBudget = yield* budgetFor(
			ctx,
			{ post: sampleLabel(name), usd: worldUsd },
			{ plannedUsd, keys: callsMaker ? maker.keys : [] },
		);
		// The first world that can't go ahead says why; else the last one's totals stand.
		if (budget === undefined || budget.fits) budget = worldBudget;
		plannedUsd += worldUsd;
	}
	return budget;
});

const PlannedRow = Schema.Struct({
	world: Schema.String,
	scene: Schema.Int,
	model: Schema.String,
	action: Schema.Literals(["generate", "resume", "skip"]),
	estimateUsd: Schema.Finite,
});

/** A scene the run left out, whose picture is paid for and not fetched yet. */
const Waiting = Schema.Struct({ world: Schema.String, scene: Schema.Int });

const Sample = Schema.Struct({
	world: Schema.String,
	scene: Schema.Int,
	file: Schema.String,
	/** The provider's safety checker flagged it. */
	flagged: Schema.optionalKey(Schema.Literal(true)),
});

/**
 * The paid requests in `world` for scenes the run left out, each with the step that fetches it. The
 * run doesn't fetch them: one's failure would stop a run about another scene. But a provider keeps
 * a result about an hour, so the answer says they're waiting.
 */
const waitingIn = Effect.fnUntraced(function* (
	ctx: Context,
	maker: Maker,
	world: UsableWorld,
	asked: Asked,
) {
	// Without `scene`, the run fetches every request, even for scenes the world no longer has.
	if (asked.scene === undefined) return [];

	const scenes = scenesOf(world, asked);
	const leftOut = (yield* readPending(ctx, world.name)).filter(
		(request) => !scenes.includes(request.scene),
	);

	return yield* Effect.forEach(leftOut, (request) =>
		// Its own model, since with another one that scene would be drawn, and paid for, again.
		chooseModel(ctx, maker, "image", request.model).pipe(
			Effect.map((model) => shows(ctx, { world, scene: request.scene, model }, request)),
			// A model that's gone from the settings only loses the direct step.
			Effect.orElseSucceed(() => false),
			Effect.map((isCurrent) => ({
				world: world.name,
				scene: request.scene,
				step: isCurrent
					? agentStep(
							"world_sample",
							{ name: world.name, scene: String(request.scene), model: request.model },
							{ note: "already paid for: fetches it at no cost, within the hour" },
						)
					: agentStep(
							"world_sample",
							{ name: world.name, dryRun: true },
							{
								note: `scene ${request.scene}'s picture is paid for, but the world or the models have changed since: a run of all its scenes fetches it`,
							},
						),
			})),
		),
	);
});

/** A sample's name, as its picture's label. */
const nameOf = ({
	world,
	scene,
	flagged,
}: Pick<typeof Sample.Type, "world" | "scene" | "flagged">): string =>
	`${world}, scene ${scene}${flagged ? " (flagged by the provider's safety checker)" : ""}`;

export const worldSample = defineOperation({
	name: "world_sample",
	description:
		"Draw each world's test scenes in it, to compare worlds before a post uses one. A scene already drawn with the same style, avoid list, pictures and model isn't paid for again: its newest picture comes back (reroll draws it again with the next seed), unless its file is gone. A request sent and not fetched is fetched first, at no cost. To draw only some scenes, name them with scene: the others aren't drawn, paid for or fetched, and waiting names those already paid for. An MCP result shows as many pictures as fit and names the rest: to see those, call it again for one world at a time, with the same scene and model, at no cost. Images go to the data folder's worlds/<name>/samples/. Spends money under the ledger's caps, counted as worlds/<name>: try dryRun first.",
	params: {
		name: p.string("The worlds to sample, comma-separated (world list)"),
		scene: p.optional(
			p.string(
				"Only these test scenes of each world, comma-separated (e.g. 0,2), numbered from 0 in the order world show lists them; default: all",
			),
		),
		model: p.optional(
			p.string(
				"Image model for every world; default: each world's own, else image.model in config.json",
			),
		),
		reroll: p.boolean("Draw the scenes again, each with a seed none of its samples used"),
	},
	output: Schema.Struct({
		planned: Schema.Array(PlannedRow),
		estimateUsd: Schema.Finite,
		dryRun: Schema.Boolean,
		budget: Schema.optionalKey(Budget),
		/** Each planned scene's newest picture, drawn now or before; none on a dry run. */
		samples: Schema.Array(Sample),
		/** Pictures paid for and not fetched yet, of scenes left out; `nextSteps` fetch them. */
		waiting: Schema.optionalKey(Schema.Array(Waiting)),
		...NextFields,
	}),
	surface: "cli-and-mcp",
	spends: true,
	// With reroll, calling it twice pays twice.
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: true },
	run: Effect.fn("world_sample")(function* (input, ctx, mode: RunMode) {
		const maker = yield* ImageMaker;
		const names = [
			...new Set(
				input.name
					.split(",")
					.map((name) => name.trim())
					.filter((name) => name !== ""),
			),
		];
		// An empty --name still goes through knownWorld, which refuses it and lists the worlds.
		const named = names.length === 0 ? [""] : names;
		const { scene, model } = input;
		const reroll = input.reroll || undefined;
		const known = yield* Effect.forEach(named, (name) =>
			knownWorld(ctx, name, (near) =>
				agentStep("world_sample", definedArgs({ name: near, scene, model, reroll, dryRun: true })),
			),
		);
		const asked: Asked = { name: known.join(","), scene, model, reroll };
		// All of them first, so a refusal can say which scenes each world has.
		const worlds = yield* Effect.forEach(known, (name) => usableWorld(ctx, name));
		yield* checkScenes(worlds, asked);

		const leftWaiting = (yield* Effect.forEach(worlds, (world) =>
			waitingIn(ctx, maker, world, asked),
		)).flat();
		const waitingSteps = leftWaiting.map(({ step }) => step);
		const waiting =
			leftWaiting.length === 0
				? {}
				: { waiting: leftWaiting.map(({ world, scene }) => ({ world, scene })) };

		const fallbackModel = yield* chooseModel(ctx, maker, "image", input.model);

		/** One world's plan, after checking it can be sampled at all. */
		const planOf = (name: WorldName) =>
			Effect.gen(function* () {
				const world = yield* usableWorld(ctx, name);
				// Again, since the world may have changed by the time this runs under its lock.
				yield* checkScenes([world], asked);
				const model =
					input.model === undefined && world.world.model !== undefined
						? yield* chooseModel(ctx, maker, "image", world.world.model)
						: fallbackModel;
				yield* checkPictures(world, model, asked);
				return planWorld(
					ctx,
					world,
					scenesOf(world, asked),
					model,
					yield* readPending(ctx, name),
					yield* readSamples(ctx, name),
					input.reroll,
				);
			});

		if (mode.dryRun) {
			const plans = yield* Effect.forEach(known, planOf);
			const budget = yield* dryRunBudget(ctx, maker, known, plans, mode.plannedUsd ?? 0);
			const plan = plans.flat();
			const total = roundUsd(estimateOf(plan));
			return {
				planned: plan.map(rowOf),
				estimateUsd: total,
				dryRun: true,
				...(budget === undefined ? {} : { budget }),
				samples: [],
				...waiting,
				...nextFields([
					...(plan.every((step) => step.action === "skip")
						? [
								agentStep("world_sample", definedArgs({ ...asked }), {
									note: "all drawn already: this shows them, and costs nothing",
								}),
								agentStep("world_sample", definedArgs({ ...asked, reroll: true, dryRun: true }), {
									or: true,
									note: "draws them again",
								}),
							]
						: dryRunSteps(
								budget,
								agentStep(
									"world_sample",
									definedArgs({ ...asked }),
									total > 0
										? { yes: true, note: "once the user has seen the estimate" }
										: { note: "it only fetches what's paid for" },
								),
							)),
					// Fetching needs the key too.
					...(budget?.stoppedBy === "missing-key" ? [] : waitingSteps),
				]),
			};
		}

		// Every world is checked before any is paid for: a broken one later in the list stops the
		// run before the first world spends.
		yield* Effect.forEach(known, planOf, { discard: true });
		const planned: Array<Planned> = [];
		const samples: Array<typeof Sample.Type> = [];
		let fetchedSoFar = 0;
		for (const name of known) {
			yield* ensureDir(samplesFolder(ctx, name));
			// Planning to fetching under the world's lock: two runs at once never send one scene twice.
			const shown = yield* withLock(
				join(worldsFolder(ctx), `${name}.lock`),
				"world sample",
				lockBusy(`The world ${name}`),
				Effect.gen(function* () {
					const plan = yield* planOf(name);
					yield* checkCanSpend(ctx, maker, plan, mode);
					planned.push(...plan);
					const inSlot = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
						withRequestSlot(ctx, maker.provider, "world sample", sampleLabel(name), effect).pipe(
							Effect.tap(() => Effect.sync(() => fetchedSoFar++)),
						);
					// Each step carries the world planOf read, and checkScenes leaves at least one step.
					const world = plan[0]?.world;
					if (world !== undefined) {
						const pending = yield* readPending(ctx, name);
						yield* Effect.forEach(
							// A request for a scene left out waits for a run that includes it: its failure would
							// stop this one. Without `scene`, all are fetched, even for scenes since removed.
							scene === undefined
								? pending
								: pending.filter((request) => plan.some((step) => step.scene === request.scene)),
							(request) => inSlot(fetchSample(ctx, maker, world, request)),
							{ discard: true },
						);
					}
					const toDraw = plan.filter((step) => step.action === "generate");
					yield* Effect.forEach(
						toDraw,
						(step, i) => {
							// A reroll run again would pay again for the scenes redrawn before this one.
							const left = toDraw.slice(i).map((later) => later.scene);
							const again = sampleCommand(
								step.world,
								asked.reroll ? { ...asked, scene: left.join(",") } : asked,
							);
							return inSlot(drawSample(ctx, maker, step, again));
						},
						{ discard: true },
					);
					// Read again, not taken from what was just fetched: that may be from an earlier style.
					const allSamples = yield* readSamples(ctx, name);
					return plan.flatMap((step) => pictureOf(ctx, step, allSamples) ?? []);
				}),
				{ processStartedAt: ctx.processStartedAt, machine: ctx.machineId() },
			).pipe(Effect.mapError((error) => withKept(error, fetchedSoFar)));
			samples.push(
				...shown.map(({ scene, file, flagged }) => ({
					world: name,
					scene,
					file,
					...(flagged ? { flagged } : {}),
				})),
			);
		}
		return {
			planned: planned.map(rowOf),
			estimateUsd: roundUsd(estimateOf(planned)),
			dryRun: false,
			samples,
			...waiting,
			...nextFields([
				...waitingSteps,
				agentStep(
					"post_create",
					{ post: "<slug>", world: "<world>" },
					{ note: "once the user has looked at the samples and chosen a world" },
				),
			]),
		};
	}),
	render: (o) => {
		const counts = { generate: 0, resume: 0, skip: 0 };
		for (const row of o.planned) counts[row.action]++;
		const head = o.dryRun
			? `Would draw ${counts.generate} sample${counts.generate === 1 ? "" : "s"} (~${usd(o.estimateUsd)}), fetch ${counts.resume}, skip ${counts.skip} drawn already.`
			: `Drew ${counts.generate}, fetched ${counts.resume}, skipped ${counts.skip} (~${usd(o.estimateUsd)}).`;
		return [
			head,
			...o.samples.map((sample) => `  ${nameOf(sample)}: ${sample.file}`),
			...(o.waiting === undefined
				? []
				: [`Paid for and not fetched yet: ${o.waiting.map(nameOf).join("; ")}.`]),
			...(o.budget === undefined ? [] : [budgetLine(o.budget)]),
			`Next: ${o.next}`,
		].join("\n");
	},
	// By scene, so the same scene's worlds are side by side.
	pictures: (o) =>
		o.samples
			.toSorted((a, b) => a.scene - b.scene)
			.map((sample) => ({ file: sample.file, label: nameOf(sample) })),
	picturesLongSide: LOOK_COPY_MAX,
});

/** After a dry run: the real run when it fits the caps, else what clears the way. */
const dryRunSteps = (budget: Budget | undefined, realRun: NextStep): ReadonlyArray<NextStep> =>
	budget === undefined ? [realRun] : nextAfterDryRun(budget, realRun).nextSteps;

const rowOf = (step: Planned): typeof PlannedRow.Type => ({
	world: step.world.name,
	scene: step.scene,
	model: step.model.name,
	action: step.action,
	estimateUsd: roundUsd(stepUsd(step)),
});
