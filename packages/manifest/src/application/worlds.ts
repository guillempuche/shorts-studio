// The worlds in the data folder's `worlds/`: `<name>.json` for the look, and `<name>/` for its
// reference pictures, kept like a character's (named by their hash, hashed from their bytes).
// Read on every call, so a world added or edited while an MCP server runs is used at once.

import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import type { NextStep } from "@shorts-studio/kernel";
import {
	agentStep,
	closest,
	fail,
	fileStep,
	issueLine,
	type ShortsError,
	unknownKeyLine,
	unknownKeysIn,
	userStep,
} from "@shorts-studio/kernel";
import { Effect, Result, Schema } from "effect";
import { type Post, worldsInUse } from "../domain/post.ts";
import { WorldName } from "../domain/world.ts";
import {
	decodeWorld,
	type World,
	World as WorldSchema,
	worldTextOf,
} from "../domain/world-file.ts";
import { type CharacterPicture, entriesOf, pictureFileName, picturesIn } from "./characters.ts";
import type { Context } from "./context.ts";
import { askToApproveAgain } from "./user-decisions.ts";
import { worldFile, worldPicturesFolder, worldsFolder } from "./world-files.ts";

const isWorldName = Schema.is(WorldName);

/** A world as read from its file, with what's wrong in it. */
export interface WorldEntry {
	readonly name: WorldName;
	readonly file: string;
	/** Undefined when the file breaks the World schema: `problem` says how. */
	readonly world: World | undefined;
	readonly problem: string | undefined;
	/** Its reference pictures, in file name order. */
	readonly pictures: ReadonlyArray<CharacterPicture>;
}

/** The worlds' names, sorted: every `<name>.json` in `worlds/` whose name is a world's. */
export const worldNames = Effect.fn("worlds.names")(function* (ctx: Context) {
	const files = yield* entriesOf(
		worldsFolder(ctx),
		(path) => path.endsWith(".json") && statSync(path).isFile(),
	);
	return files.map((file) => basename(file, ".json")).filter(isWorldName);
});

const parseJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

/** The World with unknown keys ignored: what else is wrong, said beside the misspelt keys. */
const lenientWorld = Schema.decodeUnknownResult(WorldSchema, { errors: "all" });

/**
 * Why `json` isn't a world, or its World. A misspelt key is named with the field it most likely
 * meant, and what else is wrong is said beside it.
 */
const worldFromJson = (json: unknown): Result.Result<World, string> => {
	const strict = decodeWorld(json);
	if (Result.isSuccess(strict)) return Result.succeed(strict.success);
	const unknownKeys = unknownKeysIn(strict.failure.issue).map(unknownKeyLine);
	const lenient = lenientWorld(json);
	const otherIssues = Result.isFailure(lenient) ? [issueLine(lenient.failure)] : [];
	return Result.fail(
		unknownKeys.length === 0
			? issueLine(strict.failure)
			: [...unknownKeys, ...otherIssues].join(" "),
	);
};

/** Why a file's bytes aren't a world, or its World. */
export const worldFromBytes = (bytes: Uint8Array): Result.Result<World, string> => {
	const json = Result.flatMap(worldTextOf(bytes), (text) =>
		Result.mapError(parseJson(text), issueLine),
	);
	return Result.flatMap(json, worldFromJson);
};

/** A world's file as read, without its pictures: all the draft needs of it. */
export type WorldFileEntry = Omit<WorldEntry, "pictures">;

/**
 * One world's file, looked up in the list rather than by path, so `Dusk.json` on a
 * case-insensitive disk doesn't load as dusk. Fails `not-found` when there's no such world.
 */
export const readWorldFile = Effect.fn("worlds.readFile")(function* (
	ctx: Context,
	name: WorldName,
) {
	const names = yield* worldNames(ctx);
	if (!names.includes(name)) return yield* missingWorld(ctx, name, names);
	const file = worldFile(ctx, name);
	const bytes = yield* fileStep(
		() => readFileSync(file),
		`Check that ${file} is readable, then run it again.`,
	).pipe(
		Effect.mapError(({ message, fix }) =>
			fail("failed", message, fix, [
				worldFixStep({ why: "unopenable", name, file, problem: message }),
			]),
		),
	);
	const read = worldFromBytes(bytes);
	return {
		name,
		file,
		world: Result.isSuccess(read) ? read.success : undefined,
		problem: Result.isFailure(read) ? read.failure : undefined,
	} satisfies WorldFileEntry;
});

/**
 * A world a post uses that can't be read, and what's wrong: it has no file (`gone`), its file
 * isn't a world (`broken`), or it won't open (`unopenable`).
 */
export interface UnreadableWorld {
	readonly why: "gone" | "broken" | "unopenable";
	readonly name: WorldName;
	readonly file: string;
	readonly problem: string;
}

