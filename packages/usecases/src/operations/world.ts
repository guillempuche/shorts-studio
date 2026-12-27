// `world add`, `world list`, `world show` and `world check`: the named looks in the data folder's
// `worlds/`. Making or editing a world spends nothing and changes no approval: a post sends a
// world's pictures only once the user approves them for it, so agents may do it over MCP.

import { existsSync, readFileSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { Glow, Grade, Grain } from "@shorts-studio/domain/manifest/looks";
import { WorldName } from "@shorts-studio/domain/manifest/world";
import {
	DraftHints,
	decodeWorld,
	MAX_SCENES_PER_WORLD,
	type World,
} from "@shorts-studio/domain/manifest/world-file";
import { Cut, MOTION_SPEED } from "@shorts-studio/domain/manifest/world-motion";
import { promptWarnings } from "@shorts-studio/domain/prompt-checks";
import { MAX_PICTURES_PER_WORLD } from "@shorts-studio/domain/world";
import { repairWorldFile, type WorldRepair } from "@shorts-studio/domain/world-repair";
import {
	agentStep,
	definedArgs,
	ensureDir,
	fail,
	failWithProblems,
	fileStep,
	hashBytes,
	hashOf,
	issueLine,
	lockBusy,
	type NextStep,
	type Problem,
	problemLines,
	RELATIVE_PATH,
	type ShortsError,
	withLock,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import { Effect, Equal, Result, Schema } from "effect";
import { picturesIn } from "../characters.ts";
import type { Context } from "../context.ts";
import { avoidRouteOf } from "../image-look.ts";
import { ImageMaker } from "../images/ports.ts";
import { modelNameFor, modelsFor } from "../models.ts";
import { defineOperation, p } from "../operation.ts";
import { WORLD_EXAMPLE_NAMES, WORLD_EXAMPLES, type WorldExample } from "../world-examples.ts";
import { brokenWorldFile, worldFile, worldPicturesFolder, worldsFolder } from "../world-files.ts";
import {
	brokenWorld,
	readWorld,
	readWorlds,
	type WorldEntry,
	worldFixStep,
	worldFromBytes,
	worldNames,
	worldRemakeStep,
} from "../worlds.ts";
import { keepPictures, picturesAsked } from "./character.ts";
import { NextFields, nextFields } from "./post.ts";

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

const shownFields = ({ style, avoid, model, scenes, draft }: Partial<World>) => ({
	...(style === undefined ? {} : { style }),
	...(avoid === undefined ? {} : { avoid }),
	...(model === undefined ? {} : { model }),
	...(scenes === undefined ? {} : { scenes }),
	...(draft === undefined ? {} : { draft }),
});

/** The world as returned; a broken file has only its name, file, pictures and problem. */
const shown = (entry: WorldEntry): ShownWorld => ({
	name: entry.name,
	file: entry.file,
	...(entry.world === undefined ? {} : shownFields(entry.world)),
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

const Repair = Schema.Struct({
	/** False after `show`, and when there was nothing to repair. */
	saved: Schema.Boolean,
	/** After `show`, once nothing is missing: names the world shown, the only one `save` writes. */
	repairHash: Schema.optionalKey(Schema.String),
	/** What's renamed or dropped, one line each; empty when the file was fine. */
	changes: Schema.Array(Schema.String),
	/** What it means for posts in this world: their images, approvals, drafts and covers. */
	effects: Schema.optionalKey(Schema.String),
	/** The file's text, when nothing in it could be kept: its fields can still be read out of it. */
	text: Schema.optionalKey(Schema.String),
	/** Where the broken file is kept. */
	copy: Schema.optionalKey(Schema.String),
});

export const worldAdd = defineOperation({
	name: "world_add",
	description: `Add a world, or change one: a named look for a post's pictures, kept in the data folder's worlds/<name>.json. Its style goes into every prompt in the world as a sentence, before the brand's own: describe the look concretely, in English (light, lens, film, palette), and say what the images show rather than what they don't. Its avoid list goes as the negative prompt where the model takes one, as a "Leave out:" sentence where it reads exclusions, and not at all to models that would draw what it names (warned about); its model is used when a run names none; its pictures (at most ${MAX_PICTURES_PER_WORLD}) go to models that take references, once the user approves them for a post. Its draft hints (motion speed, grade, grain, glow, cut) shape how its beats move, look and cut in the draft: changing one makes drafts in it out of date, never their images. A flag left out keeps the world's value. A broken file is refused unless repair is given: show saves nothing and says what a repair would keep, rename and drop, and what that changes elsewhere; tell the user in plain words, and make the call it names, with save, only after they say yes. Spends nothing.`,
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
		repair: p.optional(
			p.literals(
				["show", "save"],
				"For a broken file: show what a repair would change, saving nothing; save writes it, once the user said yes, and keeps the broken file beside it",
			),
		),
		repairHash: p.optional(
			p.string(
				"With repair save: the repairHash that show returned, so what's saved is what the user said yes to",
			),
		),
	},
	output: Schema.Struct({
		world: ShownWorld,
		/** The world didn't exist before. */
		created: Schema.Boolean,
		/** What to change in it, though it's saved. */
		warnings: Schema.Array(Schema.String),
		/** With `repair`: what it changes. */
		repair: Schema.optionalKey(Repair),
		/** After `show`: the call that saves the repair, or shows it again with what's missing. */
		next: Schema.optionalKey(NextFields.next),
		nextSteps: Schema.optionalKey(NextFields.nextSteps),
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
				const saved = yield* savedWorld(ctx, name);
				const repair = yield* repairOf(ctx, name, saved, input.repair !== undefined);
				const before = repair?.kept ?? (saved && Result.getOrUndefined(saved.read));
				const fields = changedFields(before, input);

				if (repair === undefined && input.repair !== undefined) {
					return yield* nothingToRepair(ctx, name, fields, sources);
				}
				if (repair !== undefined && saved !== undefined) {
					const repairHash = yield* hashOfRepair(saved.bytes, fields, sources);
					if (input.repair === "show") {
						return yield* shownRepair(ctx, name, repair, fields, sources, { ...input, repairHash });
					}
					yield* checkShown(name, repairHash, input);
				}

				const world = yield* checkedWorld(name, fields);
				const problems = yield* modelProblems(ctx, name, world);
				if (problems.length > 0) {
					return yield* failWithProblems(
						`The world ${name} wasn't saved:\n${problemLines(problems)}`,
						'Pick a model models list shows, or clear it with an empty one: --model "".',
						problems,
						// A repair goes back to `show`: the user hasn't seen it with another model.
						modelSteps(
							{ ...input, repair: repair && "show", repairHash: undefined },
							modelNote(problems),
						),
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
				// The broken file is safe before its place is taken.
				const copy =
					repair && saved ? brokenWorldFile(ctx, name, hashBytes(saved.bytes)) : undefined;
				if (saved !== undefined && copy !== undefined) yield* writeFileAtomic(copy, saved.bytes);
				yield* writeFileAtomic(worldFile(ctx, name), `${JSON.stringify(world, null, "\t")}\n`);
				return {
					world: shown(yield* readWorld(ctx, name)),
					created: saved === undefined,
					warnings: yield* worldWarnings(ctx, name, world),
					...(repair === undefined || copy === undefined
						? {}
						: {
								repair: {
									saved: true,
									changes: repair.changes,
									effects: repairEffects(input.refs),
									copy,
								},
							}),
				};
			}),
			{ processStartedAt: ctx.processStartedAt, machine: ctx.machineId() },
		);
	}),
	render: (o) => {
		const world = `${describe(o.world)}${warningLines(o.warnings)}`;
		if (o.repair === undefined) {
			return `${o.created ? "Added" : "Changed"} the world ${o.world.name} (${o.world.file}).\n${world}`;
		}
		const { saved, changes, effects, text, copy } = o.repair;
		if (changes.length === 0) {
			return `The world ${o.world.name} has nothing to repair, and nothing was saved.\n${world}`;
		}
		return [
			saved
				? `Repaired the world ${o.world.name} (${o.world.file}). The broken file is kept in ${copy}.`
				: `Nothing was saved. Repairing the world ${o.world.name} (${o.world.file}) would change this:`,
			...changes.map((change) => `- ${change}`),
			...(text === undefined ? [] : ["The file says:", text]),
			saved ? world : `It would then be:\n${world}`,
			...(effects === undefined ? [] : [effects]),
			...(o.next === undefined ? [] : [`Next: ${o.next}`]),
		].join("\n");
	},
});

/** Removes `folder` when it's empty; anything in it, or an error, leaves it. */
const rmEmptyFolder = (folder: string) => {
	try {
		rmdirSync(folder);
	} catch {
		// Not empty, or already gone: either way, nothing to clean up.
	}
};

/** A world's file as saved now: its World, or what's wrong with it. */
interface SavedWorld {
	readonly bytes: Buffer;
	readonly read: Result.Result<World, string>;
}

/** The world's file as saved now, or undefined when there's none. One that won't open stops. */
const savedWorld = (ctx: Context, name: WorldName) =>
	Effect.gen(function* () {
		const file = worldFile(ctx, name);
		if (!existsSync(file)) return undefined;
		const bytes = yield* fileStep(() => readFileSync(file), `Check that ${file} is readable.`).pipe(
			Effect.mapError(({ message, fix }) =>
				fail("failed", message, fix, [
					worldFixStep({ why: "unopenable", name, file, problem: message }),
				]),
			),
		);
		return { bytes, read: worldFromBytes(bytes) } satisfies SavedWorld;
	});

/**
 * What a repair makes of the saved file, or undefined when nothing is wrong with it. A broken file
 * stops unless `asked`, so changing one field never rewrites the others unseen.
 */
const repairOf = (
	ctx: Context,
	name: WorldName,
	saved: SavedWorld | undefined,
	asked: boolean,
): Effect.Effect<WorldRepair | undefined, ShortsError> =>
	Effect.gen(function* () {
		const file = worldFile(ctx, name);
		if (saved === undefined) {
			if (!asked) return undefined;
			return yield* fail(
				"usage",
				`The world ${name} has no file to repair: ${file} doesn't exist.`,
				`Make it again with world add --name ${name} --style "<the look>", with the style the user says or confirms.`,
				[worldRemakeStep(name, undefined, false)],
			);
		}
		if (Result.isSuccess(saved.read)) return undefined;
		if (asked) return repairWorldFile(saved.bytes);
		return yield* fail(
			"usage",
			`The world ${name} has a broken file, so nothing was changed.`,
			`See what a repair would change with world add --name ${name} --repair show, or correct ${file} by hand.`,
			[worldFixStep(brokenWorld({ name, file, world: undefined, problem: saved.read.failure }))],
		);
	});

/** `--repair` on a world that's fine: the world as saved, whatever flags came along. */
const nothingToRepair = (
	ctx: Context,
	name: WorldName,
	fields: Readonly<Record<string, unknown>>,
	sources: ReadonlyArray<string>,
) =>
	Effect.gen(function* () {
		const entry = yield* readWorld(ctx, name);
		// The same `save` sent twice gives flags the world already has, so those aren't warned about.
		const asSaved = Equal.equals(fields, entry.world) && sources.length === 0;
		return {
			world: shown(entry),
			created: false,
			warnings: [
				...(yield* worldWarnings(ctx, name, entry.world)),
				...(asSaved
					? []
					: [
							"this call applied no flags, as there was nothing to repair. To change this world, run world add with them and without --repair.",
						]),
			],
			repair: { saved: false, changes: [] },
		};
	});

/**
 * Names what `show` shows: the file as read, the fields a repair would save, and the pictures it
 * would add. `save` writes nothing else, so a flag added after the user's yes is refused too.
 */
const hashOfRepair = (
	file: Uint8Array,
	fields: Readonly<Record<string, unknown>>,
	sources: ReadonlyArray<string>,
) =>
	Effect.forEach(sources, (source) =>
		fileStep(() => hashBytes(readFileSync(source)), `Check that ${source} is readable.`),
	).pipe(Effect.map((pictures) => hashOf(hashBytes(file), fields, pictures)));

/**
 * `--repair show`: the world as a repair would leave it, and the call that saves it. While its
 * style or a usable model is missing, the call shows it again with them, so the user always sees
 * the whole world before it's saved.
 */
const shownRepair = (
	ctx: Context,
	name: WorldName,
	repair: WorldRepair,
	fields: Readonly<Record<string, unknown>>,
	sources: ReadonlyArray<string>,
	{ repairHash, ...input }: RepairInput,
) =>
	Effect.gen(function* () {
		const hasStyle = fields["style"] !== undefined;
		// Without a style, a stand-in checks the other fields; it's never shown or saved.
		const world = yield* checkedWorld(name, hasStyle ? fields : { ...fields, style: "<style>" });
		const { style, ...others } = shownFields(world);
		const modelIssues = yield* modelProblems(ctx, name, world);
		const problems = [
			...(hasStyle ? [] : ["it has no style"]),
			...modelIssues.map(({ what }) => what),
		];
		const pictures = yield* picturesIn(worldPicturesFolder(ctx, name));
		if (pictures.length + sources.length > MAX_PICTURES_PER_WORLD) {
			return yield* fail(
				"usage",
				`${name} has ${pictures.length} reference pictures and keeps at most ${MAX_PICTURES_PER_WORLD}, so ${sources.length} more can't be added.`,
				"Pass fewer in --refs, or none: the repair keeps those it has.",
			);
		}

		const complete = problems.length === 0;
		const nextCall = {
			...input,
			...(hasStyle ? {} : { style: "<style>" }),
			repair: complete ? "save" : "show",
			...(complete ? { repairHash } : {}),
		} as const;
		const note = [
			complete
				? "only after the user's yes: tell them in plain words what's wrong and what changes"
				: "shows the whole repair, still saving nothing",
			...(hasStyle ? [] : [STYLE_NOTE]),
			...(repair.text === undefined ? [] : [complete ? MISSED_FIELD_NOTE : textNote(repair.text)]),
			...(modelIssues.length === 0 ? [] : [modelNote(modelIssues)]),
		].join("; ");
		return {
			world: {
				name,
				file: worldFile(ctx, name),
				...(hasStyle ? { style } : {}),
				...others,
				pictures: pictures.map(({ file, hash }) => ({ file, hash })),
				...(complete ? {} : { problem: problems.join("; ") }),
			},
			created: false,
			warnings: hasStyle ? yield* worldWarnings(ctx, name, world) : [],
			repair: {
				saved: false,
				...(complete && repairHash !== undefined ? { repairHash } : {}),
				changes: repair.changes,
				effects: repairEffects(input.refs),
				...(repair.text === undefined ? {} : { text: repair.text }),
			},
			...nextFields(
				modelIssues.length === 0 ? [repairStep(nextCall, note)] : modelSteps(nextCall, note),
			),
		};
	});

/** Where a missing style comes from. */
const STYLE_NOTE =
	"it needs a style: take it from what the user says, the file or post history, and let them confirm it";

/** The save takes no new flags, so a field still missing goes through `show` once more. */
const MISSED_FIELD_NOTE =
	"if the file's text has a field this world lacks, show it again with that field first";

/**
 * What the agent does with the text of a file nothing could be kept of. A \uFFFD in it stands for a
 * character that couldn't be read.
 */
const textNote = (text: string): string =>
	`nothing else of the old file is kept, so pass its other fields too, read from its text${text.includes("\uFFFD") ? ", and ask the user for each word with a \uFFFD in it" : ""}`;

/** What to do about a model the provider doesn't offer. */
const modelNote = (problems: ReadonlyArray<Problem>): string =>
	`${problems.map(({ what }) => what).join("; ")}: the user picks another, or pass an empty one to leave it out`;

/** `world add`'s flags while it repairs, as its steps repeat them. */
interface RepairInput extends WorldFlags {
	readonly name: string;
	readonly refs?: string | undefined;
	readonly repair?: "show" | "save" | undefined;
	readonly repairHash?: string | undefined;
}

/** The same call again. Every flag given goes along, so what's saved is what was shown. */
const repairStep = ({ scenes, ...flags }: RepairInput, note: string): NextStep =>
	agentStep(
		"world_add",
		definedArgs({
			...flags,
			scenes: scenes === undefined ? undefined : JSON.stringify(scenes),
		}),
		{ note },
	);

/** The same call with a model to fill in, after the list of those on offer. */
const modelSteps = (input: RepairInput, note: string): ReadonlyArray<NextStep> => [
	agentStep("models_list", {}, { note: "the image models to choose from" }),
	repairStep({ ...input, model: "<model>" }, note),
];

/**
 * Refuses to save a world other than the one `show` returned, named by `repairHash`: the user said
 * yes to that one.
 */
const checkShown = (name: WorldName, repairHash: string, input: RepairInput) =>
	Effect.gen(function* () {
		if (input.repairHash === repairHash) return;
		const [code, message] =
			input.repairHash === undefined
				? (["usage", `This repair of the world ${name} wasn't shown first`] as const)
				: ([
						"conflict",
						`This isn't the repair that was shown: the world ${name}'s file or the flags changed since`,
					] as const);
		return yield* fail(
			code,
			`${message}, so nothing was saved.`,
			`Show it with world add --name ${name} --repair show and the same flags, tell the user what it changes, and save it after their yes.`,
			[repairStep({ ...input, repair: "show", repairHash: undefined }, "shows it, saving nothing")],
		);
	});

/**
 * What a repair means for posts in the world. An image is judged by its prompt, seed, pictures and
 * its world's name, an approval by the world's name and pictures, and a draft or cover by the
 * world's draft hints, so a new style or avoid list makes nothing out of date.
 */
const repairEffects = (refs: string | undefined): string =>
	[
		refs === undefined
			? "Images already made stay, and no script needs approving again."
			: "The new reference pictures need the user's approval again on every post in this world, and its images may then be made and paid for again.",
		"A draft or cover made in this world needs making again, and the draft reviewing again, only if its draft hints aren't the ones it was made with. New images use the repaired style.",
	].join(" ");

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

/** The fields after the flags: a flag given beats the saved world, which beats the example. */
const changedFields = (
	before: Partial<World> | undefined,
	flags: WorldFlags,
): Record<string, unknown> => {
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
	return merged;
};

/** The World those fields make, or why they make none. */
const checkedWorld = (name: string, fields: Readonly<Record<string, unknown>>) =>
	Effect.gen(function* () {
		if (fields["style"] === undefined) {
			return yield* fail(
				"usage",
				`The world ${name} needs a style, so nothing was saved.`,
				`Pass --style "<the look, e.g. soft morning light>", or --from-example ${WORLD_EXAMPLE_NAMES.join("|")}.`,
			);
		}
		const read = decodeWorld(fields);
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
				"For a file it names, world add --name <name> --repair show says what a repair would change; or correct it by hand. Then check again.",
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
