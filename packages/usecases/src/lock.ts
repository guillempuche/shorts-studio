// Runs an Effect while holding a lock file, or one of a pool of them, and releases it however the
// Effect ends. The post store, the spend ledger, a post's render, and the machine's render and
// request slots all lock through here.

import { join } from "node:path";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { Clock, Data, Effect, Schedule } from "effect";
import { fromOtherMachine, type LockHolder, type OtherHost, takeLock } from "./files.ts";
import type { RunContext } from "./run-context.ts";

/** How long a command waits for a lock that another command holds. */
export const LOCK_WAIT_MS = 10_000;

/** How long an MCP call waits for a post's render or a slot: clients give up after a while. */
export const MCP_WAIT_MS = 60_000;

/**
 * The longest a CLI command waits for a post's render or a slot. A holder that can't be judged,
 * such as a process number given to another program where `ps` can't say when it started, would
 * otherwise keep it waiting for good.
 */
export const CLI_WAIT_MS = 30 * 60_000;

/** A command still waiting says who it waits for this often. */
export const WAIT_LOG_EVERY_MS = 30_000;

export interface LockOptions {
	readonly waitMs?: number;
	/**
	 * When a process started. Without it, a lock whose process number went to another program
	 * stays busy until the wait runs out, and the busy error says which file to delete.
	 */
	readonly processStartedAt?: RunContext["processStartedAt"];
	/** What a lock taken on another machine means; see `OtherHost`. Busy by default. */
	readonly otherHost?: OtherHost;
	/** This machine's id (`RunContext.machineId`): without it, every lock counts as this machine's. */
	readonly machine?: string;
	/** Recorded with the holder, so a command waiting for a slot can name the post. */
	readonly post?: string;
	/** Called with the holders while waiting: on the first busy try, then every 30 s. */
	readonly onWait?: (holders: ReadonlyArray<LockHolder | undefined>) => Effect.Effect<void>;
}

/** Every lock file of a pool was busy on one try. */
class AllBusy extends Data.TaggedError("AllBusy")<{
	readonly holders: ReadonlyArray<LockHolder | undefined>;
}> {}

/**
 * Takes the first free lock of `lockFiles`, retrying every 100 ms or so until `waitMs` runs out,
 * and holds it for the rest of the scope. `busy` makes the error once the wait has run out.
 */
const acquireAny = (
	lockFiles: ReadonlyArray<string>,
	command: string,
	busy: (holders: ReadonlyArray<LockHolder | undefined>) => ShortsError,
	{
		waitMs = LOCK_WAIT_MS,
		processStartedAt,
		otherHost = "busy",
		machine,
		post,
		onWait,
	}: LockOptions,
) =>
	Effect.suspend(() => {
		// Each process's start is asked once, not on every try: a `ps` takes longer than the wait
		// between tries.
		const starts = new Map<number, Date | undefined>();
		const startOf = (holder: LockHolder) => starts.get(holder.pid);
		const askStarts = (holders: ReadonlyArray<LockHolder | undefined>): Effect.Effect<void> =>
			processStartedAt === undefined
				? Effect.void
				: Effect.forEach(
						holders.filter(
							(holder): holder is LockHolder =>
								holder !== undefined &&
								!fromOtherMachine(holder, machine) &&
								!starts.has(holder.pid),
						),
						(holder) =>
							Effect.promise(async () => {
								starts.set(holder.pid, await processStartedAt(holder.pid));
							}),
						{ discard: true },
					);
		let loggedAt: number | undefined;
		const reportWait = (holders: ReadonlyArray<LockHolder | undefined>) =>
			onWait === undefined
				? Effect.void
				: Effect.flatMap(Clock.currentTimeMillis, (now) => {
						if (loggedAt !== undefined && now - loggedAt < WAIT_LOG_EVERY_MS) return Effect.void;
						loggedAt = now;
						return onWait(holders);
					});

		// One try at every file, in order. Each single take is shielded from interruption by
		// acquireRelease, so Ctrl-C ends a wait at once and still can't leave a lock taken but
		// never released.
		const tryAll = Effect.suspend(() => {
			const holders: Array<LockHolder | undefined> = [];
			const takeFrom = (i: number): Effect.Effect<Effect.Effect<void>, AllBusy | ShortsError> => {
				const file = lockFiles[i];
				if (file === undefined) return Effect.fail(new AllBusy({ holders }));
				return takeLock(file, command, {
					startOf,
					otherHost,
					...(machine === undefined ? {} : { machine }),
					...(post === undefined ? {} : { post }),
				}).pipe(
					Effect.map((lock) => Effect.sync(lock.release)),
					Effect.catchTag("LockBusy", (error) => {
						holders.push(error.holder);
						return takeFrom(i + 1);
					}),
				);
			};
			return Effect.acquireRelease(takeFrom(0), (release) => release);
		});

		return tryAll.pipe(
			// Asked outside the try it shields, so Ctrl-C doesn't wait for `ps`. The next try uses it.
			Effect.catchTag("AllBusy", (error) =>
				askStarts(error.holders).pipe(
					Effect.andThen(reportWait(error.holders)),
					Effect.andThen(Effect.fail(error)),
				),
			),
			Effect.retry({
				while: (error) => error._tag === "AllBusy",
				// Jittered, so commands waiting for a slot a crash left behind don't all try at once.
				schedule: Schedule.spaced("100 millis").pipe(
					Schedule.jittered,
					Schedule.upTo({ duration: waitMs }),
				),
			}),
			Effect.catchTag("AllBusy", (error) => Effect.fail(busy(error.holders))),
		);
	});