/** `problem` loses its full stop, since each message puts it inside a sentence of its own. */
export const brokenWorld = ({ name, file, problem }: WorldFileEntry): UnreadableWorld => ({
	why: "broken",
	name,
	file,
	problem: (problem ?? "its file is broken").replace(/\.$/u, ""),
});

/** A world's file, or why it can't be read, as a value to show rather than an error to stop on. */
const readableWorld = Effect.fn("worlds.readable")(function* (
	ctx: Context,
	name: WorldName,
): Effect.fn.Return<{ readonly name: WorldName; readonly world: World }, UnreadableWorld> {
	const file = worldFile(ctx, name);
	const entry = yield* readWorldFile(ctx, name).pipe(
		Effect.mapError(
			(error): UnreadableWorld => ({
				why: error.reason._tag === "NotFound" ? "gone" : "unopenable",
				name,
				file,
				problem: error.message,
			}),
		),
	);
	if (entry.world === undefined) return yield* Effect.fail(brokenWorld(entry));
	return { name, world: entry.world };
});

/**
 * The worlds `post`'s beats use: those that can be read, then those that can't. Never fails, so
 * `post show` always works.
 */
export const worldsInUseOf = (ctx: Context, post: Post) =>
	Effect.partition(worldsInUse(post), (name) => readableWorld(ctx, name));

/**
 * What to do about a world that can't be read, as its step's note: a broken one is the agent's to
 * repair once the user says yes, the others are the user's. `usedBy` names the beats that use it,
 * for a post's own steps.
 */
export const worldFixNote = (
	{ why, name, file, problem }: UnreadableWorld,
	usedBy?: string,
): string => {
	const world =
		usedBy === undefined ? `the world ${name}` : `the world ${name}, used by ${usedBy},`;
	switch (why) {
		case "gone":
			return `the user restores ${file}: ${world} is gone`;
		case "broken":
			return `${world} can't be used (${problem}). This saves nothing: tell the user what's wrong and what it would change, and save only after their yes. They can also correct ${file} by hand`;
		case "unopenable":
			return `the user makes ${file} readable: ${world} can't be opened`;
	}
};

/** The first step for a world that can't be read, in a post's steps and in every error alike. */
export const worldFixStep = (world: UnreadableWorld, note = worldFixNote(world)): NextStep =>
	world.why === "broken"
		? agentStep("world_add", { name: world.name, repair: "show" }, { note })
		: userStep(undefined, note);

/**
 * Makes a deleted world again under its name; `note` says where its style comes from. It stands in
 * for the user's step before it (`or`), restoring the file, unless it's the only step.
 */
export const worldRemakeStep = (
	name: WorldName,
	note = "if it was deleted, makes it again: with the style the user says or confirms, never one you invent, and its avoid list, model, draft hints and test scenes if it had them",
	or = true,
): NextStep => agentStep("world_add", { name, style: "<style>" }, { or, note });

/** One world with its reference pictures. Fails `not-found` when there's no such world. */
export const readWorld = Effect.fn("worlds.read")(function* (ctx: Context, name: WorldName) {
	const entry = yield* readWorldFile(ctx, name);
	const pictures = yield* picturesIn(worldPicturesFolder(ctx, name));
	return { ...entry, pictures } satisfies WorldEntry;
});

/** Every world, sorted by name, each with what's wrong in it. */
export const readWorlds = Effect.fn("worlds.readAll")(function* (ctx: Context) {
	const names = yield* worldNames(ctx);
	return yield* Effect.forEach(names, (name) => readWorld(ctx, name));
});

/** A world that can be used: one whose file is broken stops the run before anything is spent. */
export interface UsableWorld extends WorldEntry {
	readonly world: World;
}

/** Fails `usage` when `entry`'s file breaks the World schema: it can't be used until repaired. */
export const usableEntry = <E extends WorldFileEntry>(
	entry: E,
): Effect.Effect<E & { readonly world: World }, ShortsError> => {
	if (entry.world !== undefined) return Effect.succeed({ ...entry, world: entry.world });
	const broken = brokenWorld(entry);
	return Effect.fail(
		fail(
			"usage",
			`The world ${broken.name} can't be used: ${broken.problem}.`,
			`See what a repair would change with world add --name ${broken.name} --repair show, or correct ${broken.file} by hand; world check names what's wrong with every world.`,
			[worldFixStep(broken)],
		),
	);
};

/** One world, ready to use. Fails `usage` when its file breaks the World schema. */
export const usableWorld = Effect.fn("worlds.usable")(function* (ctx: Context, name: WorldName) {
	const entry = yield* readWorld(ctx, name);
	return (yield* usableEntry(entry)) satisfies UsableWorld;
});

