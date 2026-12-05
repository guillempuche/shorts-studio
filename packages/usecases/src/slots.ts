// What several stories at once share on one machine: a post renders once at a time, renders take
// one of `render.slots`, and each provider gets at most its `parallel` requests in flight. Every
// process on the machine counts, since the user runs one agent session per story.
//
// Locks are always taken in this order, so nothing can deadlock: a post's render or images lock,
// then a slot, then post.json's or the ledger's lock. Nothing holding the last two waits for a slot.

import { join } from "node:path";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { Clock, Effect } from "effect";
import { type Context, providerParallel, renderSlots } from "./context.ts";
import { ensureDir, type LockHolder } from "./files.ts";
import { busyPost, CLI_WAIT_MS, holderText, MCP_WAIT_MS, withLock, withSlot } from "./lock.ts";
import type { RunMode } from "./operation.ts";
import { postDir } from "./post-store.ts";

/** How long a run waits for a post's render or a render slot: bounded over MCP, where clients give up. */
export const renderWaitMs = (mode: Pick<RunMode, "via">): number =>
	mode.via === "mcp" ? MCP_WAIT_MS : CLI_WAIT_MS;

const slotsDir = (ctx: Context): string => join(ctx.paths.cache, "slots");

/** The slots' folder, made if needed. It's in the machine's cache folder, which `SHORTS_CACHE_DIR` moves. */
const ensureSlotsDir = (ctx: Context) =>
	ensureDir(slotsDir(ctx)).pipe(
		Effect.mapError((error) =>
			fail(
				"failed",
				error.message,
				`Render and request slots live in the machine's cache folder, ${ctx.paths.cache}. Set SHORTS_CACHE_DIR to a folder you can write, then run this again.`,
			),
		),
	);

const holdersText = (holders: ReadonlyArray<LockHolder | undefined>): string =>
	holders
		.map((holder) => (holder === undefined ? "a command starting" : holderText(holder)))
		.join(", ");

/** Wraps an effect so it runs holding one render slot. */
export type InRenderSlot = <B, E2, R2>(
	effect: Effect.Effect<B, E2, R2>,
) => Effect.Effect<B, E2 | ShortsError, R2>;

/**
 * Wraps an effect so it runs holding one render slot, waiting until `startedAt + renderWaitMs` at
 * most: the wait for the post's render lock, if any, counts toward it.
 */
const renderSlotUntil =
	(
		ctx: Context,
		slug: string,
		command: string,
		mode: Pick<RunMode, "via">,
		startedAt: number,
	): InRenderSlot =>
	(effect) => {
		const waitMs = renderWaitMs(mode);
		const slots = renderSlots(ctx);
		const again =
			mode.via === "mcp"
				? `Wait for it to finish, then call it again; post_show says where ${slug} stands.`
				: "Wait for it to finish, then run this again.";
		return Effect.flatMap(Clock.currentTimeMillis, (now) =>
			Effect.andThen(
				ensureSlotsDir(ctx),
				withSlot(
					slotsDir(ctx),
					"render",
					slots,
					command,
					(holders) =>
						fail(
							"conflict",
							`Every render slot (${slots}) is still busy after ${waitMs / 1000} s: ${holdersText(holders)}.`,
							`${again} With memory to spare, a higher render.slots allows more at once.`,
						),
					effect,
					{
						waitMs: Math.max(0, startedAt + waitMs - now),
						processStartedAt: ctx.processStartedAt,
						machine: ctx.machineId(),
						post: slug,
						onWait: (holders) =>
							Effect.sync(() =>
								ctx.log(
									`Waiting for a render slot (${slots} on this machine): ${holdersText(holders)}`,
								),
							),
					},
				),
			),
		);
	};

/**
 * Runs `use` holding the post's render lock for the whole run, so a second render of the same post
 * waits for the first instead of writing the same files. `use` wraps only its ffmpeg work in
 * `inSlot`: the checks before it, and a draft that's already up to date, never wait for a slot
 * that other posts' renders hold.
 */
export const withRender = <A, E, R>(
	ctx: Context,
	slug: string,
	command: string,
	mode: Pick<RunMode, "via">,
	use: (inSlot: InRenderSlot) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ShortsError, R> => {
	const waitMs = renderWaitMs(mode);
	return Effect.flatMap(Clock.currentTimeMillis, (startedAt) => {
		// One deadline for both waits: the slot gets what the post's render lock left of it.
		const inSlot = renderSlotUntil(ctx, slug, command, mode, startedAt);
		return withLock(join(postDir(ctx, slug), "render.lock"), command, busyPost(slug), use(inSlot), {
			waitMs,
			processStartedAt: ctx.processStartedAt,
			machine: ctx.machineId(),
			onWait: ([holder]) =>
				Effect.sync(() =>
					ctx.log(
						`Waiting for ${slug}'s other render to finish: ${holder === undefined ? "a command starting" : holderText(holder)}`,
					),
				),
		});
	});
};

/**
 * Runs `effect` holding one render slot but not the post's render lock: for work that writes none
 * of the files a render writes, such as a preview's sheet of beats.
 */
export const withRenderSlot = <A, E, R>(
	ctx: Context,
	slug: string,
	command: string,
	mode: Pick<RunMode, "via">,
	effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ShortsError, R> =>
	Effect.flatMap(Clock.currentTimeMillis, (startedAt) =>
		renderSlotUntil(ctx, slug, command, mode, startedAt)(effect),
	);

/**
 * Runs `use` holding one of `provider`'s request slots: one request in flight, from reserving it
 * to saving what it returned. Requests are short, so the wait is the CLI's even over MCP.
 */
export const withRequestSlot = <A, E, R>(
	ctx: Context,
	provider: string,
	command: string,
	slug: string,
	use: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ShortsError, R> => {
	const parallel = providerParallel(ctx, provider);
	return Effect.andThen(
		ensureSlotsDir(ctx),
		withSlot(
			slotsDir(ctx),
			`provider-${provider}`,
			parallel,
			command,
			(holders) =>
				fail(
					"conflict",
					`Every ${provider} request slot (${parallel}) stayed busy for ${CLI_WAIT_MS / 60_000} minutes: ${holdersText(holders)}.`,
					`Run ${command} again once they finish. If none of them is running, delete the files in ${slotsDir(ctx)}.`,
				),
			use,
			{
				waitMs: CLI_WAIT_MS,
				processStartedAt: ctx.processStartedAt,
				machine: ctx.machineId(),
				post: slug,
				onWait: (holders) =>
					Effect.sync(() =>
						ctx.log(
							`Waiting for a ${provider} request slot (${parallel} at once): ${holdersText(holders)}`,
						),
					),
			},
		),
	);
};
