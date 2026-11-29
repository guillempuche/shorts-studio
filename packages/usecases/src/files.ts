/**
 * Small file helpers every writer uses: hashes, all-or-nothing writes and lock files.
 */

import { createHash } from "node:crypto";
import {
	appendFileSync,
	closeSync,
	createReadStream,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
	writeSync,
} from "node:fs";
import { hostname, uptime } from "node:os";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import { Data, Effect, Option, Schema } from "effect";
import { failWith } from "./attempt.ts";

/**
 * SHA-256 of a file's bytes, streamed so a long audio file isn't held in memory. Interrupting it
 * stops the read.
 */
export const fileHash = (file: string): Effect.Effect<string, ShortsError> =>
	Effect.tryPromise({
		try: async (signal) => {
			const hash = createHash("sha256");
			for await (const chunk of createReadStream(file, { signal })) hash.update(chunk);
			return hash.digest("hex");
		},
		catch: failWith("failed", `Check that ${file} exists and is readable, then run it again.`),
	});

const isMissing = (error: unknown): boolean =>
	(error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

/**
 * A file step (write, append, make a folder) as an Effect: a full disk or a folder without
 * permission fails with `fix` instead of crashing the command without one.
 */
export const fileStep = <A>(step: () => A, fix: string): Effect.Effect<A, ShortsError> =>
	Effect.try({ try: step, catch: failWith("failed", fix) });

/**
 * A text file's contents. A missing file fails as `not-found` with `fix`. Anything else (a folder
 * in its place, no permission) fails as `failed`: running the step that makes the file again
 * wouldn't help.
 */
export const readText = (file: string, fix: string): Effect.Effect<string, ShortsError> =>
	Effect.try({
		try: () => readFileSync(file, "utf8"),
		catch: (error) =>
			isMissing(error)
				? failWith("not-found", fix)(error)
				: failWith(
						"failed",
						`Check that ${file} is a file you can read, then run it again.`,
					)(error),
	});

/**
 * Writes to a temporary file, then renames it into place. A rename within one folder happens
 * all at once, so a reader (or a run cut short by Ctrl-C) never sees half a file.
 */
export const writeFileAtomic = (
	file: string,
	data: string | Uint8Array,
): Effect.Effect<void, ShortsError> =>
	fileStep(
		() => writeAtomicSync(file, data),
		`Check that the folder of ${file} exists and can be written, and that the disk isn't full.`,
	);

export const appendText = (file: string, text: string): Effect.Effect<void, ShortsError> =>
	fileStep(
		() => appendFileSync(file, text),
		`Check that ${file} can be written, and that the disk isn't full.`,
	);

export const ensureDir = (dir: string): Effect.Effect<void, ShortsError> =>
	fileStep(() => {
		mkdirSync(dir, { recursive: true });
	}, `Check that ${dir} can be created: its parent must be a folder you can write to.`);

/**
 * A JSON file read through its Schema. A missing or damaged file fails with every bad field
 * named and `fix` as the next step, instead of crashing later on a wrong shape.
 */
export const readJsonFile = <S extends Schema.Codec<unknown, unknown>>(
	file: string,
	schema: S,
	fix: string,
): Effect.Effect<S["Type"], ShortsError> =>
	readText(file, fix).pipe(
		Effect.flatMap((text) =>
			Schema.decodeUnknownEffect(Schema.fromJsonString(schema), { errors: "all" })(text).pipe(
				Effect.mapError((error) => fail("failed", `${file}: ${error.message}`, fix)),
			),
		),
	);

/** Writes a value through its Schema as indented JSON, all or nothing. */
export const writeJsonFile = <S extends Schema.Codec<unknown, unknown>>(
	file: string,
	schema: S,
	value: S["Type"],
): Effect.Effect<void, ShortsError> =>
	Schema.encodeEffect(Schema.fromJsonString(schema, { space: 2 }))(value).pipe(
		Effect.mapError((error) =>
			fail("failed", `Can't write ${file}: ${error.message}`, "This is a bug: please report it."),
		),
		Effect.flatMap((text) => writeFileAtomic(file, `${text}\n`)),
	);

export const hashBytes = (bytes: Uint8Array): string =>
	createHash("sha256").update(bytes).digest("hex");

/** A stable hash of the values an output was made from. */
export const hashOf = (...parts: ReadonlyArray<unknown>): string =>
	createHash("sha256").update(JSON.stringify(parts)).digest("hex");

const writeAtomicSync = (file: string, data: string | Uint8Array): void => {
	const tmp = `${file}.${process.pid}.tmp`;
	try {
		writeFileSync(tmp, data);
		renameSync(tmp, file);
	} finally {
		rmSync(tmp, { force: true });
	}
};

const isAlive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// EPERM: the process exists but belongs to another user.
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
};

