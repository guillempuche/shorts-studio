// `world add`, `world list`, `world show` and `world check`: the named looks in the data folder's
// `worlds/`. Making or editing a world spends nothing and changes no approval: a post sends a
// world's pictures only once the user approves them for it, so agents may do it over MCP.

import { existsSync, readFileSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { fail, failWithProblems, issueLine, type ShortsError } from "@shorts-studio/domain/errors";
import { Glow, Grade, Grain } from "@shorts-studio/domain/manifest/looks";
import { WorldName } from "@shorts-studio/domain/manifest/world";
import {
	DraftHints,
	decodeWorld,
	MAX_SCENES_PER_WORLD,
	type World,
} from "@shorts-studio/domain/manifest/world-file";
import { Cut, MOTION_SPEED } from "@shorts-studio/domain/manifest/world-motion";
import { type Problem, problemLines } from "@shorts-studio/domain/problems";
import { promptWarnings } from "@shorts-studio/domain/prompt-checks";
import { MAX_PICTURES_PER_WORLD } from "@shorts-studio/domain/world";
import { Effect, Result, Schema } from "effect";
import type { Context } from "../context.ts";
import { ensureDir, fileStep, writeFileAtomic } from "../files.ts";
import { avoidRouteOf } from "../image-look.ts";
import { ImageMaker } from "../images/ports.ts";
import { RELATIVE_PATH } from "../inputs.ts";
import { lockBusy, withLock } from "../lock.ts";
import { modelNameFor, modelsFor } from "../models.ts";
import { defineOperation, p } from "../operation.ts";
import { WORLD_EXAMPLE_NAMES, WORLD_EXAMPLES, type WorldExample } from "../world-examples.ts";
import { worldFile, worldPicturesFolder, worldsFolder } from "../world-files.ts";
import { readWorld, readWorlds, type WorldEntry, worldNames } from "../worlds.ts";
import { keepPictures, picturesAsked } from "./character.ts";

const isWorldName = Schema.is(WorldName);

/** Refuses a name that can't be a file's. */
const checkName = (name: string): Effect.Effect<WorldName, ShortsError> =>
	isWorldName(name)
		? Effect.succeed(name)
		: Effect.fail(
				fail(
					"usage",
					`"${name}" can't name a world: use lowercase letters, digits and dashes.`,
					"Pick a name such as soft-daylight or dream.",
				),
			);

/** `--avoid "text, logos"` as a list; an empty flag clears it. */
const avoidList = (avoid: string): ReadonlyArray<string> =>
	avoid
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item !== "");

/** The image model a world names that the provider doesn't offer, as a problem; none when it does. */
const modelProblems = (ctx: Context, name: string, world: World | undefined) =>
	Effect.gen(function* () {
		if (world?.model === undefined) return [];
		const maker = yield* ImageMaker;
		const models = yield* modelsFor(ctx, maker, "image");
		return Object.hasOwn(models, world.model)
			? []
			: [
					{
						where: name,
						what: `model ${world.model} isn't an image model the provider offers (models list shows them)`,
					} satisfies Problem,
				];
	});

/**
 * What to change in a usable world, without refusing it: wording in its style that image models'
 * makers warn against, and an avoid list its model won't be sent. Its model is its own, else the
 * image model in use.
 */
const worldWarnings = (ctx: Context, name: string, world: World | undefined) =>
	Effect.gen(function* () {
		if (world === undefined) return [];
		const maker = yield* ImageMaker;
		const modelName = world.model ?? modelNameFor(ctx, maker, "image");
		const model = (yield* modelsFor(ctx, maker, "image"))[modelName];
		const styleWarnings = promptWarnings(world.style, {
			drawsNegatives: model === undefined || avoidRouteOf(model) === "omitted",
		}).map((warning) => `${name}'s style: ${warning}`);
		if (world.avoid === undefined || world.avoid.length === 0) return styleWarnings;
		if (model === undefined || avoidRouteOf(model) !== "omitted") return styleWarnings;
		return [
			...styleWarnings,
			`${name}'s avoid list (${world.avoid.join(", ")}) isn't sent to ${modelName}, which draws what a prompt names, even to forbid it: say what the image shows instead in its style, e.g. "clean, unmarked surfaces" for "text".`,
		];
	}).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));