export const withLock = <A, E, R>(
	lockFile: string,
	command: string,
	busy: (holder: LockHolder | undefined, lockFile: string, otherMachine: boolean) => ShortsError,
	use: Effect.Effect<A, E, R>,
	options: LockOptions = {},
): Effect.Effect<A, E | ShortsError, R> =>
	Effect.scoped(
		acquireAny(
			[lockFile],
			command,
			([holder]) =>
				busy(holder, lockFile, holder !== undefined && fromOtherMachine(holder, options.machine)),
			options,
		).pipe(Effect.andThen(use)),
	);

/**
 * Runs `use` holding one of `slots` lock files under `dir`, named `<pool>-0.lock` and up. The
 * files are this machine's own, so a slot taken on another machine is left over.
 */
export const withSlot = <A, E, R>(
	dir: string,
	pool: string,
	slots: number,
	command: string,
	busy: (holders: ReadonlyArray<LockHolder | undefined>) => ShortsError,
	use: Effect.Effect<A, E, R>,
	options: Omit<LockOptions, "otherHost"> = {},
): Effect.Effect<A, E | ShortsError, R> =>
	Effect.scoped(
		acquireAny(
			Array.from({ length: Math.max(1, slots) }, (_, i) => join(dir, `${pool}-${i}.lock`)),
			command,
			busy,
			{ ...options, otherHost: "stale" },
		).pipe(Effect.andThen(use)),
	);

/** A holder in words: `"draft render" (pid 123 on host-a)`, with its post when it has one. */
export const holderText = (holder: LockHolder): string =>
	`"${holder.command}"${holder.post === undefined ? "" : ` on ${holder.post}`} (pid ${holder.pid}${holder.host === undefined ? "" : ` on ${holder.host}`})`;

/**
 * A lock still busy once the wait ran out, for `what` ("The spend ledger"). It names the holder
 * and the file: where the holder's start can't be told, a process number given to another program
 * keeps the lock until the file is deleted. A lock from another machine names that machine.
 */
export const lockBusy =
	(what: string) =>
	(holder: LockHolder | undefined, lockFile: string, otherMachine = false): ShortsError => {
		const wait = "Wait for that command to finish, then run this one again.";
		if (holder === undefined) {
			return fail("conflict", `${what} is busy: another command is taking ${lockFile}.`, wait);
		}
		if (otherMachine) {
			return fail(
				"conflict",
				`${what} is busy: "${holder.command}" (pid ${holder.pid}) on the machine ${holder.host} has held ${lockFile} since ${holder.since}.`,
				`${wait} If nothing runs on ${holder.host} any more, the lock came over with a synced folder: delete ${lockFile}, then run this again.`,
			);
		}
		return fail(
			"conflict",
			`${what} is busy: "${holder.command}" (pid ${holder.pid}) has held ${lockFile} since ${holder.since}.`,
			`${wait} If process ${holder.pid} isn't shorts-studio, the lock was left behind: delete ${lockFile}, then run this again.`,
		);
	};

export const busyPost = (slug: string) => lockBusy(`Post "${slug}"`);