/** Who holds a lock: what the lock file says. */
export const LockHolder = Schema.Struct({
	pid: Schema.Int,
	command: Schema.String,
	since: Schema.String,
	/** The machine's name when it was taken, for people to read; it can change with the network. */
	host: Schema.optionalKey(Schema.String),
	/**
	 * The machine it was taken on, by the id in that machine's cache folder: unlike its name, it
	 * never changes. Absent in lock files written before machines were recorded.
	 */
	machine: Schema.optionalKey(Schema.String),
	/** The post a slot is held for, so a command waiting for one can say who holds them. */
	post: Schema.optionalKey(Schema.String),
});
export type LockHolder = typeof LockHolder.Type;
const LockFile = Schema.fromJsonString(LockHolder);

/**
 * A lock file is written right after it's created. One that's still unreadable this long after
 * its last change was left by a process that died in between, and is safe to take over.
 */
const UNREADABLE_GRACE_MS = 1_000;

/**
 * The lock file's text, or undefined once it's removed. Any other read error (a folder in its
 * place, no permission) is thrown: retrying won't fix it.
 */
const readLockText = (lockFile: string): string | undefined => {
	try {
		return readFileSync(lockFile, "utf8");
	} catch (error) {
		if (isMissing(error)) return undefined;
		throw error;
	}
};

/** Who the lock file's text names; undefined while it's empty or damaged. */
const decodeHolder = (text: string): LockHolder | undefined =>
	Option.getOrUndefined(Schema.decodeUnknownOption(LockFile)(text));

const unreadableTooLong = (lockFile: string): boolean => {
	try {
		return Date.now() - statSync(lockFile).mtimeMs > UNREADABLE_GRACE_MS;
	} catch {
		return false;
	}
};

/**
 * Clocks are often corrected soon after a machine starts, which moves its computed start time. A
 * lock counts as older than the start only past this margin, so a correction can't free a live one.
 */
const CLOCK_SLACK_MS = 10 * 60_000;

/** Taken before this machine last started: its pid may now belong to another program. */
const fromBeforeBoot = (holder: LockHolder): boolean =>
	Date.parse(holder.since) < Date.now() - uptime() * 1000 - CLOCK_SLACK_MS;

/** Slack for a clock change between taking the lock and asking, and for `ps`'s whole seconds. */
const REUSED_SLACK_MS = 60_000;

/**
 * The holder's process started after the lock was taken, so it isn't the holder: the holder ended
 * and the system gave its number to another program.
 */
const pidReused = (holder: LockHolder, startedAt: Date | undefined): boolean =>
	startedAt !== undefined && startedAt.getTime() > Date.parse(holder.since) + REUSED_SLACK_MS;

/**
 * Taken on another machine than `machine` (this one's id): its process number says nothing about
 * this one. Both the id and the host name must differ. The id lives in the cache folder, which
 * macOS may empty, and the host name can change with the network: one alone would make this
 * machine's own lock, left by a crash, look like another machine's and never be taken over. A lock
 * that names no machine, or a caller that knows none, counts as this machine's.
 */
