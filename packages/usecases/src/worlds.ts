// The worlds in the data folder's `worlds/`: `<name>.json` for the look, and `<name>/` for its
// reference pictures, kept like a character's (named by their hash, hashed from their bytes).
// Read on every call, so a world added or edited while an MCP server runs is used at once.

import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";

import { closest } from "@shorts-studio/domain/closest";
import { fail, issueLine, type ShortsError } from "@shorts-studio/domain/errors";
import { WorldName } from "@shorts-studio/domain/manifest/world";
import {
	decodeWorld,
	type World,
	World as WorldSchema,
} from "@shorts-studio/domain/manifest/world-file";
import type { NextStep } from "@shorts-studio/domain/next-step";
import { type Post, worldsInUse } from "@shorts-studio/domain/post";
import { unknownKeyLine, unknownKeysIn } from "@shorts-studio/domain/unknown-keys";
import { Effect, Result, Schema } from "effect";
import { type CharacterPicture, entriesOf, pictureFileName, picturesIn } from "./characters.ts";
import type { Context } from "./context.ts";
import { fileStep } from "./files.ts";

import { agentStep, userStep } from "./steps.ts";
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
 * Why `text` isn't a world, or its World. A misspelt key is named with the field it most likely
 * meant, and what else is wrong is said beside it.
 */
const worldOf = (text: string): Result.Result<World, string> =>
	Result.flatMap(Result.mapError(parseJson(text), issueLine), (json) => {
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
	});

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
	const text = yield* fileStep(
		() => readFileSync(file, "utf8"),
		`Check that ${file} is readable, then run it again.`,
	);
	const read = worldOf(text);
	return {
		name,
		file,
		world: Result.isSuccess(read) ? read.success : undefined,
		problem: Result.isFailure(read) ? read.failure : undefined,
	} satisfies WorldFileEntry;
});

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

/** Fails `usage` when `entry`'s file breaks the World schema: it can't be used until fixed. */
export const usableEntry = <E extends WorldFileEntry>(
	entry: E,
): Effect.Effect<E & { readonly world: World }, ShortsError> =>
	entry.world === undefined
		? Effect.fail(
				fail(
					"usage",
					`The world ${entry.name} can't be used: ${entry.problem ?? "its file is broken"}.`,
					`Fix ${entry.file}; world check names what's wrong with every world.`,
					[agentStep("world_check", {})],
				),
			)
		: Effect.succeed({ ...entry, world: entry.world });

/** One world, ready to use. Fails `usage` when its file breaks the World schema. */
export const usableWorld = Effect.fn("worlds.usable")(function* (ctx: Context, name: WorldName) {
	const entry = yield* readWorld(ctx, name);
	return (yield* usableEntry(entry)) satisfies UsableWorld;
});

/** A world a post or beat names whose file isn't there: only restoring it, or another, helps. */
const missingWorld = (ctx: Context, name: string, names: ReadonlyArray<WorldName>): ShortsError => {
	const near = closest(name, names);
	return fail(
		"not-found",
		`No world ${name}: ${worldFile(ctx, name)} doesn't exist.`,
		near === undefined
			? `Restore ${worldFile(ctx, name)}, or add it with world add --name ${name}.`
			: `Restore ${worldFile(ctx, name)}, or did you mean ${near}?`,
		[userStep(undefined, `the user restores ${worldFile(ctx, name)}`), agentStep("world_list", {})],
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

/**
 * Stops the run, before anything is reserved, when a world in use has pictures the user didn't
 * approve for the post: one added, changed or removed since. A world's pictures go with every
 * beat in it, so a new one is never sent unseen.
 */
export const checkWorldPictures = (
	post: Post,
	worlds: ReadonlyMap<WorldName, UsableWorld>,
	names: ReadonlyArray<WorldName> = [...worlds.keys()],
): Effect.Effect<void, ShortsError> => {
	for (const name of names) {
		const world = worlds.get(name);
		if (world === undefined) continue;
		// An own key only: a world called `constructor` would otherwise find the object's prototype.
		const approvedPictures = post.script?.approvedWorldPictures;
		const approved = new Set(
			approvedPictures !== undefined && Object.hasOwn(approvedPictures, name)
				? approvedPictures[name]
				: [],
		);
		const currentHashes = world.pictures.map((picture) => picture.hash);
		const added = world.pictures.filter((picture) => !approved.has(picture.hash));
		const removed = [...approved].filter((hash) => !currentHashes.includes(hash));
		if (added.length === 0 && removed.length === 0) continue;
		const changes = [
			...added.map((picture) => `${picture.file} is new`),
			...removed.map((hash) => `${pictureFileName(hash)} is gone`),
		].join(", ");
		return Effect.fail(
			fail(
				"needs-approval",
				`The world ${name}'s pictures changed since the user approved ${post.slug} (${changes}), so nothing was spent.`,
				`Ask the user to look at them (world show --name ${name}) and approve again in their own terminal: script approve --post ${post.slug}`,
				[
					userStep(
						`script approve --post ${post.slug}`,
						"the user's decision, in their own terminal",
					),
				],
			),
		);
	}
	return Effect.void;
};