const warningLines = (warnings: ReadonlyArray<string>): string =>
	warnings.map((warning) => `\nWarning: ${warning}`).join("");

/**
 * Everything wrong with a world: its file, then its model. For doctor, `modelsRequired: false`
 * leaves the model out when the provider's models can't be read: doctor's own row names that, and
 * a broken file is still worth showing.
 */
const problemsOf = (ctx: Context, entry: WorldEntry, { modelsRequired = true } = {}) =>
	Effect.map(
		modelsRequired
			? modelProblems(ctx, entry.name, entry.world)
			: modelProblems(ctx, entry.name, entry.world).pipe(
					Effect.orElseSucceed((): ReadonlyArray<Problem> => []),
				),
		(fromModel): ReadonlyArray<Problem> => [
			...(entry.problem === undefined ? [] : [{ where: entry.file, what: entry.problem }]),
			...fromModel,
		],
	);

const ShownWorld = Schema.Struct({
	name: Schema.String,
	file: Schema.String,
	style: Schema.optionalKey(Schema.String),
	avoid: Schema.optionalKey(Schema.Array(Schema.String)),
	model: Schema.optionalKey(Schema.String),
	scenes: Schema.optionalKey(Schema.Array(Schema.String)),
	draft: Schema.optionalKey(DraftHints),
	pictures: Schema.Array(Schema.Struct({ file: Schema.String, hash: Schema.String })),
	/** What's wrong with its file; it can't be used until fixed. */
	problem: Schema.optionalKey(Schema.String),
});
type ShownWorld = typeof ShownWorld.Type;

/** The world as returned; a broken file has only its name, file, pictures and problem. */
const shown = (entry: WorldEntry): ShownWorld => ({
	name: entry.name,
	file: entry.file,
	...(entry.world === undefined
		? {}
		: {
				style: entry.world.style,
				...(entry.world.avoid === undefined ? {} : { avoid: entry.world.avoid }),
				...(entry.world.model === undefined ? {} : { model: entry.world.model }),
				...(entry.world.scenes === undefined ? {} : { scenes: entry.world.scenes }),
				...(entry.world.draft === undefined ? {} : { draft: entry.world.draft }),
			}),
	pictures: entry.pictures.map(({ file, hash }) => ({ file, hash })),
	...(entry.problem === undefined ? {} : { problem: entry.problem }),
});

/** A world's draft hints in a line: "motion speed 0.6, grade faded, cut crossfade". */
const hintsLine = (draft: DraftHints): string =>
	[
		...(draft.motionSpeed === undefined ? [] : [`motion speed ${draft.motionSpeed}`]),
		...(draft.grade === undefined ? [] : [`grade ${draft.grade}`]),
		...(draft.grain === undefined ? [] : [`grain ${draft.grain}`]),
		...(draft.glow === undefined ? [] : [`glow ${draft.glow}`]),
		...(draft.cut === undefined ? [] : [`cut ${draft.cut}`]),
	].join(", ") || "none";

const describe = (world: ShownWorld): string =>
	[
		`${world.name}${world.problem === undefined ? "" : ` (broken: ${world.problem})`}`,
		...(world.style === undefined ? [] : [`  style: ${world.style}`]),
		...(world.avoid === undefined ? [] : [`  avoid: ${world.avoid.join(", ")}`]),
		...(world.model === undefined ? [] : [`  model: ${world.model}`]),
		...(world.scenes ?? []).map((scene) => `  scene: ${scene}`),
		...(world.draft === undefined ? [] : [`  draft: ${hintsLine(world.draft)}`]),
		...world.pictures.map((picture) => `  picture: ${picture.file}`),
	].join("\n");

