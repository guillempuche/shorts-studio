// Small file helpers every writer uses: hashes, all-or-nothing writes and lock files.

import { createHash, randomUUID } from "node:crypto";
import {
	appendFileSync,
	closeSync,
	constants,
	copyFileSync,
	createReadStream,
	existsSync,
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
import { basename, dirname, join } from "node:path";
import { Data, Effect, Exit, Option, Result, Schedule, Schema } from "effect";
import { fail, type ShortsError } from "../domain/errors.ts";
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
	options: { readonly hiddenTemp?: boolean } = {},
): Effect.Effect<void, ShortsError> => {
	const tmp = options.hiddenTemp === true ? hiddenTempOf(file) : `${file}.${process.pid}.tmp`;
	const fix = `Check that the folder of ${file} exists and can be written, and that the disk isn't full.`;
	return fileStep(() => writeFileSync(tmp, data), fix).pipe(
		Effect.andThen(renameIntoPlace(tmp, file, fix)),
		Effect.ensuring(Effect.sync(() => rmSync(tmp, { force: true }))),
	);
};

/**
 * What Windows says when a rename meets a file another program has open (a video player, or an
 * antivirus or sync app reading it): it lets go within moments, or once the user closes it.
 */
const HELD_FILE_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

/** How long a rename keeps trying while another program holds the file it replaces. */
const HELD_FILE_WAIT = "3 seconds";

/**
 * Renames `from` over `to`. On Windows, a file another program holds open can't be replaced, so
 * the rename tries again for a few seconds, then asks the user to close that program. Elsewhere
 * a rename over an open file works, so those codes mean a real permission problem: `fix`.
 */
export const renameIntoPlace = (
	from: string,
	to: string,
	fix: string,
	options: {
		readonly platform?: NodeJS.Platform;
		readonly rename?: (from: string, to: string) => void;
	} = {},
): Effect.Effect<void, ShortsError> => {
	const rename = options.rename ?? renameSync;
	const held = (error: unknown): boolean =>
		(options.platform ?? process.platform) === "win32" &&
		HELD_FILE_CODES.has((error as NodeJS.ErrnoException | undefined)?.code ?? "");
	return Effect.try({ try: () => rename(from, to), catch: (error) => error }).pipe(
		Effect.retry({
			while: held,
			schedule: Schedule.spaced("100 millis").pipe(Schedule.upTo({ duration: HELD_FILE_WAIT })),
		}),
		Effect.mapError((error) =>
			held(error)
				? failWith(
						"failed",
						`Close the program that has ${to} open (a video player, or an antivirus or sync app reading it), then run it again.`,
					)(error)
				: failWith("failed", fix)(error),
		),
	);
};

/** A finished file under a temporary name, and the file it becomes, in the same folder. */
export interface StagedFile {
	readonly staged: string;
	readonly file: string;
}

/**
 * Renames each staged file into place, then runs `record`, which writes down what they hold. If any
 * of it fails, every file is again what it was, or gone if there was none, so a record never
 * describes a file that isn't there. Nothing interrupts it: a run stopped after `record` wrote
 * would undo the files alone.
 */
export const replaceTogether = <A, E, R>(
	files: ReadonlyArray<StagedFile>,
	record: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ShortsError, R> =>
	Effect.forEach(files, placeUndoably, { discard: true }).pipe(
		Effect.andThen(record),
		Effect.scoped,
		Effect.uninterruptible,
	);

/** Renames one staged file into place, until the scope closes on a failure, which undoes it. */
const placeUndoably = Effect.fnUntraced(function* ({ staged, file }: StagedFile) {
	const fix = `Check that ${file} can be written and that the disk isn't full, then run it again.`;
	const earlier = existsSync(file) ? `${file}.${randomUUID()}.tmp` : undefined;
	if (earlier !== undefined) {
		// A copy, so `file` is there all along. Where the disk can, it takes no time and no space.
		yield* Effect.acquireRelease(
			fileStep(() => copyFileSync(file, earlier, constants.COPYFILE_FICLONE), fix),
			() => Effect.sync(() => rmSync(earlier, { force: true })),
		);
	}
	yield* Effect.acquireRelease(renameIntoPlace(staged, file, fix), (_, exit) => {
		if (Exit.isSuccess(exit)) return Effect.void;
		return earlier === undefined
			? Effect.sync(() => rmSync(file, { force: true }))
			: Effect.ignore(renameIntoPlace(earlier, file, fix));
	});
});

export const appendText = (file: string, text: string): Effect.Effect<void, ShortsError> =>
	fileStep(
		() => appendFileSync(file, text),
		`Check that ${file} can be written, and that the disk isn't full.`,
	);

/**
 * Copies `file`, relative to `fromDir`, to `toFile` relative to `toDir`, making its folder first.
 * A copy, never a move: the source keeps its own file.
 */
export const copyInto = (
	fromDir: string,
	toDir: string,
	file: string,
	toFile: string = file,
): Effect.Effect<void, ShortsError> =>
	Effect.andThen(
		ensureDir(dirname(join(toDir, toFile))),
		fileStep(
			() => copyFileSync(join(fromDir, file), join(toDir, toFile)),
			`Check that ${join(fromDir, file)} is there and ${toDir} can be written to.`,
		),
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

/** A JSON-lines file as read: its entries, and whether its last line has no line end. */
export interface JsonLines<A> {
	readonly entries: ReadonlyArray<A>;
	readonly endsMidLine: boolean;
}

/** What a JSON-lines file's reader says to do about a line it can't read. */
export interface JsonLinesFixes {
	/** The file was there a moment ago and is gone. */
	readonly missing: string;
	/** The last line, unended and not even JSON: a write was cut off. */
	readonly cutOff: string;
	/** Any other bad line, such as a hand edit. */
	readonly badLine: string;
	/**
	 * Leave out an unended last line that isn't JSON, instead of failing: for a reader that doesn't
	 * hold the file's lock, since a writer may be halfway through that line.
	 */
	readonly skipUnendedLast?: boolean;
}

const isJson = (line: string): boolean =>
	Result.isSuccess(Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown))(line));