/** A world a post or beat names whose file isn't there: only restoring it, or another, helps. */
const missingWorld = (
	ctx: Context,
	name: WorldName,
	names: ReadonlyArray<WorldName>,
): ShortsError => {
	const near = closest(name, names);
	const file = worldFile(ctx, name);
	const problem = `No world ${name}: ${file} doesn't exist.`;
	return fail(
		"not-found",
		problem,
		near === undefined
			? `Restore ${file}, or add it with world add --name ${name}.`
			: `Restore ${file}, or did you mean ${near}?`,
		[
			worldFixStep({ why: "gone", name, file, problem }),
			worldRemakeStep(name),
			agentStep("world_list", {}),
		],
	);
};

/**
 * A world a command is asked to use: refused with `usage`, saving nothing, when there's no such
 * world. `retry` is the same call with the closest name.
 */
export const knownWorld = Effect.fn("worlds.known")(function* (
	ctx: Context,
	name: string,
	retry: (closest: WorldName) => NextStep,
) {
	const names = yield* worldNames(ctx);
	const found = names.find((known) => known === name);
	if (found !== undefined) return found;
	const near = closest(name, names);
	return yield* fail(
		"usage",
		`No world is called "${name}" in ${worldsFolder(ctx)}.`,
		near !== undefined
			? `Did you mean ${near}?`
			: names.length === 0
				? "Add one with world add --name <name> --style <text>, or start from an example: world add --from-example <example> --name <name>."
				: `Use one of: ${names.join(", ")}.`,
		[
			...(near === undefined ? [] : [retry(near)]),
			agentStep("world_list", {}, { or: near !== undefined }),
		],
	);
});

/**
 * The worlds `post`'s beats use, by name, each ready to use. A world whose file is gone stops the
 * caller (`not-found`), as does a broken one.
 */
export const worldsOfPost = Effect.fn("worlds.ofPost")(function* (ctx: Context, post: Post) {
	const worlds = yield* Effect.forEach(worldsInUse(post), (name) => usableWorld(ctx, name));
	return new Map(worlds.map((world) => [world.name, world]));
});

/** A world's pictures against the ones the user approved for a post. */
interface PictureChanges {
	readonly added: ReadonlyArray<CharacterPicture>;
	/** The hashes of approved pictures that are no longer there. */
	readonly removed: ReadonlyArray<string>;
}

/**
 * How `world`'s pictures differ from the ones `post`'s approval recorded, or undefined when they
 * don't. A world's pictures go with every beat in it, so a new one counts too.
 */
export const worldPictureChanges = (
	post: Post,
	world: Pick<UsableWorld, "name" | "pictures">,
): PictureChanges | undefined => {
	// An own key only: a world called `constructor` would otherwise find the object's prototype.
	const approvedPictures = post.script?.approvedWorldPictures;
	const approved = new Set(
		approvedPictures !== undefined && Object.hasOwn(approvedPictures, world.name)
			? approvedPictures[world.name]
			: [],
	);
	const currentHashes = world.pictures.map((picture) => picture.hash);
	const added = world.pictures.filter((picture) => !approved.has(picture.hash));
	const removed = [...approved].filter((hash) => !currentHashes.includes(hash));
	return added.length === 0 && removed.length === 0 ? undefined : { added, removed };
};

/** A try in a world no beat is in: the approval covers only the post's own worlds' pictures. */
const worldNotInPost = (post: Post, name: WorldName) =>
	fail(
		"needs-approval",
		`No beat of ${post.slug} is in the world ${name}, so approving the script can't cover ${name}'s pictures, and nothing was spent.`,
		`Try a world with no pictures of its own, or, if the user wants a beat in ${name}, move it there; they approve the script after that.`,
		[
			agentStep(
				"beat_set",
				{ post: post.slug, beat: "<beat>", world: name },
				{
					note: `moves a beat to ${name}, if the user wants it there; they approve the script next`,
				},
			),
		],
	);

/**
 * Stops the run, before anything is reserved, when a world in use has pictures the user didn't
 * approve for the post: one added, changed or removed since.
 */
export const checkWorldPictures = Effect.fnUntraced(function* (
	ctx: Context,
	post: Post,
	worlds: ReadonlyMap<WorldName, UsableWorld>,
	names: ReadonlyArray<WorldName> = [...worlds.keys()],
) {
	for (const name of names) {
		const world = worlds.get(name);
		const changed = world === undefined ? undefined : worldPictureChanges(post, world);
		if (changed === undefined) continue;
		if (!worldsInUse(post).includes(name)) return yield* worldNotInPost(post, name);
		const changes = [
			...changed.added.map((picture) => `${picture.file} is new`),
			...changed.removed.map((hash) => `${pictureFileName(hash)} is gone`),
		].join(", ");
		const again = yield* askToApproveAgain(ctx, post, `look at them (world show --name ${name})`);
		return yield* fail(
			"needs-approval",
			`The world ${name}'s pictures changed since the user approved ${post.slug} (${changes}), so nothing was spent.`,
			again.fix,
			again.nextSteps,
		);
	}
});