export const worldAdd = defineOperation({
	name: "world_add",
	description: `Add a world, or change one: a named look for a post's pictures, kept in the data folder's worlds/<name>.json. Its style goes into every prompt in the world as a sentence, before the brand's own: describe the look concretely, in English (light, lens, film, palette), and say what the images show rather than what they don't. Its avoid list goes as the negative prompt where the model takes one, as a "Leave out:" sentence where it reads exclusions, and not at all to models that would draw what it names (warned about); its model is used when a run names none; its pictures (at most ${MAX_PICTURES_PER_WORLD}) go to models that take references, once the user approves them for a post. Its draft hints (motion speed, grade, grain, glow, cut) shape how its beats move, look and cut in the draft: changing one makes drafts in it out of date, never their images. A flag left out keeps the world's value. Spends nothing.`,
	params: {
		name: p.string("The world's name: lowercase letters, digits and dashes, e.g. soft-daylight"),
		style: p.optional(
			p.string('Added to every prompt in the world, e.g. "soft morning light, pastel colours"'),
		),
		avoid: p.optional(
			p.string(
				'What its images must not show, comma-separated, e.g. "text, logos"; empty clears it',
			),
		),
		model: p.optional(
			p.string("The image model its beats use when a run names none; empty clears it"),
		),
		scenes: p.optional(
			p.json(
				Schema.Array(Schema.String),
				`1 to ${MAX_SCENES_PER_WORLD} test scenes world sample draws, e.g. ["a quiet street at dawn"]; [] clears them`,
			),
		),
		refs: p.optional(
			p.string(`Reference pictures to add, comma-separated: JPEG, PNG or WebP; ${RELATIVE_PATH}`),
		),
		fromExample: p.optional(
			p.literals(WORLD_EXAMPLE_NAMES, "Start from an example world the CLI ships"),
		),
		motionSpeed: p.optional(
			p.string(
				`How fast its beats move in the draft, times their moment's speed: ${MOTION_SPEED.minimum} to ${MOTION_SPEED.maximum}; empty clears it`,
			),
		),
		grade: p.optional(
			p.literals(["", ...Grade.literals], "Its colour grade in the draft; empty clears it"),
		),
		grain: p.optional(
			p.literals(["", ...Grain.literals], "Film grain in the draft; empty clears it"),
		),
		glow: p.optional(
			p.literals(["", ...Glow.literals], "A soft glow in the draft; empty clears it"),
		),
		cut: p.optional(
			p.literals(
				["", ...Cut.literals],
				"How each of its beats is cut into in the draft; empty clears it",
			),
		),
	},
	output: Schema.Struct({
		world: ShownWorld,
		/** The world didn't exist before. */
		created: Schema.Boolean,
		/** What to change in it, though it's saved. */
		warnings: Schema.Array(Schema.String),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("world_add")(function* (input, ctx) {
		const name = yield* checkName(input.name);
		const sources = input.refs === undefined ? [] : yield* picturesAsked(input.refs);
		yield* ensureDir(worldsFolder(ctx));
		return yield* withLock(
			join(worldsFolder(ctx), `${name}.lock`),
			"world add",
			lockBusy(`The world ${name}`),
			Effect.gen(function* () {
				const before = yield* currentWorld(ctx, name);
				const world = yield* changedWorld(name, before, input);
				const problems = yield* modelProblems(ctx, name, world);
				if (problems.length > 0) {
					return yield* failWithProblems(
						`The world ${name} wasn't saved:\n${problemLines(problems)}`,
						"Pick a model models list shows, or leave --model out.",
						problems,
					);
				}
				// Pictures first: a picture refused leaves the file as it was.
				if (sources.length > 0) {
					const folder = worldPicturesFolder(ctx, name);
					yield* ensureDir(folder);
					yield* keepPictures(folder, sources, {
						name,
						kind: "world",
						max: MAX_PICTURES_PER_WORLD,
					}).pipe(
						// Refused pictures leave no empty folder behind; a folder with pictures stays.
						Effect.tapError(() => Effect.sync(() => rmEmptyFolder(folder))),
					);
				}
				yield* writeFileAtomic(worldFile(ctx, name), `${JSON.stringify(world, null, "\t")}\n`);
				return {
					world: shown(yield* readWorld(ctx, name)),
					created: before === undefined,
					warnings: yield* worldWarnings(ctx, name, world),
				};
			}),
			{ processStartedAt: ctx.processStartedAt, machine: ctx.machineId() },
		);
	}),
	render: (o) =>
		`${o.created ? "Added" : "Changed"} the world ${o.world.name} (${o.world.file}).\n${describe(o.world)}${warningLines(o.warnings)}`,
});

/** Removes `folder` when it's empty; anything in it, or an error, leaves it. */
const rmEmptyFolder = (folder: string) => {
	try {
		rmdirSync(folder);
	} catch {
		// Not empty, or already gone: either way, nothing to clean up.
	}
};

/** The world's fields as saved now, or undefined when there's no file; a broken file stops. */
const currentWorld = (ctx: Context, name: WorldName) =>
	Effect.gen(function* () {
		const file = worldFile(ctx, name);
		if (!existsSync(file)) return undefined;
		const text = yield* fileStep(
			() => readFileSync(file, "utf8"),
			`Check that ${file} is readable.`,
		);
		const read = Result.flatMap(
			Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown))(text),
			decodeWorld,
		);
		if (Result.isFailure(read)) {
			return yield* fail(
				"usage",
				`The world ${name} has a broken file, so nothing was changed.`,
				`Fix ${file} by hand (world check says what's wrong), or remove it and add the world again.`,
			);
		}
		return read.success;
	});

