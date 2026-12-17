// Keeps a post's copies in the outbox (`outbox.dir`) in step with the post. Each command that
// changes what the outbox shows syncs it once its own locks are released, so a long copy never
// holds up a render. A copy that fails never fails the command: it's a warning, and the next sync
// of that post, by any of those commands or `outbox sync`, puts it right.

import { join } from "node:path";
import { carouselStatusOf } from "@shorts-studio/domain/carousel";
import type { ShortsError } from "@shorts-studio/domain/errors";
import { CarouselPlatform } from "@shorts-studio/domain/manifest/carousel";
import {
	OUTBOX_FOLDERS,
	type OutboxContents,
	type OutboxEntry,
	outboxOf,
} from "@shorts-studio/domain/outbox";
import type { Post } from "@shorts-studio/domain/post";
import { Effect, Option, Result, Schema } from "effect";
import { carouselInputHash } from "./carousel-checks.ts";
import type { Context } from "./context.ts";
import { hashBytes } from "./files.ts";
import { busyPost, MCP_WAIT_MS, withLock } from "./lock.ts";
import { outboxDirOf } from "./outbox-dir.ts";
import { postDir, readPost } from "./post-store.ts";
import { type MirroredFile, Outbox } from "./publishing/ports.ts";

/** The optional output field, spread into an operation's output struct. */
export const OutboxField = {
	/** Why the post's copies in the outbox couldn't be brought in step: the command still did its work. */
	outboxWarning: Schema.optionalKey(Schema.String),
};

/** The warning as a line of a command's text, when there's one. */
export const outboxWarningLines = (warning: string | undefined): ReadonlyArray<string> =>
	warning === undefined ? [] : [`Outbox: ${warning}`];

/** Platforms whose current slides the user approved, as `carouselStatusOf` sees them. */
const approvedCarousels = (post: Post): ReadonlyArray<CarouselPlatform> => {
	const carousel = post.carousel;
	if (carousel === undefined) return [];
	return CarouselPlatform.literals.filter((platform) => {
		const render = carousel[platform]?.render;
		const matches =
			render !== undefined && render.inputHash === carouselInputHash(carousel.slides, render);
		return carouselStatusOf(carousel, platform, matches) === "approved";
	});
};

const encoder = new TextEncoder();

/** An entry as the port takes it: a post's file by its absolute path, text with its hash. */
const mirroredFile =
	(ctx: Context, slug: string) =>
	({ name, source }: OutboxEntry): MirroredFile =>
		"text" in source
			? { name, hash: hashBytes(encoder.encode(source.text)), from: { text: source.text } }
			: { name, hash: source.hash, from: { path: join(postDir(ctx, slug), source.file) } };

/**
 * Mirrors the post's two folders into `root` from the post as it is now, read under the post's
 * `outbox.lock`: of two commands syncing at once, the later one reads the newer post. The lock is
 * the last one taken, and nothing is taken while it's held.
 */
const mirrorPost = (
	ctx: Context,
	root: string,
	slug: string,
	command: string,
): Effect.Effect<OutboxContents, ShortsError, Outbox> =>
	withLock(
		join(postDir(ctx, slug), "outbox.lock"),
		command,
		busyPost(slug),
		Effect.gen(function* () {
			const outbox = yield* Outbox;
			const post = yield* readPost(ctx, slug);
			const contents = outboxOf(post, approvedCarousels(post));
			for (const folder of OUTBOX_FOLDERS) {
				yield* outbox.mirror(
					root,
					`${folder}/${slug}`,
					contents[folder].map(mirroredFile(ctx, slug)),
				);
			}
			return contents;
		}),
		// A long copy may hold it: wait as an MCP call may, not the 10 s of a post.json write.
		{ waitMs: MCP_WAIT_MS, processStartedAt: ctx.processStartedAt, machine: ctx.machineId() },
	);

/** The outbox folder, and what the post's two folders in it hold now. */
export interface SyncedOutbox {
	readonly root: string;
	readonly contents: OutboxContents;
}

/**
 * Brings the post's outbox in step, or fails; returns none when `outbox.dir` is unset. For
 * `outbox sync`, which fails where the other commands only warn.
 */
export const syncOutboxOrFail = (
	ctx: Context,
	slug: string,
	command: string,
): Effect.Effect<Option.Option<SyncedOutbox>, ShortsError, Outbox> => {
	const dir = outboxDirOf(ctx);
	if (Result.isFailure(dir)) return Effect.fail(dir.failure);
	return Option.match(dir.success, {
		onNone: () => Effect.succeed(Option.none()),
		onSome: (root) =>
			Effect.map(mirrorPost(ctx, root, slug, command), (contents) =>
				Option.some({ root, contents }),
			),
	});
};

/**
 * Brings the post's outbox in step after `command` changed it: `{}`, or `{ outboxWarning }` when
 * that failed, saying how to try again. Spread into the command's result.
 */
export const syncOutbox = (
	ctx: Context,
	slug: string,
	command: string,
): Effect.Effect<{ readonly outboxWarning?: string }, never, Outbox> =>
	// The review page's apply syncs its posts once it lets go of them: the outbox's lock can wait
	// a minute, which would hold up every other command on the batch's posts.
	ctx.decider !== undefined
		? Effect.succeed({})
		: syncOutboxOrFail(ctx, slug, command).pipe(
				Effect.match({
					onSuccess: () => ({}),
					onFailure: (error) => ({
						outboxWarning: `its copies weren't brought in step: ${error.message} ${error.fix} Then run outbox sync --post ${slug}.`,
					}),
				}),
			);
