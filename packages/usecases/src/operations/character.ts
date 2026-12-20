// `character add` and `character list`: the reference pictures that keep a person, mascot or
// product the same in every beat, in the data folder's `characters/<name>/`.
//
// Adding a picture spends nothing and changes no post: a post sends the pictures the user
// approved for it, so a new one goes out only once they approve that post again. That's why
// agents may add pictures over MCP, unlike fonts, which change every draft at once.

import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
	characterNameOf,
	MAX_PICTURES_PER_CHARACTER,
	REFERENCE_LONG_SIDE,
} from "@shorts-studio/domain/characters";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { MAX_TRAITS_CHARS } from "@shorts-studio/domain/manifest/character-file";
import { CharacterName } from "@shorts-studio/domain/manifest/characters";
import { Effect, Schema } from "effect";
import {
	characterFolder,
	charactersFolder,
	pictureFileName,
	picturesIn,
	readCharacters,
	removeTraits,
	traitsOf,
	writeTraits,
} from "../characters.ts";
import { ClipTools } from "../clip-tools.ts";
import { ensureDir, fileStep, hashBytes } from "../files.ts";
import { headOf, imageFormatOf } from "../image-format.ts";
import { inputFile, RELATIVE_PATH } from "../inputs.ts";
import { lockBusy, withLock } from "../lock.ts";
import { defineOperation, p } from "../operation.ts";

const isCharacterName = Schema.is(CharacterName);

/** Refuses a name that can't be a folder's, suggesting the one it most likely meant. */
const checkName = (name: string): Effect.Effect<string, ShortsError> => {
	if (isCharacterName(name)) return Effect.succeed(name);
	const suggestion = characterNameOf(name);
	return Effect.fail(
		fail(
			"usage",
			`"${name}" can't name a character: use lowercase letters, digits and dashes.`,
			suggestion === "" ? "Pick a name such as maria or red-robot." : `Use --name ${suggestion}`,
		),
	);
};

/** `--file a.jpg,b.png` as absolute paths, each checked to be a picture before anything's written. */
export const picturesAsked = (files: string) =>
	Effect.forEach(
		files
			.split(",")
			.map((file) => file.trim())
			.filter((file) => file !== ""),
		(path) =>
			Effect.gen(function* () {
				const file = yield* inputFile(path, "Check the path and try again.");
				const head = yield* fileStep(
					() => headOf(file),
					`Check that ${file} is readable, then run it again.`,
				);
				if (imageFormatOf(head) === undefined) {
					return yield* fail(
						"usage",
						`${file} isn't a JPEG, PNG or WebP picture, whatever its name says, so nothing was added.`,
						"Export it as JPEG, PNG or WebP, then add it again.",
					);
				}
				return file;
			}),
	);

/** A picture made ready in the character's folder under a temporary name, and what it hashes to. */
interface Prepared {
	readonly from: string;
	readonly temp: string;
	readonly hash: string;
}

/**
 * Each picture as it's kept (upright, JPEG, at most `REFERENCE_LONG_SIDE`, no metadata), under a
 * temporary name in `temps`, so the caller can clear whatever a failure part-way leaves.
 */
const prepare = (folder: string, sources: ReadonlyArray<string>, temps: Array<string>) =>
	Effect.forEach(sources, (from) =>
		Effect.gen(function* () {
			const temp = join(folder, `.adding-${randomUUID()}.jpg`);
			temps.push(temp);
			yield* ClipTools.use((tools) => tools.photo(from, temp, REFERENCE_LONG_SIDE));
			const hash = yield* fileStep(
				() => hashBytes(readFileSync(temp)),
				`Check that ${folder} is readable, then run it again.`,
			);
			return { from, temp, hash } satisfies Prepared;
		}),
	);

/** Each picture once, by hash, in the order given. */
const firstOfEach = (prepared: ReadonlyArray<Prepared>): ReadonlyArray<Prepared> =>
	prepared.filter(
		(picture, index) => prepared.findIndex((other) => other.hash === picture.hash) === index,
	);