export const fromOtherMachine = (holder: LockHolder, machine: string | undefined): boolean =>
	machine !== undefined &&
	holder.machine !== undefined &&
	holder.machine !== machine &&
	holder.host !== hostname();

/**
 * What a lock taken on another machine means. A post's or the ledger's lock may sit in a synced
 * folder, so it stays busy until the wait runs out; a slot lives in this machine's cache, so
 * another machine's slot is left over.
 */
export type OtherHost = "busy" | "stale";

export interface TakeLockOptions {
	/** When a holder's process started, if already known; see `takeLock`. */
	readonly startOf?: (holder: LockHolder) => Date | undefined;
	readonly otherHost?: OtherHost;
	/** This machine's id (`Context.machineId`), recorded with the holder and compared with others'. */
	readonly machine?: string;
	/** Recorded with the holder, so a command waiting for a slot can name it. */
	readonly post?: string;
}

/** A lock this process holds. */
export interface Lock {
	readonly release: () => void;
}

/**
 * Another process holds the lock. `holder` is undefined while that process is still writing the
 * file.
 */
export class LockBusy extends Data.TaggedError("LockBusy")<{
	readonly holder: LockHolder | undefined;
}> {}

/**
 * One try at a lock file that only one process can hold. A lock whose process is gone, whose
 * process started after it (`startOf`, when known), or that a crash left empty or damaged, is
 * removed and taken over.
 *
 * Two processes can both find the same lock stale and both take it over. That needs a crash
 * first and two commands in the same instant, so it's accepted; releasing removes only a lock
 * that still names this process, so neither removes the other's.
 */
const tryLock = (
	lockFile: string,
	command: string,
	{ startOf = () => undefined, otherHost = "busy", machine, post }: TakeLockOptions,
): Lock | LockBusy => {
	for (;;) {
		try {
			const holder: LockHolder = {
				pid: process.pid,
				command,
				since: new Date().toISOString(),
				host: hostname(),
				...(machine === undefined ? {} : { machine }),
				...(post === undefined ? {} : { post }),
			};
			const content = Schema.encodeSync(LockFile)(holder);
			const fd = openSync(lockFile, "wx");
			let saved = false;
			try {
				writeSync(fd, content);
				saved = true;
			} finally {
				closeSync(fd);
				// An empty lock would block every other command until it's judged stale.
				if (!saved) rmSync(lockFile, { force: true });
			}
			return {
				release: () => {
					try {
						if (readFileSync(lockFile, "utf8") === content) rmSync(lockFile, { force: true });
					} catch {
						// Already gone, or unreadable: there's nothing of ours to remove.
					}
				},
			};
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
		const seenText = readLockText(lockFile);
		if (seenText === undefined) continue;
		const holder = decodeHolder(seenText);
		const stale =
			holder === undefined
				? unreadableTooLong(lockFile)
				: fromOtherMachine(holder, machine)
					? otherHost === "stale"
					: !isAlive(holder.pid) || fromBeforeBoot(holder) || pidReused(holder, startOf(holder));
		if (!stale) return new LockBusy({ holder });
		// Only the lock judged stale is removed: another command waiting for it may have taken it
		// over meanwhile, and its new lock must stay.
		if (readLockText(lockFile) === seenText) rmSync(lockFile, { force: true });
	}
};

/**
 * One try at `lockFile`: the lock, `LockBusy`, or a failure when the file can't be used at all.
 * `startOf` gives when a holder's process started, if already known: asking takes a `ps`, too slow
 * for this single try, so `withLock` asks between tries.
 */
export const takeLock = (
	lockFile: string,
	command: string,
	options: TakeLockOptions = {},
): Effect.Effect<Lock, LockBusy | ShortsError> =>
	Effect.try({
		try: () => tryLock(lockFile, command, options),
		catch: failWith(
			"failed",
			`Check that ${lockFile} is a file this user can read and write, in a folder that exists.`,
		),
	}).pipe(
		Effect.flatMap((lock) => (lock instanceof LockBusy ? Effect.fail(lock) : Effect.succeed(lock))),
	);
