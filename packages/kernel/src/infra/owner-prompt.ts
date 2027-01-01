// Asks macOS whether the Mac's owner is there: Touch ID, a paired Apple Watch or the login
// password, in a window outside the browser and the shell that no program can answer. The review
// page's server asks this way when no passkey is enrolled.
//
// Only the user may decide, so the rules here are strict. A yes is one fixed line from the program
// chosen here, in time; anything else is a no, and nothing asks in its place. One prompt is open
// at a time for a person on a Mac, whatever server asks: the lock, and the waits after a clash or
// after several refusals, live in the folder macOS keeps for the account, which no setting or
// variable moves (`$HOME` moves even `os.userInfo()` in the Bun binary).

import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Clock, Effect, Exit, Option, Schema } from "effect";
import { attempt, failWith } from "../application/attempt.ts";
import { fileStep, type Lock, liveHolder, takeLock } from "../application/files.ts";
import type {
	NoOwnerPrompt,
	OwnerAnswer,
	OwnerCheck,
	OwnerPrompt,
	RunContext,
} from "../application/run-context.ts";
import type { ShortsError } from "../domain/errors.ts";
import type { RunResult, runProcess } from "./process.ts";

/** How long the prompt waits for its owner. */
export const OWNER_PROMPT_MS = 120_000;
/** A lock older than any prompt lives, the program's own deadline included, was left by a crash. */
const OLDEST_LOCK_MS = OWNER_PROMPT_MS + 10_000;
/** After two requests at once, how long no prompt opens. */
export const CLASH_REST_MS = 10_000;
/** After this many prompts in a row without a yes, none opens for a while. */
export const REFUSALS_BEFORE_REST = 3;
export const REFUSED_REST_MS = 60_000;
/** Refusals further apart than this aren't in a row. */
const SAME_ROW_MS = 10 * 60_000;
/** How long a yes to "can this Mac ask?" is kept: each look starts a program. */
const CHECK_KEPT_MS = 60_000;
/** How long a no is kept: one command checks once, and someone who just fixed it isn't kept waiting. */
const NO_KEPT_MS = 10_000;
const CHECK_TIMEOUT_MS = 10_000;
/** How often an open prompt looks whether another request clashed with it. */
const CLASH_LOOK_MS = 200;

/** Turns the prompt off, for tests, sandboxes and CI. Nothing turns it on or answers it. */
export const OWNER_PROMPT_OFF = "SHORTS_NO_OWNER_PROMPT";

/** macOS's own, which it lets nothing replace: never found through PATH. */
const OSASCRIPT = "/usr/bin/osascript";
const GETCONF = "/usr/bin/getconf";

/**
 * What `osascript` runs where the binary's own program isn't there (Nix, a clone). It prints the
 * same lines as native/owner-prompt.swift. The words arrive as an argument, never in the script,
 * and so does this server's process number: the prompt goes once its parent is another process,
 * even when the server was killed before the script began. Policy 2 is `deviceOwnerAuthentication`,
 * and its 125 seconds outlast `OWNER_PROMPT_MS`, so the server's own limit comes first.
 */
export const ASK_SCRIPT = `ObjC.import("LocalAuthentication");
ObjC.bindFunction("getppid", ["int", []]);
function run(argv) {
	const context = $.LAContext.alloc.init;
	context.touchIDAuthenticationAllowableReuseDuration = 0;
	if (argv[0] === "check") {
		const why = Ref();
		return context.canEvaluatePolicyError(2, why) ? "can" : "cannot " + why[0].code;
	}
	const server = Number(argv[1]);
	const deadline = Date.now() + 125000;
	let line = null;
	context.evaluatePolicyLocalizedReasonReply(2, argv[2], (yes, error) => {
		line = yes ? "yes" : "no " + (error ? error.code : 0);
	});
	while (line === null) {
		if ($.getppid() !== server || Date.now() > deadline) {
			context.invalidate;
			return "gone";
		}
		$.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.05));
	}
	return line;
}`;

/** `LAError`'s codes that say this Mac can't ask at all, rather than that its owner said no. */
const CANNOT: Readonly<Record<string, NoOwnerPrompt>> = {
	// passcodeNotSet
	"-5": "no-password",
	// notInteractive
	"-1004": "cannot-ask",
};

/** How our own program ends, with no line, when the server that started it is gone or time is up. */
const GONE_CODE = 3;