/** Removes the temporary files left: all of them on a failure, the unused ones on success. */
const removeTemps = (temps: ReadonlyArray<string>) =>
	Effect.sync(() => {
		for (const temp of temps) rmSync(temp, { force: true });
	});

const AddedPicture = Schema.Struct({
	/** The file it was added from. */
	from: Schema.String,
	/** Where it's kept. */
	file: Schema.String,
	hash: Schema.String,
	/** The character already had this picture, so nothing changed. */
	alreadyThere: Schema.Boolean,
});

export const characterAdd = defineOperation({
	name: "character_add",
	description: `Add reference pictures of a person, mascot or product, so the beats that name it (beat set characters) show the same one, and set its traits: what never changes about it (age, hair, build, usual clothes), which every prompt that names it repeats, as image models' makers advise. Each picture is kept upright as a JPEG of at most ${REFERENCE_LONG_SIDE} px, without metadata, in the data folder's characters/<name>/; at most ${MAX_PICTURES_PER_CHARACTER} per character. Pass pictures, traits or both. A post sends only the pictures the user approved for it; new traits keep the approval and the images already made.`,
	params: {
		name: p.string("The character's name: lowercase letters, digits and dashes, e.g. maria"),
		file: p.optional(p.string(`Pictures, comma-separated: JPEG, PNG or WebP; ${RELATIVE_PATH}`)),
		traits: p.optional(
			p.string(
				`What never changes about it, in English, at most ${MAX_TRAITS_CHARS} characters, e.g. "woman in her 60s, short grey hair, green raincoat". Replaces the traits it had; "" removes them.`,
			),
		),
	},
	output: Schema.Struct({
		name: Schema.String,
		pictures: Schema.Array(AddedPicture),
		/** How many pictures the character has now. */
		total: Schema.Int,
		/** Its traits now, when it has some. */
		traits: Schema.optionalKey(Schema.String),
	}),
	surface: "cli-and-mcp",
	spends: false,
	// Adding the same pictures or traits again changes nothing.
	hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("character_add")(function* (input, ctx) {
		const name = yield* checkName(input.name);
		const sources = input.file === undefined ? [] : yield* picturesAsked(input.file);
		const traits = input.traits?.trim();
		if (traits !== undefined && traits.length > MAX_TRAITS_CHARS) {
			return yield* fail(
				"usage",
				`${name}'s traits are ${traits.length} characters; at most ${MAX_TRAITS_CHARS}, so nothing was saved.`,
				"Keep what never changes: age, hair, build, usual clothes.",
			);
		}
		if (sources.length === 0 && traits === undefined) {
			return yield* fail(
				"usage",
				"No picture or traits given.",
				'Pass --file <picture>[,<picture>…], --traits "…", or both.',
			);
		}
		const folder = characterFolder(ctx, name);
		yield* ensureDir(folder);
		return yield* withLock(
			join(charactersFolder(ctx), `${name}.lock`),
			"character add",
			lockBusy(`The character ${name}`),
			Effect.gen(function* () {
				const kept =
					sources.length === 0
						? { name, pictures: [], total: (yield* picturesIn(folder)).length }
						: yield* keepPictures(folder, sources, {
								name,
								kind: "character",
								max: MAX_PICTURES_PER_CHARACTER,
							});
				if (traits === "") yield* removeTraits(ctx, name);
				else if (traits !== undefined) yield* writeTraits(ctx, name, traits);
				// Read back, so traits given earlier show when only pictures were added.
				const savedTraits = yield* traitsOf(ctx, name);
				return { ...kept, ...(savedTraits === undefined ? {} : { traits: savedTraits }) };
			}),
			{ processStartedAt: ctx.processStartedAt, machine: ctx.machineId() },
		);
	}),
	render: (o) =>
		[
			...o.pictures.map((picture) =>
				picture.alreadyThere
					? `${picture.from}: ${o.name} has it already (${picture.file})`
					: `Added ${picture.from} as ${picture.file}`,
			),
			...(o.traits === undefined ? [] : [`Traits: ${o.traits}`]),
			o.total === 0
				? `${o.name} has no pictures yet: add some with character add --name ${o.name} --file <picture> before a beat names it.`
				: `${o.name} has ${o.total} picture${o.total === 1 ? "" : "s"}. A post that names ${o.name} sends them once the user approves it.`,
		].join("\n"),
});

