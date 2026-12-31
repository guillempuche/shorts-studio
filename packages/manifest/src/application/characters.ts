// The characters in the data folder's `characters/<name>/`: a few JPEG reference pictures each,
// named by the start of their hash, so the same picture added twice is one file and a run can find
// an approved picture by its hash. A picture's hash is always read from its bytes, never trusted
// from its name, so a file edited by hand doesn't pass for the one the user approved.

import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import {
	agentStep,
	fail,
	fileStep,
	hashBytes,
	type ShortsError,
	writeJsonFile,
} from "@shorts-studio/kernel";
import { Effect, Result, Schema } from "effect";
import { CharacterFile, decodeCharacterFile } from "../domain/character-file.ts";
import {
	approvedPicturesOf,
	CharacterName,
	type CharacterReference,
	type Reference,
	type WorldReference,
} from "../domain/characters.ts";
import { namedCharacters, type Post } from "../domain/post.ts";
import type { Context } from "./context.ts";
import { postDir } from "./post-store.ts";
import { askToApproveAgain, type PasskeyStatus } from "./user-decisions.ts";
import { worldPicturesFolder } from "./world-files.ts";

export const charactersFolder = (ctx: Context): string => join(ctx.paths.data, "characters");

export const characterFolder = (ctx: Context, name: string): string =>
	join(charactersFolder(ctx), name);

/** A picture's file name: the first 16 hex digits of its hash, as a JPEG. */
export const pictureFileName = (hash: string): string => `${hash.slice(0, 16)}.jpg`;

export interface CharacterPicture {
	/** Absolute. */
	readonly file: string;
	/** SHA-256 of its bytes. */
	readonly hash: string;
}

export interface Character {
	readonly name: string;
	/** In file name order. */
	readonly pictures: ReadonlyArray<CharacterPicture>;
	/** What never changes about it, from its `character.json`; none when it has no file. */
	readonly traits?: string | undefined;
	/** Why its `character.json` couldn't be read, when it couldn't. */
	readonly problem?: string | undefined;
}

/** `characters/<name>/character.json`, which holds the character's traits. */
export const characterFile = (ctx: Context, name: string): string =>
	join(characterFolder(ctx, name), "character.json");

/**
 * The character's traits, or undefined when it has no `character.json`. A file that isn't one
 * fails with `usage`, naming it, rather than sending a prompt without what the user wrote.
 */
export const traitsOf = Effect.fn("characters.traits")(function* (ctx: Context, name: string) {
	const file = characterFile(ctx, name);
	const text = yield* fileStep(() => {
		try {
			return readFileSync(file, "utf8");
		} catch (error) {
			if (isMissing(error)) return undefined;
			throw error;
		}
	}, READ_FIX(file));
	if (text === undefined) return undefined;
	const read = decodeCharacterFile(text);
	if (Result.isSuccess(read)) return read.success.traits;
	return yield* fail(
		"usage",
		`${file} isn't a character file: ${read.failure.message}`,
		`Fix it by hand, or set the traits again with character add --name ${name} --traits "…".`,
	);
});

/** Saves the character's traits in its `character.json`. The caller holds the character's lock. */
export const writeTraits = (ctx: Context, name: string, traits: string) =>
	writeJsonFile(characterFile(ctx, name), CharacterFile, { traits });

/** Removes the character's traits. The caller holds the character's lock. */
export const removeTraits = (ctx: Context, name: string) =>
	fileStep(
		() => rmSync(characterFile(ctx, name), { force: true }),
		`Check that ${characterFolder(ctx, name)} can be written, then run it again.`,
	);

/** Each named character's traits, for the characters that have some. */
export const traitsByName = Effect.fn("characters.traitsByName")(function* (
	ctx: Context,
	names: ReadonlyArray<string>,
) {
	const byName = new Map<string, string>();
	for (const name of new Set(names)) {
		const traits = yield* traitsOf(ctx, name);
		if (traits !== undefined) byName.set(name, traits);
	}
	return byName as ReadonlyMap<string, string>;
});