/**
 * The program's answer. Only its one fixed line is a yes. A program that ended in none of its own
 * ways crashed or never ran, so nobody pressed Cancel: that's `broken`.
 */
const answerOf = (result: RunResult): OwnerAnswer => {
	if (result.code === 0 && result.stdout === "yes\n") return { answer: "yes" };
	if (result.stdout === "gone\n" || result.code === GONE_CODE) return { answer: "no" };
	const code = /^no (-?\d+)\n$/u.exec(result.stdout)?.[1];
	if (code === undefined) return { answer: "unavailable", reason: "broken" };
	const reason = CANNOT[code];
	return reason === undefined ? { answer: "no" } : { answer: "unavailable", reason };
};

const checkOf = (result: RunResult): OwnerCheck => {
	if (result.code === 0 && result.stdout === "can\n") return { available: true };
	const code = /^cannot (-?\d+)\n$/u.exec(result.stdout)?.[1];
	return {
		available: false,
		reason: code === undefined ? "broken" : (CANNOT[code] ?? "cannot-ask"),
	};
};

/** What a request that closed another's prompt leaves behind; its id tells it from an earlier one. */
const Clash = Schema.fromJsonString(Schema.Struct({ id: Schema.String, at: Schema.Finite }));
const Refusals = Schema.fromJsonString(Schema.Struct({ count: Schema.Int, at: Schema.Finite }));

/** The file's value; none when it's missing or damaged, which only means no wait. */
const readState = <A>(file: string, schema: Schema.Codec<A, string>): A | undefined => {
	try {
		return Option.getOrUndefined(Schema.decodeUnknownOption(schema)(readFileSync(file, "utf8")));
	} catch {
		return undefined;
	}
};

/** Whether `at` is less than `ms` ago. A time ahead of the clock, once set back, never is. */
const within = (at: number, now: number, ms: number): boolean => at <= now && now - at < ms;

/** Any failure here ends as "this Mac can't ask": the page then gives the terminal's commands. */
const FIX = "Decide in your own terminal instead.";
const step = <A>(run: () => A): Effect.Effect<A, ShortsError> => fileStep(run, FIX);

export interface OwnerPromptDeps {
	readonly platform: NodeJS.Platform;
	readonly env: NodeJS.ProcessEnv;
	readonly run: typeof runProcess;
	/** Our own program inside the release binary; without it, `osascript` asks. */
	readonly program: string | undefined;
	readonly processStartedAt: RunContext["processStartedAt"];
}

