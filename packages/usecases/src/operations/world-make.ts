// `world from` and `world import`: worlds made from what the user already has. A kept image gives
// its style, its model and, where that model takes references, itself as a picture; a notes table
// gives several worlds at once, all or none.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { attemptsOf } from "@shorts-studio/domain/attempts";
import { fail, issueLine } from "@shorts-studio/domain/errors";
import { WorldName } from "@shorts-studio/domain/manifest/world";
import { decodeWorld, type World } from "@shorts-studio/domain/manifest/world-file";
import { MAX_PICTURES_PER_WORLD } from "@shorts-studio/domain/world";
import { Effect, Result, Schema } from "effect";
import type { Context } from "../context.ts";
import { ensureDir, readText, writeFileAtomic } from "../files.ts";
import { readHistory } from "../history.ts";
import { ImageMaker } from "../images/ports.ts";
import { inputFile, RELATIVE_PATH } from "../inputs.ts";
import { lockBusy, withLock } from "../lock.ts";
import { modelNameFor, modelsFor } from "../models.ts";
import { defineOperation, p } from "../operation.ts";
import { postDir, readPost } from "../post-store.ts";
import { worldFile, worldPicturesFolder, worldsFolder } from "../world-files.ts";
import { keepPictures } from "./character.ts";

const isWorldName = Schema.is(WorldName);

/** Refuses a name that can't be a file's, and one that's taken: `world add` changes a world. */
const newWorldName = (ctx: Context, name: string) =>
	Effect.gen(function* () {
		if (!isWorldName(name)) {
			return yield* fail(
				"usage",
				`"${name}" can't name a world: use lowercase letters, digits and dashes.`,
				"Pick a name such as soft-daylight or dream.",
			);
		}
		if (existsSync(worldFile(ctx, name))) {
			return yield* fail(
				"conflict",
				`There's already a world called ${name}, so nothing was made.`,
				`Pick another name, or change it with world add --name ${name}.`,
			);
		}
		return name;
	});

/** A world as written to its file. */
const worldText = (world: World): string => `${JSON.stringify(world, null, "\t")}\n`;

/**
 * The world's own style in an attempt's recorded style, which `styleOf` writes as the world's,
 * then ", ", then the brand's. The brand's style is its house rules, not the look, so it's cut off.
 * A brand style changed since the attempt doesn't match, so it stays in.
 */
const worldStyleIn = (ctx: Context, recorded: string | undefined): string | undefined => {
	const brandStyle = ctx.brand.imagePrompt?.suffix?.trim();
	if (recorded === undefined || recorded === "") return undefined;
	if (brandStyle === undefined || brandStyle === "") return recorded;
	if (recorded === brandStyle) return undefined;
	const brandSuffix = `, ${brandStyle}`;
	return recorded.endsWith(brandSuffix) ? recorded.slice(0, -brandSuffix.length) : recorded;
};