interface WorldFlags {
	readonly style?: string | undefined;
	readonly avoid?: string | undefined;
	readonly model?: string | undefined;
	readonly scenes?: ReadonlyArray<string> | undefined;
	readonly fromExample?: WorldExample | undefined;
	readonly motionSpeed?: string | undefined;
	readonly grade?: string | undefined;
	readonly grain?: string | undefined;
	readonly glow?: string | undefined;
	readonly cut?: string | undefined;
}

/**
 * The world's draft hints after the flags, key by key: a flag left out keeps its hint, an empty
 * one clears it. Undefined when none is left. A speed that isn't a number stays a string, so the
 * World schema names it.
 */
const changedHints = (
	before: Readonly<Record<string, unknown>> | undefined,
	flags: WorldFlags,
): Record<string, unknown> | undefined => {
	const hints: Record<string, unknown> = { ...before };
	const given = {
		motionSpeed: flags.motionSpeed?.trim(),
		grade: flags.grade,
		grain: flags.grain,
		glow: flags.glow,
		cut: flags.cut,
	};
	for (const [key, value] of Object.entries(given)) {
		if (value === undefined) continue;
		if (value === "") delete hints[key];
		else
			hints[key] = key === "motionSpeed" && Number.isFinite(Number(value)) ? Number(value) : value;
	}
	return Object.keys(hints).length === 0 ? undefined : hints;
};

/** The world after the flags: a flag given beats the saved world, which beats the example. */
const changedWorld = (name: string, before: World | undefined, flags: WorldFlags) =>
	Effect.gen(function* () {
		const example = flags.fromExample === undefined ? {} : WORLD_EXAMPLES[flags.fromExample];
		const merged: Record<string, unknown> = { ...example, ...before };
		if (flags.style !== undefined) merged["style"] = flags.style.trim();
		if (flags.avoid !== undefined) merged["avoid"] = avoidList(flags.avoid);
		if (flags.model !== undefined) merged["model"] = flags.model.trim();
		if (flags.scenes !== undefined) merged["scenes"] = flags.scenes;
		const draft = changedHints(merged["draft"] as Record<string, unknown> | undefined, flags);
		if (draft === undefined) delete merged["draft"];
		else merged["draft"] = draft;
		// An empty flag clears its field.
		for (const key of ["avoid", "scenes"] as const) {
			if (Array.isArray(merged[key]) && merged[key].length === 0) delete merged[key];
		}
		if (merged["model"] === "") delete merged["model"];
		if (merged["style"] === undefined) {
			return yield* fail(
				"usage",
				`The world ${name} needs a style, so nothing was saved.`,
				`Pass --style "<the look, e.g. soft morning light>", or --from-example ${WORLD_EXAMPLE_NAMES.join("|")}.`,
			);
		}
		const read = decodeWorld(merged);
		if (Result.isFailure(read)) {
			return yield* fail(
				"usage",
				`The world ${name} wasn't saved: ${issueLine(read.failure)}.`,
				"Fix the flag it names and run it again.",
			);
		}
		return read.success;
	});