const isCharacterName = Schema.is(CharacterName);

const READ_FIX = (folder: string) => `Check that ${folder} is readable, then run it again.`;

const isMissing = (error: unknown): boolean =>
	(error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

/**
 * The entries of `folder` that pass `keep`, by name; none when the folder doesn't exist. An entry
 * gone between the listing and `keep`, such as a picture being renamed in, is left out.
 */
export const entriesOf = (folder: string, keep: (path: string) => boolean) =>
	fileStep(() => {
		const kept = (entry: string) => {
			try {
				return keep(join(folder, entry));
			} catch (error) {
				if (isMissing(error)) return false;
				throw error;
			}
		};
		try {
			return readdirSync(folder).filter(kept).sort();
		} catch (error) {
			if (isMissing(error)) return [];
			throw error;
		}
	}, READ_FIX(folder));

/** A kept picture's name: the start of its hash. A temporary file or one dropped in by hand isn't. */
const PICTURE_NAME = /^[0-9a-f]{16}\.jpg$/u;

/**
 * One character's pictures, hashed from their bytes; none when it has no folder. Only files named
 * by the start of their own hash count, since that name is how a run finds an approved picture: a
 * file renamed or edited by hand would be approved and then never found.
 */
export const picturesOf = (ctx: Context, name: string) => picturesIn(characterFolder(ctx, name));

/**
 * The kept pictures in `folder`, a character's or a world's, hashed from their bytes; none when
 * there's no folder.
 */
export const picturesIn = Effect.fn("pictures.in")(function* (folder: string) {
	const files = yield* entriesOf(
		folder,
		(path) => PICTURE_NAME.test(basename(path)) && statSync(path).isFile(),
	);
	const pictures = yield* Effect.forEach(files, (entry) => {
		const file = join(folder, entry);
		return fileStep(() => ({ file, hash: hashBytes(readFileSync(file)) }), READ_FIX(file));
	});
	return pictures.filter(({ file, hash }) => basename(file) === pictureFileName(hash));
});

/**
 * Every character with pictures or traits, by name. Folders that aren't a name are left out. A
 * broken `character.json` is named on its character, not failed on, so one file edited by hand
 * doesn't stop every other character from being listed or named.
 */
export const readCharacters = Effect.fn("characters.read")(function* (ctx: Context) {
	const folder = charactersFolder(ctx);
	const names = yield* entriesOf(folder, (path) => statSync(path).isDirectory());
	const characters = yield* Effect.forEach(names.filter(isCharacterName), (name) =>
		Effect.gen(function* () {
			const pictures = yield* picturesOf(ctx, name);
			const fromFile = yield* traitsOf(ctx, name).pipe(
				Effect.match({
					onFailure: (error) => ({ problem: error.message }),
					onSuccess: (traits) => (traits === undefined ? {} : { traits }),
				}),
			);
			const character: Character = { name, pictures, ...fromFile };
			return character;
		}),
	);
	return characters.filter(
		(character) =>
			character.pictures.length > 0 ||
			character.traits !== undefined ||
			character.problem !== undefined,
	);
});

/**
 * Each picture's bytes, in `references`' order, read once and checked against its hash, so what's
 * sent is exactly what was planned. An approved picture that's gone or was changed by hand fails
 * before anything is reserved: approving again records the pictures as they are now. The image
 * of the beat before isn't approved as a picture, so a new one there asks to plan again, not to
 * approve again.
 */
export const approvedPictureBytes = (
	ctx: Context,
	post: Post,
	references: ReadonlyArray<Reference>,
): Effect.Effect<ReadonlyArray<Uint8Array>, ShortsError, PasskeyStatus> =>
	Effect.forEach(references, (reference) =>
		Effect.suspend(() => {
			const file = pictureFile(ctx, post, reference);
			const bytes = file === undefined ? undefined : readIfThere(file);
			if (bytes !== undefined && hashBytes(bytes) === reference.hash) return Effect.succeed(bytes);
			return "beat" in reference
				? Effect.fail(beatImageChanged(post.slug, reference.beat))
				: pictureChanged(ctx, post, reference, file ?? "", bytes === undefined);
		}),
	);

/**
 * Where a reference's picture is kept: in its character's folder, its world's, or the post's for
 * the image of the beat before; undefined when that beat shows another image now.
 */
export const pictureFile = (ctx: Context, post: Post, reference: Reference): string | undefined => {
	if ("beat" in reference) {
		const image = post.beats?.items.find((beat) => beat.index === reference.beat)?.image;
		return image?.hash === reference.hash ? join(postDir(ctx, post.slug), image.file) : undefined;
	}
	return join(
		"character" in reference
			? characterFolder(ctx, reference.character)
			: worldPicturesFolder(ctx, reference.world),
		pictureFileName(reference.hash),
	);
};

const beatImageChanged = (slug: string, beat: number) =>
	fail(
		"stale",
		`Beat ${beat}'s image changed while the run was being planned, so nothing was spent for the beat after it.`,
		`Run the same command again: image generate --post ${slug} --dry-run`,
		[agentStep("image_generate", { post: slug, dryRun: true })],
	);

/** A file's bytes, or undefined when it can't be read: for a run, both mean it isn't the picture. */
const readIfThere = (file: string): Uint8Array | undefined => {
	try {
		return new Uint8Array(readFileSync(file));
	} catch {
		return undefined;
	}
};

/**
 * Whose picture `reference` is, and how the user approves `post` again, with that owner's pictures
 * as they are now.
 */
export const askToApprovePictures = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	reference: CharacterReference | WorldReference,
) {
	// A world's name reads as "the world dusk", capitalised only where it starts the sentence.
	const [owner, listCommand] =
		"character" in reference
			? [reference.character, "character list"]
			: [`the world ${reference.world}`, `world show --name ${reference.world}`];
	return {
		owner,
		...(yield* askToApproveAgain(ctx, post, `look at ${owner}'s pictures (${listCommand})`)),
	};
});