export const worldFrom = defineOperation({
	name: "world_from",
	description:
		"Make a world from a beat's current image: its world's style (style overrides it), its model (model overrides it) and, when that model takes reference pictures, the image itself as one. Spends nothing.",
	params: {
		post: p.string("Post slug"),
		beat: p.int("The beat whose current image the world is made from"),
		name: p.string("The new world's name: lowercase letters, digits and dashes"),
		style: p.optional(p.string("The world's style, in place of the one the image was made with")),
		model: p.optional(p.string("The world's model, in place of the one that made the image")),
	},
	output: Schema.Struct({
		name: Schema.String,
		file: Schema.String,
		world: Schema.Unknown,
		/** The image, kept as the world's reference picture. */
		picture: Schema.optionalKey(Schema.String),
		/** Why the image wasn't kept as a picture, and the models that take one. */
		pictureNote: Schema.optionalKey(Schema.String),
	}),
	surface: "cli-and-mcp",
	spends: false,
	// One post's beat makes one world: never a whole day's.
	perPost: ["beat", "name", "style", "model"],
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: false },
	run: Effect.fn("world_from")(function* (input, ctx) {
		const name = yield* newWorldName(ctx, input.name);
		const post = yield* readPost(ctx, input.post);
		const beat = post.beats?.items.find((b) => b.index === input.beat);
		const image = beat?.image;
		if (beat === undefined || image === undefined) {
			return yield* fail(
				"not-found",
				`Beat ${input.beat} of ${input.post} has no image to make a world from.`,
				`Make or pick its image first, or choose another beat: post history --post ${input.post}`,
			);
		}
		const imageAttempt = attemptsOf(yield* readHistory(ctx, input.post)).find(
			(attempt) => attempt.id === image.attempt,
		);
		const style = input.style?.trim() || worldStyleIn(ctx, imageAttempt?.style);
		if (style === undefined) {
			return yield* fail(
				"usage",
				`Beat ${input.beat}'s image was made with no style of its own, so the world has none to keep.`,
				`Give it one: world from --post ${input.post} --beat ${input.beat} --name ${name} --style "<the look>"`,
			);
		}
		const maker = yield* ImageMaker;
		// An image imported from an AI elsewhere names that app's model, which no provider here
		// offers: the world takes its look, and the model the settings choose.
		const madeElsewhere = image.source === "imported" && image.origin === "ai";
		const modelName =
			input.model?.trim() || (madeElsewhere ? modelNameFor(ctx, maker, "image") : image.model);
		const models = yield* modelsFor(ctx, maker, "image");
		const model = Object.hasOwn(models, modelName) ? models[modelName] : undefined;
		if (model === undefined) {
			return yield* fail(
				"usage",
				`${modelName} isn't an image model the provider offers, so nothing was made.`,
				"Pick one models list shows, with --model.",
			);
		}
		const read = decodeWorld({ style, model: modelName });
		if (Result.isFailure(read)) {
			return yield* fail(
				"usage",
				`The world ${name} can't be made: ${issueLine(read.failure)}.`,
				"Fix the style or the model and run it again.",
			);
		}
		yield* ensureDir(worldsFolder(ctx));
		return yield* withLock(
			join(worldsFolder(ctx), `${name}.lock`),
			"world from",
			lockBusy(`The world ${name}`),
			Effect.gen(function* () {
				// Again under the lock: another run may have made the world meanwhile.
				yield* newWorldName(ctx, name);
				const referenceModels = Object.entries(models).flatMap(([candidateName, candidate]) =>
					candidate.reference === undefined ? [] : [candidateName],
				);
				// The folder is made only for a picture kept, so a world without one leaves none.
				const folder = worldPicturesFolder(ctx, name);
				const kept =
					model.reference === undefined
						? undefined
						: yield* Effect.andThen(
								ensureDir(folder),
								keepPictures(folder, [join(postDir(ctx, input.post), image.file)], {
									name,
									kind: "world",
									max: MAX_PICTURES_PER_WORLD,
								}),
							);
				yield* writeFileAtomic(worldFile(ctx, name), worldText(read.success));
				const picture = kept?.pictures[0]?.file;
				return {
					name,
					file: worldFile(ctx, name),
					world: read.success,
					...(picture === undefined ? {} : { picture }),
					...(kept === undefined
						? {
								pictureNote: `${modelName} takes no reference pictures, so the image wasn't kept as one. Models that take them: ${referenceModels.join(", ") || "none in use"}; with one: world add --name ${name} --model <model> --refs <picture>.`,
							}
						: {}),
				};
			}),
			{ processStartedAt: ctx.processStartedAt, machine: ctx.machineId() },
		);
	}),
	render: (o) =>
		[
			`Made the world ${o.name} (${o.file}).`,
			...(o.picture === undefined ? [] : [`  picture: ${o.picture}`]),
			...(o.pictureNote === undefined ? [] : [`! ${o.pictureNote}`]),
		].join("\n"),
});

/** One table row's cells, trimmed, without the outer pipes. */
const cellsOf = (line: string): ReadonlyArray<string> =>
	line
		.trim()
		.replace(/^\|/u, "")
		.replace(/\|$/u, "")
		.split("|")
		.map((cell) => cell.trim());

/** The line of dashes under a Markdown table's header, e.g. `| --- | :---: |`. */
const isSeparator = (cells: ReadonlyArray<string>) =>
	cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/u.test(cell));