/** This machine's way to ask its owner. */
export const makeOwnerPrompt = (deps: OwnerPromptDeps): OwnerPrompt => {
	/** Runs a program with nothing from this environment; interrupted, it's stopped first. */
	const run = (file: string, args: ReadonlyArray<string>) =>
		attempt((signal) => deps.run(file, args, { signal, env: {} }), failWith("failed", FIX));

	// Asked once: macOS never moves an account's cache folder.
	let knownCache: string | undefined;
	const cache = Effect.suspend(() =>
		knownCache !== undefined
			? Effect.succeed(knownCache)
			: run(GETCONF, ["DARWIN_USER_CACHE_DIR"]).pipe(
					Effect.flatMap((result) =>
						step(() => {
							const base = result.stdout.trim();
							if (result.code !== 0 || !base.startsWith("/")) throw new Error("no folder");
							knownCache = base;
							return base;
						}),
					),
				),
	);
	/** Made each time: macOS, or a cleaning app, may empty the cache while this server runs. */
	const folder = Effect.flatMap(cache, (base) =>
		step(() => {
			const dir = join(base, "shorts-studio", "owner-prompt");
			mkdirSync(dir, { recursive: true, mode: 0o700 });
			return dir;
		}),
	);

	/** Runs the program that asks. Our own is copied out of the binary for this run alone. */
	const runPrompt = (args: ReadonlyArray<string>) => {
		const own = deps.program;
		if (own === undefined) return run(OSASCRIPT, ["-l", "JavaScript", "-e", ASK_SCRIPT, ...args]);
		return Effect.acquireUseRelease(
			Effect.flatMap(folder, (dir) => step(() => mkdtempSync(join(dir, "program-")))),
			(dir) => {
				// macOS shows the file's name.
				const file = join(dir, "shorts-studio");
				return step(() => writeFileSync(file, readFileSync(own), { mode: 0o700, flag: "wx" })).pipe(
					Effect.andThen(run(file, args)),
				);
			},
			// A copy left behind does no harm, and never undoes a yes.
			(dir) => Effect.ignore(step(() => rmSync(dir, { recursive: true, force: true }))),
		);
	};

	const overSsh = Boolean(deps.env["SSH_CONNECTION"] || deps.env["SSH_TTY"]);

	/** Why this process never asks, whatever macOS says. */
	const never = (): NoOwnerPrompt | undefined => {
		if (deps.platform !== "darwin") return "not-a-mac";
		if (deps.env[OWNER_PROMPT_OFF]) return "switched-off";
		if (overSsh) return "over-ssh";
		return undefined;
	};

	// One check answers everyone who asks while it runs. Its answer is kept from when it ended, and
	// an interrupted check keeps none.
	const [keptCheck, forgetCheck] = Effect.runSync(
		Effect.cachedInvalidateWithTTL(
			runPrompt(["check"]).pipe(
				Effect.map(checkOf),
				Effect.timeoutOrElse({
					duration: CHECK_TIMEOUT_MS,
					orElse: () => Effect.succeed<OwnerCheck>({ available: false, reason: "broken" }),
				}),
				Effect.orElseSucceed((): OwnerCheck => ({ available: false, reason: "broken" })),
			),
			Exit.match({
				onSuccess: (check) => (check.available ? CHECK_KEPT_MS : NO_KEPT_MS),
				onFailure: () => 0,
			}),
		),
	);
	const available = Effect.suspend((): Effect.Effect<OwnerCheck> => {
		const reason = never();
		return reason === undefined ? keptCheck : Effect.succeed({ available: false, reason });
	});

	const lockFile = (dir: string) => join(dir, "open.lock");
	const clashFile = (dir: string) => join(dir, "clash.json");
	const refusalsFile = (dir: string) => join(dir, "refusals.json");

	const leaveClash = (dir: string) =>
		Effect.flatMap(Clock.currentTimeMillis, (at) =>
			step(() => writeFileSync(clashFile(dir), JSON.stringify({ id: randomUUID(), at }))),
		);

	/** The wait a clash or a row of refusals left, from whatever server: the longer of the two. */
	const resting = (dir: string) =>
		Effect.map(Clock.currentTimeMillis, (now): OwnerAnswer | undefined => {
			const left = (at: number, ms: number) => (within(at, now, ms) ? at + ms - now : 0);
			const clash = readState(clashFile(dir), Clash);
			const refusals = readState(refusalsFile(dir), Refusals);
			const waitMs = Math.max(
				clash === undefined ? 0 : left(clash.at, CLASH_REST_MS),
				refusals === undefined || refusals.count < REFUSALS_BEFORE_REST
					? 0
					: left(refusals.at, REFUSED_REST_MS),
			);
			return waitMs === 0 ? undefined : { answer: "wait", seconds: Math.ceil(waitMs / 1000) };
		});

	const countRefusal = (dir: string) =>
		Effect.flatMap(Clock.currentTimeMillis, (at) =>
			step(() => {
				const last = readState(refusalsFile(dir), Refusals);
				const sameRow = last !== undefined && within(last.at, at, SAME_ROW_MS);
				// Once its wait is over, a full row is paid for: the next refusal starts another.
				const waited =
					last !== undefined &&
					last.count >= REFUSALS_BEFORE_REST &&
					!within(last.at, at, REFUSED_REST_MS);
				const count = sameRow && !waited ? last.count + 1 : 1;
				writeFileSync(refusalsFile(dir), JSON.stringify({ count, at }));
			}),
		).pipe(Effect.ignore);

	/**
	 * The lock, or undefined while another prompt is open. One a crash left, or older than any
	 * prompt lives, is taken over: `open` doesn't count those either.
	 */
	const takeOpen = (dir: string, words: string) => {
		const file = lockFile(dir);
		// The holder's words, so every server's page can say what is being asked.
		const tryTake = (startedAt?: Date) =>
			takeLock(file, words, {
				maxAgeMs: OLDEST_LOCK_MS,
				...(startedAt === undefined ? {} : { startOf: () => startedAt }),
			});
		return tryTake().pipe(
			Effect.catchTag("LockBusy", ({ holder }) =>
				holder === undefined
					? Effect.succeed(undefined)
					: Effect.promise(() => deps.processStartedAt(holder.pid)).pipe(Effect.flatMap(tryTake)),
			),
			Effect.catchTag("LockBusy", () => Effect.succeed(undefined)),
		);
	};

	/** Asks, holding the lock: the program's answer, unless a clash or the clock comes first. */
	const askHolding = (dir: string, words: string) =>
		Effect.gen(function* () {
			const clashId = () => readState(clashFile(dir), Clash)?.id;
			// Read before `resting` looks: a clash between the two reads is then this prompt's.
			const earlierClashId = clashId();
			const clashed = Effect.sync(() => clashId() !== earlierClashId);
			const rest = yield* resting(dir);
			if (rest !== undefined) return rest;
			const untilClash = Effect.sleep(CLASH_LOOK_MS).pipe(
				Effect.andThen(clashed),
				Effect.repeat({ until: (yes) => yes }),
				Effect.as<OwnerAnswer>({ answer: "clash" }),
			);
			const openedAt = yield* Clock.currentTimeMillis;
			const answer = yield* runPrompt(["ask", String(process.pid), words]).pipe(
				Effect.map(answerOf),
				Effect.raceFirst(untilClash),
				Effect.timeoutOrElse({
					duration: OWNER_PROMPT_MS,
					orElse: () => Effect.succeed<OwnerAnswer>({ answer: "no" }),
				}),
				// A closed tab or a stopping server counts too: a prompt opened and dropped nags as much.
				Effect.onInterrupt(() => countRefusal(dir)),
			);
			if (answer.answer === "clash" || (yield* clashed)) {
				yield* countRefusal(dir);
				return { answer: "clash" } as const;
			}
			// By the clock as well: timers stand still while the Mac sleeps with its prompt open.
			const late = (yield* Clock.currentTimeMillis) - openedAt > OWNER_PROMPT_MS;
			if (answer.answer === "yes" && !late) {
				yield* step(() => rmSync(refusalsFile(dir), { force: true })).pipe(Effect.ignore);
				return answer;
			}
			yield* countRefusal(dir);
			return answer.answer === "yes" ? ({ answer: "no" } as const) : answer;
		});

	/** Reads the lock: only where this process could ask, since elsewhere there's no folder. */
	const open = Effect.suspend(() =>
		never() === undefined
			? Effect.flatMap(folder, (dir) => step(() => liveHolder(lockFile(dir), OLDEST_LOCK_MS)))
			: Effect.succeed(undefined),
	).pipe(
		Effect.map((holder) =>
			holder === undefined
				? undefined
				: { id: `${holder.pid} ${holder.since}`, words: holder.command },
		),
		Effect.orElseSucceed(() => undefined),
	);

	const closeOpen = Effect.flatMap(open, (asking) =>
		asking === undefined
			? Effect.succeed(false)
			: Effect.flatMap(folder, leaveClash).pipe(Effect.as(true)),
	).pipe(Effect.orElseSucceed(() => false));

	const ask = (words: string): Effect.Effect<OwnerAnswer> =>
		Effect.gen(function* () {
			// First of all, so another program's prompt isn't left for the user while this one gets ready.
			if (yield* closeOpen) return { answer: "clash" } as const;
			const check = yield* available;
			if (!check.available) return { answer: "unavailable", reason: check.reason } as const;
			const dir = yield* folder;
			// Before taking the lock too, so a request that only waits never looks like an open prompt.
			const rest = yield* resting(dir);
			if (rest !== undefined) return rest;
			return yield* Effect.acquireUseRelease(
				takeOpen(dir, words),
				(lock): Effect.Effect<OwnerAnswer, ShortsError> =>
					lock === undefined
						? Effect.as(leaveClash(dir), { answer: "clash" } as const)
						: askHolding(dir, words),
				(lock: Lock | undefined) => Effect.sync(() => lock?.release()),
			);
		}).pipe(
			Effect.orElseSucceed((): OwnerAnswer => ({ answer: "unavailable", reason: "broken" })),
			Effect.tap((answer) => (answer.answer === "unavailable" ? forgetCheck : Effect.void)),
		);

	return {
		asksAs: deps.program === undefined ? "osascript" : "shorts-studio",
		overSsh,
		available,
		ask,
		open,
		closeOpen,
	};
};