export const worldList = defineOperation({
	name: "world_list",
	description:
		"List the worlds in the data folder: each one's style, avoid list, model, test scenes and pictures, and what's wrong with a broken file.",
	params: {},
	output: Schema.Struct({ worlds: Schema.Array(ShownWorld) }),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("world_list")(function* (_input, ctx) {
		return { worlds: (yield* readWorlds(ctx)).map(shown) };
	}),
	render: (o) =>
		o.worlds.length === 0
			? `No worlds yet. Add one with world add --name <name> --style <text>, or from an example: world add --from-example ${WORLD_EXAMPLE_NAMES[0] ?? "<example>"} --name <name>.`
			: o.worlds.map(describe).join("\n"),
});

export const worldShow = defineOperation({
	name: "world_show",
	description: "Show one world: its style, avoid list, model, test scenes and picture files.",
	params: { name: p.string("The world, as world list names it") },
	output: Schema.Struct({ world: ShownWorld }),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("world_show")(function* (input, ctx) {
		return { world: shown(yield* readWorld(ctx, yield* checkName(input.name))) };
	}),
	render: (o) => describe(o.world),
});

export const worldCheck = defineOperation({
	name: "world_check",
	description:
		"Check every world's file, or one: a key no field takes, an empty style, too many scenes, a model the provider doesn't offer. Fails naming each problem. Also warns, without failing, about style wording image models handle badly (quality tags, \"no …\" phrases) and an avoid list its model won't be sent.",
	params: { name: p.optional(p.string("Only this world")) },
	output: Schema.Struct({
		worlds: Schema.Array(Schema.String),
		/** What to change in them, though they can be used. */
		warnings: Schema.Array(Schema.String),
	}),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("world_check")(function* (input, ctx) {
		const entries =
			input.name === undefined
				? yield* readWorlds(ctx)
				: [yield* readWorld(ctx, yield* checkName(input.name))];
		const problems = (yield* Effect.forEach(entries, (entry) => problemsOf(ctx, entry))).flat();
		if (problems.length > 0) {
			return yield* failWithProblems(
				`Some worlds can't be used:\n${problemLines(problems)}`,
				"Fix each file it names, then check again: world show prints one world's fields.",
				problems,
			);
		}
		const warnings = yield* Effect.forEach(entries, (entry) =>
			worldWarnings(ctx, entry.name, entry.world),
		);
		return { worlds: entries.map((entry) => entry.name), warnings: warnings.flat() };
	}),
	render: (o) =>
		o.worlds.length === 0
			? "No worlds to check."
			: `Every world can be used: ${o.worlds.join(", ")}.${warningLines(o.warnings)}`,
});

/** Every world's problems, for doctor: never fails, so doctor still shows the rest. */
export const worldProblems = (ctx: Context) =>
	Effect.gen(function* () {
		const entries = yield* readWorlds(ctx);
		const problems = (yield* Effect.forEach(entries, (entry) =>
			problemsOf(ctx, entry, { modelsRequired: false }),
		)).flat();
		const names = yield* worldNames(ctx);
		const missingDefault =
			ctx.brand.defaultWorld !== undefined && !names.includes(ctx.brand.defaultWorld)
				? [
						{
							where: "brand.json",
							what: `defaultWorld ${ctx.brand.defaultWorld} has no file in ${worldsFolder(ctx)}`,
						},
					]
				: [];
		return [...problems, ...missingDefault];
	});
