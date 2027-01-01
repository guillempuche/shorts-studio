// Reading and writing `post.json`.
//
// Writes go through `updatePost`. It takes the post's lock, reads post.json again, applies the
// change, adds one to the revision and writes the whole file back in one step. Long operations
// (image generation, rendering) don't hold the lock while they work. They save each finished
// piece with a short `updatePost`, so the agent and the user can work on the same post at once.

import { existsSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import {
	agentStep,
	allClosest,
	busyPost,
	ensureDir,
	fail,
	fileStep,
	readText,
	replaceTogether,
	type ShortsError,
	type StagedFile,
	type UnknownKey,
	unknownKeyLine,
	unknownKeysIn,
	userStep,
	withLock,
	writeFileAtomic,
} from "@shorts-studio/kernel";
import { Effect, Schema } from "effect";
import { MANIFEST_VERSION, Post, SCHEMA_URL, Slug } from "../domain/post.ts";
import type { Context, PostMemo } from "./context.ts";

const isSlug = Schema.is(Slug);

export const minePath = (ctx: Context): string => join(ctx.paths.posts, "mine");
export const postDir = (ctx: Context, slug: string): string => join(minePath(ctx), slug);
const manifestPath = (ctx: Context, slug: string): string => join(postDir(ctx, slug), "post.json");

/** Refuses a `slug` that can't name a new post's folder. For an existing post: `existingPost`. */
export const checkSlug = (slug: string): Effect.Effect<string, ShortsError> =>
	isSlug(slug)
		? Effect.succeed(slug)
		: Effect.fail(
				fail(
					"usage",
					`"${slug}" is not a valid post slug.`,
					"Use lowercase letters, digits and dashes, e.g. morning-routine.",
				),
			);

/** A slug that starts with its post's date, as `post create` makes them: 2026-11-04-morning. */
export const DATED = /^\d{4}-\d{2}-\d{2}-/;

/** Whether `slug` is a post's folder: one with a post.json in it. */
export const postExists = (ctx: Context, slug: string): boolean =>
	existsSync(manifestPath(ctx, slug));

/**
 * A valid slug whose post exists; checked before taking its lock, which needs the folder. What
 * isn't a slug, such as a path, is never looked up on disk.
 */
export const existingPost = (ctx: Context, slug: string): Effect.Effect<string, ShortsError> =>
	// Suspended so the disk is read when this runs: an earlier step may have just made the post.
	Effect.suspend(() =>
		isSlug(slug) && postExists(ctx, slug) ? Effect.succeed(slug) : notFound(ctx, slug),
	);

/**
 * The likely slug of a name written as people say it: "Grandma's Bakery" gives grandmas-bakery. Only
 * for guessing the post meant. Empty when the name has no letter or digit a slug takes.
 */
const slugGuessOf = (name: string): string =>
	name
		// Splits each accent from its letter, so "á" becomes "a" and not a dash.
		.normalize("NFKD")
		.replace(/[\p{M}'’‘ʼ`´]/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "")
		// The most characters `Slug` allows.
		.slice(0, 100);

/** `slug` without the date in front, if it has one: the name its post was made with. */
const undated = (slug: string): string => slug.replace(DATED, "");

/** Those of `slugs` that are `name` with a date in front, in the order given. */
const datedAs = (slugs: ReadonlyArray<string>, name: string): ReadonlyArray<string> =>
	slugs.filter((slug) => DATED.test(slug) && undated(slug) === name);

/** The day in front of `slug`, in milliseconds, if it has a real one. */
const dayOf = (slug: string): number | undefined => {
	const day = DATED.test(slug) ? Date.parse(slug.slice(0, 10)) : Number.NaN;
	return Number.isNaN(day) ? undefined : day;
};

/** The most posts a misspelt name suggests: a long numbered series would fill the answer. */
const MAX_GUESSES = 3;

/**
 * The posts whose name is the closest to a misspelt `slug`'s: nearest in days to its date if it
 * has one, else newest first; none when no name is close. Names are compared without their dates,
 * which would make any two posts look alike.
 */
const closestPosts = (slugs: ReadonlyArray<string>, slug: string): ReadonlyArray<string> => {
	const names = allClosest(undated(slug), slugs.map(undated));
	const posts = slugs.filter((other) => names.includes(undated(other)));

	const wantedDay = dayOf(slug);
	const daysAway = (post: string): number =>
		// A post without a date goes last; a number and not Infinity, so two of them compare as equal.
		wantedDay === undefined ? 0 : Math.abs((dayOf(post) ?? Number.MAX_SAFE_INTEGER) - wantedDay);
	return posts.toSorted((a, b) => daysAway(a) - daysAway(b)).slice(0, MAX_GUESSES);
};

/**
 * A post that isn't there. `post create` puts the date in front of a slug, so the fix names each
 * post that is the given slug with a date in front, newest first, with a `post_show` step each. With
 * none, or when what was given isn't a slug, it names the posts with the closest name, as guesses.
 * Their step is `post_show` too, not the call that failed: that one may change the post, and a guess
 * can be another real one.
 */
const notFound = Effect.fnUntraced(function* (ctx: Context, slug: string) {
	// A folder that can't be listed only loses the suggestion; the post is still not found.
	const slugs = yield* listSlugs(ctx).pipe(Effect.orElseSucceed(() => []));
	const message = `No post "${slug}" in ${minePath(ctx)}.`;

	const dated = isSlug(slug) ? datedAs(slugs, slug) : [];
	const isGuess = dated.length === 0;
	const meant = isGuess ? closestPosts(slugs, isSlug(slug) ? slug : slugGuessOf(slug)) : dated;
	if (meant.length === 0) {
		return yield* fail("not-found", message, "List posts with: post list", [
			agentStep("post_list", {}),
		]);
	}

	const fix =
		meant.length === 1
			? `Did you mean ${meant[0]}? Show it with: post show --post ${meant[0]}`
			: `Did you mean one of ${meant.join(", ")}? Show one with: post show --post <slug>`;
	const note = isGuess
		? { note: "a guess from the name: check it's the post meant before changing it" }
		: {};
	return yield* fail("not-found", message, fix, [
		...meant.map((post, i) => agentStep("post_show", { post }, { or: i > 0, ...note })),
		...(isGuess ? [agentStep("post_list", {}, { or: true })] : []),
	]);
});

const decodePost = Schema.decodeUnknownEffect(Post, { errors: "all" });
// Fails on keys no field takes, where `decodePost` drops them; a post written by commands has none.
const decodeExactPost = Schema.decodeUnknownEffect(Post, {
	errors: "all",
	onExcessProperty: "error",
});

/**
 * The keys no field takes in each post as `readPost` read it, by the decoded object: a post
 * changed since is a new object, so a save of work done after the check isn't refused.
 */
const unknownKeysByPost = new WeakMap<Post, ReadonlyArray<UnknownKey>>();

/** The keys in `post`'s post.json that no field takes, as `readPost` found them. */
export const unknownKeysOf = (post: Post): ReadonlyArray<UnknownKey> =>
	unknownKeysByPost.get(post) ?? [];

const encodePost = Schema.encodeEffect(Schema.fromJsonString(Post, { space: 2 }));

/**
 * A post.json that can't be read: commands write it, so a hand edit broke it. Mending it, or
 * moving the post out of the way, is the user's: the agent doesn't edit post.json.
 */
const unreadable = (ctx: Context, message: string, mend: string) => {
	const fix = `Ask the user to ${mend}, or to move the post's folder out of ${minePath(ctx)}. Commands write this file; a hand edit broke it.`;
	return fail("failed", message, fix, [
		userStep(undefined, `the user's: ${mend}, or move the post's folder out of ${minePath(ctx)}`),
	]);
};

/**
 * A post's post.json. Keys no field takes don't fail the read: they're left out of the post and
 * kept for `unknownKeysOf`, so a command that would write can refuse (`refuseUnknownKeys`).
 */
export const readPost = Effect.fn("readPost")(function* (ctx: Context, slug: string) {
	const memo = ctx.postMemo;
	if (memo === undefined) return yield* readPostFile(ctx, slug);
	// A post that's gone or can't be read leaves the memo, which keeps only posts that read.
	return yield* readPostFile(ctx, slug, memo).pipe(
		Effect.tapError(() => Effect.sync(() => memo.delete(manifestPath(ctx, slug)))),
	);
});

const readPostFile = Effect.fnUntraced(function* (ctx: Context, slug: string, memo?: PostMemo) {
	const file = manifestPath(ctx, yield* existingPost(ctx, slug));
	const text = yield* readText(file, "List posts with: post list");
	if (memo === undefined) return yield* decodePostText(ctx, file, text);
	// The text, not the file's times: a same-size edit in place can keep them on a coarse clock.
	const kept = memo.get(file);
	if (kept !== undefined && kept.text === text) return kept.post;
	// Every reader of the memo gets this same post, so none may change it for the others.
	const post = deepFreeze(yield* decodePostText(ctx, file, text));
	memo.set(file, { text, post });
	return post;
});

/** Freezes `value` and everything in it. */
const deepFreeze = <A>(value: A): A => {
	if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const child of Object.values(value)) deepFreeze(child);
	}
	return value;
};

/** The post in `file`'s `text`; a failure names the file and how to mend it. */
const decodePostText = (ctx: Context, file: string, text: string) =>
	Effect.gen(function* () {
		const json = yield* Effect.try({
			try: (): unknown => JSON.parse(text),
			catch: (error) =>
				unreadable(
					ctx,
					`${file} isn't JSON: ${error instanceof Error ? error.message : String(error)}`,
					"restore it from a backup or version control",
				),
		});
		// The exact decode first, so a post written by commands is decoded once, as `post list` needs.
		return yield* decodeExactPost(json).pipe(
			Effect.catch((exactError) =>
				decodePost(json).pipe(
					// It read without its unknown keys, so they're all that failed the exact decode.
					Effect.tap((post) =>
						Effect.sync(() => unknownKeysByPost.set(post, unknownKeysIn(exactError.issue))),
					),
					Effect.mapError((error) =>
						unreadable(
							ctx,
							`${file} is not a valid post file:\n${error.message}`,
							"fix the fields named in the message, or undo the hand edit",
						),
					),
				),
			),
		);
	});

const writePost = (ctx: Context, slug: string, post: Post): Effect.Effect<void, ShortsError> =>
	encodePost({ ...post, $schema: SCHEMA_URL }).pipe(
		Effect.mapError((error) =>
			fail(
				"failed",
				`Can't turn the post into JSON: ${error.message}`,
				"This is a bug: please report it.",
			),
		),
		Effect.flatMap((json) => writeFileAtomic(manifestPath(ctx, slug), `${json}\n`)),
	);

export const createPost = Effect.fn("createPost")(function* (
	ctx: Context,
	post: Omit<Post, "revision" | "manifestVersion">,
) {
	yield* checkSlug(post.slug);
	const dir = postDir(ctx, post.slug);
	if (existsSync(join(dir, "post.json"))) {
		return yield* fail(
			"conflict",
			`Post "${post.slug}" already exists.`,
			`Show it with: post show --post ${post.slug}`,
			[agentStep("post_show", { post: post.slug })],
		);
	}
	yield* ensureDir(dir);
	const created: Post = { ...post, manifestVersion: MANIFEST_VERSION, revision: 1 };
	yield* writePost(ctx, post.slug, created);
	return created;
});

/**
 * Runs `use` holding the post's lock, which every write of its post.json and history.jsonl takes.
 * Keep `use` quick: other commands on this post wait while it runs.
 */
export const withPostLock = <A, E, R>(
	ctx: Context,
	slug: string,
	command: string,
	use: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ShortsError, R> =>
	existingPost(ctx, slug).pipe(
		Effect.andThen(withPostFileLock(ctx, slug, "post.json.lock", command, use)),
	);

/** The lock files a post's commands take, in the order they're taken: images, then post.json. */
export const POST_LOCK_FILES = ["images.lock", "post.json.lock"] as const;

/**
 * Runs `use` holding the post's lock file `name`, or right away when this run already holds it
 * (`Context.heldLocks`): the review page's apply holds a batch's posts while their commands run.
 */
export const withPostFileLock = <A, E, R>(
	ctx: Context,
	slug: string,
	name: (typeof POST_LOCK_FILES)[number],
	command: string,
	use: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ShortsError, R> => {
	const file = join(postDir(ctx, slug), name);
	return ctx.heldLocks?.has(file) === true
		? use
		: withLock(file, command, busyPost(slug), use, {
				processStartedAt: ctx.processStartedAt,
				machine: ctx.machineId(),
			});
};

/**
 * Applies `change` to the latest post.json while holding the post's lock. Keep `change` quick:
 * other commands on this post wait while it runs. It may add history lines too: they're written
 * under the same lock, before the post.
 *
 * `files` are the ones this change records, such as a new draft: they go into place with the post,
 * all or none, so post.json never describes another file than the one there.
 */
export const updatePost = <E, R = never>(
	ctx: Context,
	slug: string,
	command: string,
	change: (post: Post) => Effect.Effect<Post, E, R>,
	files: ReadonlyArray<StagedFile> = [],
): Effect.Effect<Post, E | ShortsError, R> =>
	withPostLock(
		ctx,
		slug,
		command,
		Effect.gen(function* () {
			const current = yield* readPost(ctx, slug);
			// Writes go to the folder the post was read from, and only while the file names that
			// folder: a copied folder must not change the original's post.
			if (current.slug !== slug) {
				const file = manifestPath(ctx, slug);
				return yield* fail(
					"failed",
					`${file} names the post "${current.slug}", but its folder is "${slug}".`,
					`Set "slug" to "${slug}" in ${file}, or rename the folder back.`,
				);
			}
			const next = yield* change(current);
			const written: Post = { ...next, revision: current.revision + 1 };
			yield* replaceTogether(files, writePost(ctx, slug, written));
			return written;
		}),
	);

/**
 * Fails when `post` has keys no field takes: a write would drop them, losing a hand edit. Renaming
 * or removing them is the user's, as the agent doesn't edit post.json. A newer shorts-studio may
 * have written a field this one doesn't know, so the fix also says to update.
 */
export const refuseUnknownKeys = (
	post: Post,
	command: string,
): Effect.Effect<void, ShortsError> => {
	const keys = unknownKeysOf(post);
	if (keys.length === 0) return Effect.void;
	const mend = unknownKeysFix(keys);
	return Effect.fail(
		fail(
			"failed",
			`${post.slug}'s post.json has ${keys.length === 1 ? "a key" : "keys"} no field takes, so ${command} didn't run; a write would drop ${keys.length === 1 ? "it" : "them"}:\n${keys.map((key) => `  ${unknownKeyLine(key)}`).join("\n")}`,
			`Ask the user to ${mend}.`,
			[userStep(undefined, `the user's: ${mend}`)],
		),
	);
};

/** What the user does about `keys`: the same words in the refusal and in `post show`'s next step. */
export const unknownKeysFix = (keys: ReadonlyArray<UnknownKey>): string =>
	`rename or remove ${keys.map((key) => key.path).join(", ")} in post.json, or, if a newer shorts-studio wrote ${keys.length === 1 ? "it" : "them"}, update this one`;

/**
 * Fails when `post` is archived, then when it has keys no field takes (`refuseUnknownKeys`): an
 * archived post no longer changes or spends, but for its numbers (`post stats`, which calls
 * `refuseUnknownKeys` alone). Commands call it right after their first read, before they reserve
 * or write anything. `updatePost` itself doesn't, so a command already running when the post was
 * archived still saves what it paid for.
 */
export const refuseArchived = (post: Post, command: string): Effect.Effect<void, ShortsError> =>
	post.archivedAt === undefined
		? refuseUnknownKeys(post, command)
		: Effect.fail(
				fail(
					"conflict",
					`${post.slug} is archived; it no longer changes, so ${command} didn't run.`,
					"An archived post can't be taken out of the archive. For new work, create a post: post create --post <slug>",
					[agentStep("post_create", { post: "<slug>" })],
				),
			);

/**
 * Every post, newest first, each named by its folder. The ones that can't be read are listed
 * apart, with their error: one damaged post.json mustn't hide the others.
 */
export const readPosts = Effect.fn("readPosts")(function* (ctx: Context) {
	const slugs = yield* listSlugs(ctx);
	yield* Effect.sync(() => forgetGonePosts(ctx, slugs));
	const [posts, unreadablePosts] = yield* Effect.partition(slugs, (slug) =>
		readPost(ctx, slug).pipe(
			Effect.map((post) => ({ slug, post })),
			Effect.mapError((error) => ({ slug, error })),
		),
	);
	return { posts, unreadable: unreadablePosts };
});

/**
 * Drops the memo's posts whose folders are gone: a page that shows a day or a stage reads only the
 * posts listed now, so nothing else would ever drop them.
 */
const forgetGonePosts = (ctx: Context, slugs: ReadonlyArray<string>) => {
	const memo = ctx.postMemo;
	if (memo === undefined) return;
	const listed = new Set(slugs.map((slug) => manifestPath(ctx, slug)));
	const mine = minePath(ctx) + sep;
	for (const file of memo.keys()) {
		if (file.startsWith(mine) && !listed.has(file)) memo.delete(file);
	}
};

/** Every post folder that holds a post.json, newest first (folder names start with a date). */
export const listSlugs = (ctx: Context): Effect.Effect<ReadonlyArray<string>, ShortsError> => {
	const dir = minePath(ctx);
	return fileStep(
		() =>
			existsSync(dir)
				? readdirSync(dir)
						.filter((name) => isSlug(name) && existsSync(join(dir, name, "post.json")))
						.sort()
						.reverse()
				: [],
		`Check that ${dir} is a folder you can read.`,
	);
};

/** The posts called `name` once the date in front is left out, newest first. */
export const datedSlugs = (
	ctx: Context,
	name: string,
): Effect.Effect<ReadonlyArray<string>, ShortsError> =>
	Effect.map(listSlugs(ctx), (slugs) => datedAs(slugs, name));

/** The post's transcript, beside its post.json. */
export const TRANSCRIPT_FILE = "transcript.json";

/** The post's copy for each platform, as Markdown beside its post.json. */
export const COPY_FILE = "copy.md";

/**
 * Runs `use` holding the post's `images.lock`, so one run at a time makes a post's images and two
 * can't both pay for one beat. It's taken before post.json's or the ledger's lock, never while
 * holding them, so the three can't deadlock.
 */
export const withImagesLock = <A, E, R>(
	ctx: Context,
	slug: string,
	command: string,
	use: Effect.Effect<A, E, R>,
) => withPostFileLock(ctx, slug, "images.lock", command, use);
