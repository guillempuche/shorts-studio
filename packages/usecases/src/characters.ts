// The characters in the data folder's `characters/<name>/`: a few JPEG reference pictures each,
// named by the start of their hash, so the same picture added twice is one file and a run can find
// an approved picture by its hash. A picture's hash is always read from its bytes, never trusted
// from its name, so a file edited by hand doesn't pass for the one the user approved.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import {
	approvedPicturesOf,
	CharacterName,
	type Reference,
} from "@shorts-studio/domain/characters";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { namedCharacters, type Post } from "@shorts-studio/domain/post";
import { Effect, Schema } from "effect";
import type { Context } from "./context.ts";
import { fileStep, hashBytes } from "./files.ts";
import { userStep } from "./steps.ts";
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
}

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

/** Every character with at least one picture, by name. Folders that aren't a name are left out. */
export const readCharacters = Effect.fn("characters.read")(function* (ctx: Context) {
	const folder = charactersFolder(ctx);
	const names = yield* entriesOf(folder, (path) => statSync(path).isDirectory());
	const characters = yield* Effect.forEach(names.filter(isCharacterName), (name) =>
		Effect.map(picturesOf(ctx, name), (pictures): Character => ({ name, pictures })),
	);
	return characters.filter((character) => character.pictures.length > 0);
});

/**
 * Each picture's bytes, in `references`' order, read once and checked against the hash the user
 * approved, so what's sent is exactly what they approved. A picture that's gone or was changed by
 * hand fails before anything is reserved: approving again records the pictures as they are now.
 */
export const approvedPictureBytes = (
	ctx: Context,
	slug: string,
	references: ReadonlyArray<Reference>,
): Effect.Effect<ReadonlyArray<Uint8Array>, ShortsError> =>
	Effect.forEach(references, (reference) =>
		Effect.suspend(() => {
			const file = pictureFile(ctx, reference);
			const bytes = readIfThere(file);
			return bytes !== undefined && hashBytes(bytes) === reference.hash
				? Effect.succeed(bytes)
				: Effect.fail(pictureChanged(slug, reference, file, bytes === undefined));
		}),
	);

/** Where a reference's picture is kept: in its character's folder or its world's. */
export const pictureFile = (ctx: Context, reference: Reference): string =>
	join(
		"character" in reference
			? characterFolder(ctx, reference.character)
			: worldPicturesFolder(ctx, reference.world),
		pictureFileName(reference.hash),
	);

/** A file's bytes, or undefined when it can't be read: for a run, both mean it isn't the picture. */
const readIfThere = (file: string): Uint8Array | undefined => {
	try {
		return new Uint8Array(readFileSync(file));
	} catch {
		return undefined;
	}
};

const pictureChanged = (slug: string, reference: Reference, file: string, gone: boolean) => {
	// A world's name reads as "the world dusk", capitalised only where it starts the sentence.
	const [owner, listCommand] =
		"character" in reference
			? [reference.character, "character list"]
			: [`the world ${reference.world}`, `world show --name ${reference.world}`];
	const sentenceOwner = owner.charAt(0).toUpperCase() + owner.slice(1);
	return fail(
		"needs-approval",
		`${sentenceOwner}'s picture ${file}, which the user approved for ${slug}, ${gone ? "is gone" : "was changed since"}, so nothing was spent.`,
		`Ask the user to look at ${owner}'s pictures (${listCommand}) and approve again in their own terminal: script approve --post ${slug}`,
		[userStep(`script approve --post ${slug}`, "the user's decision, in their own terminal")],
	);
};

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