/**
 * Every line of a JSON-lines file, each read through `schema`; a file that isn't there has none.
 * A line that doesn't read fails the whole read, naming the line an editor shows.
 */
export const readJsonLines = <S extends Schema.Codec<unknown, unknown>>(
	file: string,
	schema: S,
	fixes: JsonLinesFixes,
): Effect.Effect<JsonLines<S["Type"]>, ShortsError> =>
	// Read when the Effect runs, not when it's built: a caller may build it before taking the lock.
	Effect.suspend(() =>
		existsSync(file) ? readText(file, fixes.missing) : Effect.succeed(""),
	).pipe(Effect.flatMap((text) => parseJsonLines(file, text, schema, fixes)));

const parseJsonLines = <S extends Schema.Codec<unknown, unknown>>(
	file: string,
	text: string,
	schema: S,
	fixes: JsonLinesFixes,
): Effect.Effect<JsonLines<S["Type"]>, ShortsError> => {
	const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(schema));
	// Some editors save a byte-order mark first; it isn't part of the first line's JSON.
	// Numbered before blank lines are dropped, so an error names the line an editor shows.
	const numbered = text
		.replace(/^\uFEFF/, "")
		.split("\n")
		.map((line, i) => ({ line, number: i + 1 }))
		.filter(({ line }) => line.trim() !== "");
	const endsMidLine = text !== "" && !text.endsWith("\n");
	const last = numbered.at(-1);
	const cutOff = last !== undefined && endsMidLine && !isJson(last.line);
	const lines = cutOff && fixes.skipUnendedLast === true ? numbered.slice(0, -1) : numbered;
	return Effect.forEach(lines, ({ line, number }) =>
		decode(line).pipe(
			Effect.mapError((error) =>
				fail(
					"failed",
					`${file} line ${number} is corrupt:\n${error.message}`,
					cutOff && number === last.number ? fixes.cutOff : fixes.badLine,
				),
			),
		),
	).pipe(Effect.map((entries) => ({ entries, endsMidLine })));
};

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

/**
 * Where `file` is written before it's renamed into place, in a folder that notes apps and sync
 * tools watch: they skip dot files, so they never pick up the half-written one.
 */
export const hiddenTempOf = (file: string): string =>
	join(dirname(file), `.${basename(file)}.${process.pid}.tmp`);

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

/** Taken longer than `maxAgeMs` ago, or that far ahead of a clock since set back. */
const olderThan = (holder: LockHolder, maxAgeMs: number): boolean =>
	Math.abs(Date.now() - Date.parse(holder.since)) > maxAgeMs;

/**
 * Who holds `lockFile` now, or undefined when no one does, or its process is gone. No holder keeps
 * it for longer than `maxAgeMs`: past that, another program has its process number. For a lock in
 * this machine's own folders, and only to say who: taking it is `takeLock`'s.
 */
export const liveHolder = (lockFile: string, maxAgeMs: number): LockHolder | undefined => {
	const holder = decodeHolder(readLockText(lockFile) ?? "");
	return holder !== undefined && isAlive(holder.pid) && !olderThan(holder, maxAgeMs)
		? holder
		: undefined;
};

/**
 * What a lock taken on another machine means. A post's or the ledger's lock may sit in a synced
 * folder, so it stays busy until the wait runs out; a slot lives in this machine's cache, so
 * another machine's slot is left over.
 */
export type OtherHost = "busy" | "stale";

export interface TakeLockOptions {
	/** No holder keeps the lock longer: past that, another program has its process number. */
	readonly maxAgeMs?: number;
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
 * process started after it (`startOf`, when known), that is older than any holder keeps it
 * (`maxAgeMs`), or that a crash left empty or damaged, is removed and taken over.
 *
 * Two processes can both find the same lock stale and both take it over. That needs a crash
 * first and two commands in the same instant, so it's accepted; releasing removes only a lock
 * that still names this process, so neither removes the other's.
 */
const tryLock = (
	lockFile: string,
	command: string,
	{ startOf = () => undefined, otherHost = "busy", machine, post, maxAgeMs }: TakeLockOptions,
): Result.Result<Lock, LockBusy> => {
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
			return Result.succeed({
				release: () => {
					try {
						if (readFileSync(lockFile, "utf8") === content) rmSync(lockFile, { force: true });
					} catch {
						// Already gone, or unreadable: there's nothing of ours to remove.
					}
				},
			});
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
					: !isAlive(holder.pid) ||
						fromBeforeBoot(holder) ||
						pidReused(holder, startOf(holder)) ||
						(maxAgeMs !== undefined && olderThan(holder, maxAgeMs));
		if (!stale) return Result.fail(new LockBusy({ holder }));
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
	}).pipe(Effect.flatMap(Effect.fromResult));