const pictureChanged = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	reference: CharacterReference | WorldReference,
	file: string,
	gone: boolean,
) {
	const { owner, ...again } = yield* askToApprovePictures(ctx, post, reference);
	const sentenceOwner = owner.charAt(0).toUpperCase() + owner.slice(1);
	return yield* fail(
		"needs-approval",
		`${sentenceOwner}'s picture ${file}, which the user approved for ${post.slug}, ${gone ? "is gone" : "was changed since"}, so nothing was spent.`,
		again.fix,
		again.nextSteps,
	);
});

/** A character a post's beats name, and how its pictures stand against the post's approval. */
export interface CharacterState {
	readonly name: string;
	readonly beats: ReadonlyArray<number>;
	/** The pictures the post sends: the approved ones once approved, else the ones there now. */
	readonly pictures: ReadonlyArray<string>;
	/** Pictures added since the approval: approving again sends them too. */
	readonly added: number;
	/** Approved pictures that are gone or changed: the post needs approving again. */
	readonly gone: number;
}

/** Each character `post`'s beats name, with the pictures it sends and what changed since approval. */
export const characterStates = Effect.fn("characters.states")(function* (ctx: Context, post: Post) {
	const beats = post.beats?.items ?? [];
	return yield* Effect.forEach(namedCharacters(post), (name) =>
		Effect.map(picturesOf(ctx, name), (picturesNow): CharacterState => {
			const approved = approvedPicturesOf(post.script?.approvedPictures, name);
			const hashesNow = picturesNow.map((picture) => picture.hash);
			return {
				name,
				beats: beats.filter((beat) => beat.characters?.includes(name)).map((beat) => beat.index),
				pictures:
					approved === undefined
						? picturesNow.map((picture) => picture.file)
						: approved.map((hash) => join(characterFolder(ctx, name), pictureFileName(hash))),
				added:
					approved === undefined ? 0 : hashesNow.filter((hash) => !approved.includes(hash)).length,
				gone:
					approved === undefined ? 0 : approved.filter((hash) => !hashesNow.includes(hash)).length,
			};
		}),
	);
});