/** The first Markdown table in `text`: its header, lowercased, then its data rows' cells. */
const tableOf = (text: string) => {
	const lines = text.split(/\r?\n/u);
	const start = lines.findIndex((line) => line.trim().startsWith("|"));
	if (start === -1) return undefined;
	const rows: Array<ReadonlyArray<string>> = [];
	for (const line of lines.slice(start)) {
		if (!line.trim().startsWith("|")) break;
		rows.push(cellsOf(line));
	}
	const [header, separator, ...data] = rows;
	if (header === undefined || separator === undefined || !isSeparator(separator)) return undefined;
	return { header: header.map((cell) => cell.toLowerCase()), data };
};

const COLUMNS = ["name", "style", "avoid", "model"] as const;

export const worldImport = defineOperation({
	name: "world_import",
	description:
		"Make several worlds from a Markdown table with the columns name and style, and optionally avoid (comma-separated) and model. Every row is checked first: one bad row saves no world, and names the row. Spends nothing.",
	params: { file: p.string(`The Markdown file holding the table; ${RELATIVE_PATH}`) },
	output: Schema.Struct({ worlds: Schema.Array(Schema.String) }),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: false, destructive: false, idempotent: false, openWorld: false },
	run: Effect.fn("world_import")(function* (input, ctx) {
		const file = yield* inputFile(input.file, "Check the path and try again.");
		const table = tableOf(yield* readText(file, "Check the path and try again."));
		const columnOf = (column: (typeof COLUMNS)[number]) => table?.header.indexOf(column) ?? -1;
		if (table === undefined || columnOf("name") === -1 || columnOf("style") === -1) {
			return yield* fail(
				"usage",
				`${file} has no Markdown table with name and style columns, so no world was made.`,
				"Write a table such as: | name | style | avoid | model |, a line of dashes, then one world per row.",
			);
		}
		const unknownColumn = table.header.find(
			(cell) => !(COLUMNS as ReadonlyArray<string>).includes(cell),
		);
		if (unknownColumn !== undefined) {
			return yield* fail(
				"usage",
				`The table's column "${unknownColumn}" isn't one a world takes, so no world was made.`,
				`Use only the columns ${COLUMNS.join(", ")}.`,
			);
		}
		const models = yield* modelsFor(ctx, yield* ImageMaker, "image");
		const seen = new Set<string>();
		const worlds: Array<{ readonly name: WorldName; readonly world: World }> = [];
		for (const [i, cells] of table.data.entries()) {
			const row = i + 1;
			const cell = (column: (typeof COLUMNS)[number]) => {
				const at = columnOf(column);
				return at === -1 ? "" : (cells[at] ?? "");
			};
			const badRow = (why: string) =>
				fail(
					"usage",
					`Row ${row} of the table ${why}, so no world was made.`,
					`Fix row ${row} in ${file} and import it again.`,
				);
			const name = cell("name");
			if (!isWorldName(name))
				return yield* badRow(`names "${name}", which can't be a world's name`);
			if (seen.has(name)) return yield* badRow(`names ${name} a second time`);
			if (existsSync(worldFile(ctx, name)))
				return yield* badRow(`names ${name}, which is already a world (world add changes it)`);
			seen.add(name);
			const avoid = cell("avoid")
				.split(",")
				.map((item) => item.trim())
				.filter((item) => item !== "");
			const model = cell("model");
			if (model !== "" && !Object.hasOwn(models, model)) {
				return yield* badRow(`names the model ${model}, which the provider doesn't offer`);
			}
			const read = decodeWorld({
				style: cell("style"),
				...(avoid.length === 0 ? {} : { avoid }),
				...(model === "" ? {} : { model }),
			});
			if (Result.isFailure(read)) return yield* badRow(`isn't a world: ${issueLine(read.failure)}`);
			worlds.push({ name, world: read.success });
		}
		if (worlds.length === 0) {
			return yield* fail(
				"usage",
				`${file}'s table has no rows, so no world was made.`,
				"Add one world per row.",
			);
		}
		yield* ensureDir(worldsFolder(ctx));
		yield* Effect.forEach(worlds, ({ name, world }) =>
			writeFileAtomic(worldFile(ctx, name), worldText(world)),
		);
		return { worlds: worlds.map(({ name }) => name) };
	}),
	render: (o) =>
		`Made ${o.worlds.length} world${o.worlds.length === 1 ? "" : "s"}: ${o.worlds.join(", ")}.`,
});