/** Whose pictures a folder keeps, and how many it may: a character's or a world's. */
export interface PictureOwner {
	readonly name: string;
	readonly kind: "character" | "world";
	readonly max: number;
}

/**
 * Prepares every picture, refuses going over `owner.max`, then renames the new ones into
 * `folder`. The caller holds the owner's lock.
 */
export const keepPictures = (
	folder: string,
	sources: ReadonlyArray<string>,
	owner: PictureOwner,
) => {
	const { name, kind, max } = owner;
	const temps: Array<string> = [];
	return Effect.gen(function* () {
		const hashesBefore = new Set((yield* picturesIn(folder)).map((picture) => picture.hash));
		// The same picture passed twice is added, and reported, once.
		const prepared = firstOfEach(yield* prepare(folder, sources, temps));
		const fresh = prepared.filter((picture) => !hashesBefore.has(picture.hash));
		const total = hashesBefore.size + fresh.length;
		if (total > max) {
			return yield* fail(
				"usage",
				`${name} would have ${total} pictures; a ${kind} keeps at most ${max}, so nothing was added.`,
				`Pick the clearest ${max - hashesBefore.size}, or remove some from ${folder}.`,
			);
		}
		yield* fileStep(() => {
			for (const { temp, hash } of fresh) renameSync(temp, join(folder, pictureFileName(hash)));
		}, `Check that ${folder} can be written, then run it again.`);
		return {
			name,
			pictures: prepared.map((picture) => ({
				from: picture.from,
				file: join(folder, pictureFileName(picture.hash)),
				hash: picture.hash,
				alreadyThere: hashesBefore.has(picture.hash),
			})),
			total,
		};
	}).pipe(Effect.ensuring(removeTemps(temps)));
};

const ListedCharacter = Schema.Struct({
	name: Schema.String,
	pictures: Schema.Array(Schema.Struct({ file: Schema.String, hash: Schema.String })),
	/** What every prompt that names it repeats. */
	traits: Schema.optionalKey(Schema.String),
	/** Why its character.json couldn't be read: its traits aren't sent until it's fixed. */
	problem: Schema.optionalKey(Schema.String),
});

export const characterList = defineOperation({
	name: "character_list",
	description:
		"List the characters (people, mascots, products) in the data folder, each with its picture files, its traits, and what's wrong with a hand-edited character.json. A beat can name only a character with pictures.",
	params: {},
	output: Schema.Struct({ characters: Schema.Array(ListedCharacter) }),
	surface: "cli-and-mcp",
	spends: false,
	hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
	run: Effect.fn("character_list")(function* (_input, ctx) {
		const characters = yield* readCharacters(ctx);
		return {
			characters: characters.map(({ name, pictures, traits, problem }) => ({
				name,
				pictures: pictures.map(({ file, hash }) => ({ file, hash })),
				...(traits === undefined ? {} : { traits }),
				...(problem === undefined ? {} : { problem }),
			})),
		};
	}),
	render: (o) =>
		o.characters.length === 0
			? "No characters yet. Add one with character add --name <name> --file <picture>."
			: o.characters
					.map(({ name, pictures, traits, problem }) =>
						[
							`${name} (${pictures.length} picture${pictures.length === 1 ? "" : "s"})`,
							...(traits === undefined ? [] : [`  traits: ${traits}`]),
							...(problem === undefined ? [] : [`  problem: ${problem}`]),
							...pictures.map((picture) => `  ${picture.file}`),
						].join("\n"),
					)
					.join("\n"),
});
