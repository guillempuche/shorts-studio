// The Mac's prompt over a stand-in for macOS: no test here opens the real one. The last group runs
// a harmless program in the prompt's place, stopped and orphaned for real.

import { spawn } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { Clock, Deferred, Effect, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import type { OwnerPrompt } from "../application/run-context.ts";
import { tempDir } from "../test/context.ts";
import {
	ASK_SCRIPT,
	CLASH_REST_MS,
	makeOwnerPrompt,
	OWNER_PROMPT_MS,
	OWNER_PROMPT_OFF,
	type OwnerPromptDeps,
	REFUSALS_BEFORE_REST,
	REFUSED_REST_MS,
} from "./owner-prompt.ts";
import type { RunResult, runProcess } from "./process.ts";

/**
 * The stand-in for macOS needs folders that start with "/", as a Mac's do: Windows runs only the
 * tests that need none, such as the ones where it can't ask.
 */
const WINDOWS = process.platform === "win32";

const printed = (stdout: string, code = 0): RunResult => ({ code, stdout, stderr: "" });
const YES = printed("yes\n");
const CANCELLED = printed("no -2\n");

/** One start of a program, as the stand-in for macOS saw it. */
interface Started {
	readonly file: string;
	readonly args: ReadonlyArray<string>;
	readonly env: NodeJS.ProcessEnv | undefined;
}

/**
 * A Mac whose owner answers each prompt with the next of `answers`; `"open"` leaves the prompt open
 * until it's stopped, and each one that opens so puts its words in `asked`. Servers made from one Mac share
 * its account's folder, as they do for real.
 */
const fakeMac = (answers: ReadonlyArray<RunResult | "open"> = []) => {
	const account = tempDir();
	const started: Array<Started> = [];
	const stopped: Array<string> = [];
	const asked = Effect.runSync(Queue.unbounded<string>());
	const left = [...answers];
	const run: typeof runProcess = async (file, args, options = {}) => {
		if (file === "/usr/bin/getconf") return printed(`${account}/\n`);
		started.push({ file, args, env: options.env });
		if (!args.includes("ask")) return printed("can\n");
		const next = left.shift() ?? "open";
		if (next !== "open") return next;
		return new Promise((resolve) => {
			options.signal?.addEventListener("abort", () => {
				stopped.push(args.at(-1) ?? "");
				resolve({ code: null, stdout: "", stderr: "" });
			});
			Queue.offerUnsafe(asked, args.at(-1) ?? "");
		});
	};
	return {
		run,
		folder: join(account, "shorts-studio", "owner-prompt"),
		started,
		stopped,
		asked,
		prompts: () => started.filter(({ args }) => args.includes("ask")).length,
		server: (overrides: Partial<OwnerPromptDeps> = {}) =>
			makeOwnerPrompt({
				platform: "darwin",
				env: {},
				run,
				program: undefined,
				processStartedAt: async () => undefined,
				...overrides,
			}),
	};
};

/** Runs on a clock that moves only when the test moves it, from a time well past 0. */
const onTestClock = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
	Effect.runPromise(
		TestClock.setTime(1_000_000_000).pipe(
			Effect.andThen(effect),
			Effect.provide(TestClock.layer()),
		),
	);

describe.skipIf(WINDOWS)("a yes", () => {
	it("should count when the program says so with its one line", async () => {
		// GIVEN a Mac whose owner touches the sensor
		const mac = fakeMac([YES]);

		// WHEN it's asked
		const answer = await onTestClock(mac.server().ask("record your approval"));

		// THEN it's a yes
		expect(answer).toEqual({ answer: "yes" });
	});

	it.each<[string, RunResult]>([
		["cancelled", CANCELLED],
		["a wrong password", printed("no -1\n")],
		["the program saying its server is gone", printed("gone\n")],
		["our own program quitting because its server is gone", printed("", 3)],
	])("should not be read from %s", async (_, result) => {
		// GIVEN a program that ends that way
		const mac = fakeMac([result]);

		// WHEN the owner is asked
		const answer = await onTestClock(mac.server().ask("record your approval"));

		// THEN it's a no, and nothing else was asked in its place
		expect(answer).toEqual({ answer: "no" });
		expect(mac.prompts()).toBe(1);
	});

	it.each<[string, RunResult]>([
		["a yes with more after it", printed("yes\nyes\n")],
		["a yes with words before it", printed("warning\nyes\n")],
		["a yes with no end of line", printed("yes")],
		["a yes in capitals", printed("YES\n")],
		["a yes from a program that failed", printed("yes\n", 1)],
		["a yes from a program that was killed", { code: null, stdout: "yes\n", stderr: "" }],
		["nothing", printed("")],
	])("should not be read from %s, which no owner gave", async (_, result) => {
		// GIVEN a program that ends in none of its own ways, three times
		const mac = fakeMac([result, result, result]);
		const answers = await onTestClock(
			Effect.gen(function* () {
				// WHEN the owner is asked each time, and once more
				const each = yield* Effect.forEach([1, 2, 3], () => mac.server().ask("approve one"));
				return { each, next: yield* mac.server().ask("approve one") };
			}),
		);

		// THEN the program is broken rather than cancelled, and it still counts toward the wait
		const broken = { answer: "unavailable", reason: "broken" };
		expect(answers.each).toEqual([broken, broken, broken]);
		expect(answers.next).toEqual({ answer: "wait", seconds: 60 });
	});

	it("should not count once two minutes went by, even when timers stood still", async () => {
		// GIVEN a Mac that slept with its prompt open: its clock moved on while no timer ran
		let now = 1_000_000_000;
		const asleep: Clock.Clock = {
			currentTimeMillisUnsafe: () => now,
			currentTimeMillis: Effect.sync(() => now),
			currentTimeNanosUnsafe: () => BigInt(now) * 1_000_000n,
			currentTimeNanos: Effect.sync(() => BigInt(now) * 1_000_000n),
			monotonicTimeNanosUnsafe: () => 0n,
			monotonicTimeNanos: Effect.succeed(0n),
			sleep: () => Effect.never,
		};
		const mac = fakeMac([YES]);
		const server = mac.server({
			run: async (file, args, options) => {
				if (args.includes("ask")) now += OWNER_PROMPT_MS + 1;
				return mac.run(file, args, options);
			},
		});

		// WHEN the owner says yes as it wakes
		const answer = await Effect.runPromise(
			server.ask("record your approval").pipe(Effect.provideService(Clock.Clock, asleep)),
		);

		// THEN it's a no
		expect(answer).toEqual({ answer: "no" });
	});
});

describe.skipIf(WINDOWS)("the program that asks", () => {
	it("should be macOS's own by its full path, with the words as data and no environment", async () => {
		// GIVEN a server run from a clone, and words that would be code inside a script
		const mac = fakeMac([YES]);
		const words = 'record "); context.x = 1; ("';

		// WHEN it asks
		await onTestClock(mac.server({ env: { PATH: "/evil", HOME: "/evil" } }).ask(words));

		// THEN every program started is /usr/bin/osascript with the fixed script and the words apart
		expect(mac.started.map(({ file }) => file)).toEqual([
			"/usr/bin/osascript",
			"/usr/bin/osascript",
		]);
		expect(mac.started.at(-1)?.args).toEqual([
			"-l",
			"JavaScript",
			"-e",
			ASK_SCRIPT,
			"ask",
			String(process.pid),
			words,
		]);
		expect(mac.started.every(({ env }) => env !== undefined && Object.keys(env).length === 0)).toBe(
			true,
		);
	});

	it("should be the binary's own, copied to a private folder for one prompt", async () => {
		// GIVEN a release binary that carries its program
		const mac = fakeMac([YES]);
		const program = join(tempDir(), "embedded");
		writeFileSync(program, "the program");
		const seen: Array<{ readonly text: string; readonly mode: number; readonly folder: number }> =
			[];
		const server = mac.server({
			program,
			run: async (file, args, options) => {
				if (args[0] === "ask")
					seen.push({
						text: readFileSync(file, "utf8"),
						mode: statSync(file).mode & 0o777,
						folder: statSync(dirname(file)).mode & 0o777,
					});
				return mac.run(file, args, options);
			},
		});

		// WHEN it asks
		const answer = await onTestClock(server.ask("record your approval"));

		// THEN the copy, which only this account can touch, asked under the name shorts-studio
		expect(answer).toEqual({ answer: "yes" });
		expect(seen).toEqual([{ text: "the program", mode: 0o700, folder: 0o700 }]);
		expect(mac.started.map(({ file }) => basename(file))).toEqual([
			"shorts-studio",
			"shorts-studio",
		]);
		// AND no copy is left
		expect(readdirSync(mac.folder).filter((name) => name.startsWith("program-"))).toEqual([]);
	});

	it("should ask even when its folder was emptied, or its copy can't be removed", async () => {
		// GIVEN a server that has asked once, whose folder macOS then empties
		const mac = fakeMac([CANCELLED, YES]);
		const program = join(tempDir(), "embedded");
		writeFileSync(program, "the program");
		const server = mac.server({
			program,
			run: async (file, args, options) => {
				const result = await mac.run(file, args, options);
				// A folder nobody may write to keeps its files.
				if (result === YES) chmodSync(dirname(file), 0o500);
				return result;
			},
		});
		await onTestClock(server.ask("record your approval"));
		rmSync(dirname(mac.folder), { recursive: true });

		// WHEN it asks again
		const answer = await onTestClock(server.ask("record your approval"));
		for (const name of readdirSync(mac.folder).filter((each) => each.startsWith("program-")))
			chmodSync(join(mac.folder, name), 0o700);

		// THEN the yes counts
		expect(answer).toEqual({ answer: "yes" });
	});

	it("should never reuse an earlier touch", () => {
		// GIVEN the two programs' sources
		const swift = readFileSync(
			join(import.meta.dirname, "../../native/owner-prompt.swift"),
			"utf8",
		);

		// THEN both ask macOS for a new check each time
		for (const source of [swift, ASK_SCRIPT])
			expect(source).toContain("touchIDAuthenticationAllowableReuseDuration = 0");
	});
});

describe("whether this computer can ask", () => {
	it.each<[string, Partial<OwnerPromptDeps>, string]>([
		["Linux", { platform: "linux" }, "not-a-mac"],
		["Windows", { platform: "win32" }, "not-a-mac"],
		["SSH", { env: { SSH_CONNECTION: "1.2.3.4" } }, "over-ssh"],
		["an SSH terminal", { env: { SSH_TTY: "/dev/ttys1" } }, "over-ssh"],
		["the off switch", { env: { [OWNER_PROMPT_OFF]: "1" } }, "switched-off"],
	])("should be no on %s, with no program started", async (_, overrides, reason) => {
		// GIVEN such a server
		const mac = fakeMac([YES]);
		const server = mac.server(overrides);

		// WHEN it's asked anyway
		const answer = await onTestClock(server.ask("record your approval"));

		// THEN it says why, and nothing was started
		expect(answer).toEqual({ answer: "unavailable", reason });
		expect(await onTestClock(server.available)).toEqual({ available: false, reason });
		expect(mac.started).toEqual([]);
	});

	it.each([
		["Linux over SSH", { platform: "linux", env: { SSH_CONNECTION: "1.2.3.4" } }, true],
		["a Mac over SSH", { env: { SSH_TTY: "/dev/ttys1" } }, true],
		["a Mac at its screen", {}, false],
	] as const)("should say of %s whether its person sits elsewhere", (_, overrides, overSsh) => {
		// GIVEN such a server
		// THEN it says so, whether or not it can ask its owner
		expect(fakeMac().server(overrides).overSsh).toBe(overSsh);
	});

	it.skipIf(WINDOWS)("should start one check for everyone who asks at the same time", async () => {
		// GIVEN a Mac that can ask
		const mac = fakeMac();
		const server = mac.server();

		// WHEN the page and a command look at once
		await onTestClock(
			Effect.all([server.available, server.available, server.available], { concurrency: 3 }),
		);

		// THEN one program answered them all
		expect(mac.started).toHaveLength(1);
	});

	it.skipIf(WINDOWS)("should keep a no for ten seconds, so one command checks once", async () => {
		// GIVEN a Mac whose account has no password
		const mac = fakeMac();
		let checks = 0;
		const server = mac.server({
			run: async (file, args, options) => {
				if (!args.includes("check")) return mac.run(file, args, options);
				checks += 1;
				return printed("cannot -5\n");
			},
		});

		// WHEN one command looks three times, and another comes eleven seconds later
		const counted = await onTestClock(
			Effect.gen(function* () {
				for (let look = 0; look < 3; look += 1) yield* server.available;
				const first = checks;
				yield* TestClock.adjust("11 seconds");
				return { first, last: yield* server.available, checks };
			}),
		);

		// THEN each checked once, and both heard why
		expect(counted).toMatchObject({ first: 1, last: { available: false, reason: "no-password" } });
		expect(checks).toBe(2);
	});

	it.skipIf(WINDOWS).each([
		["cannot -5\n", "no-password"],
		["cannot -1004\n", "cannot-ask"],
		["cannot -99\n", "cannot-ask"],
		["", "broken"],
		["can\n\n", "broken"],
	])("should be no when macOS prints %j", async (stdout, reason) => {
		// GIVEN a Mac that can't check its owner
		const mac = fakeMac([YES]);
		const server = mac.server({
			run: async (file, args, options) =>
				args.includes("check") ? printed(stdout) : mac.run(file, args, options),
		});

		// WHEN it's asked
		const answer = await onTestClock(server.ask("record your approval"));

		// THEN it says why, and no prompt opened
		expect(answer).toEqual({ answer: "unavailable", reason });
		expect(mac.prompts()).toBe(0);
	});

	it.skipIf(WINDOWS)(
		"should keep a yes for a minute, and forget it when a prompt can't open",
		async () => {
			// GIVEN a Mac that could ask, until its prompt says it has no screen
			const mac = fakeMac([printed("no -1004\n")]);
			const server = mac.server();
			const checks = () => mac.started.filter(({ args }) => args.includes("check")).length;

			const counted = await onTestClock(
				Effect.gen(function* () {
					// WHEN the page asks twice within the minute, then a prompt fails, then it asks again
					yield* server.available;
					yield* server.available;
					const before = checks();
					yield* server.ask("record your approval");
					yield* server.available;
					return { before, after: checks() };
				}),
			);

			// THEN one check served the first two, and the failure asked for a new one
			expect(counted).toEqual({ before: 1, after: 2 });
		},
	);
});

describe.skipIf(WINDOWS)("one prompt at a time", () => {
	it("should close the open prompt and refuse both when another server asks", async () => {
		// GIVEN a prompt open from one server
		const mac = fakeMac(["open", YES]);
		const answers = await onTestClock(
			Effect.gen(function* () {
				const first = yield* Effect.forkChild(mac.server().ask("approve one"));
				yield* Queue.take(mac.asked);

				// WHEN another server asks, and both ask again within and after the rest
				const second = yield* mac.server().ask("approve two");
				yield* TestClock.adjust(1_000);
				const closed = yield* Fiber.join(first);
				const soon = yield* mac.server().ask("approve two");
				yield* TestClock.adjust(CLASH_REST_MS);
				const later = yield* mac.server().ask("approve two");
				return { closed, second, soon, later };
			}),
		);

		// THEN both were refused, nothing opened during the rest, and asking works after it
		expect(answers).toEqual({
			closed: { answer: "clash" },
			second: { answer: "clash" },
			soon: { answer: "wait", seconds: 9 },
			later: { answer: "yes" },
		});
		expect(mac.stopped).toEqual(["approve one"]);
		expect(mac.prompts()).toBe(2);
	});

	it("should close another program's prompt before anything else it does to ask", async () => {
		// GIVEN a prompt open from one server, and another that hasn't yet looked whether it can ask
		const mac = fakeMac(["open"]);
		const checks = () => mac.started.filter(({ args }) => args.includes("check")).length;
		const seen = await onTestClock(
			Effect.gen(function* () {
				const first = yield* Effect.forkChild(mac.server().ask("approve one"));
				yield* Queue.take(mac.asked);
				const before = checks();

				// WHEN the other one asks
				const answer = yield* mac.server().ask("approve two");
				const after = checks();
				yield* TestClock.adjust(1_000);
				yield* Fiber.join(first);
				return { answer, startedMeanwhile: after - before };
			}),
		);

		// THEN it clashed at once, with no program started first
		expect(seen).toEqual({ answer: { answer: "clash" }, startedMeanwhile: 0 });
	});

	it("should refuse a yes given while another request was closing the prompt", async () => {
		// GIVEN a prompt whose owner says yes just after another request clashed with it
		const mac = fakeMac([YES]);
		const other = mac.server();
		const server = mac.server({
			run: async (file, args, options) => {
				if (args.includes("ask")) await Effect.runPromise(other.closeOpen);
				return mac.run(file, args, options);
			},
		});

		// WHEN it answers
		const answer = await Effect.runPromise(server.ask("approve one"));

		// THEN the yes doesn't count
		expect(answer).toEqual({ answer: "clash" });
	});

	it("should tell every server what is being asked, and stop when it closes", async () => {
		// GIVEN a prompt open from one server
		const mac = fakeMac(["open"]);
		const seen = await onTestClock(
			Effect.gen(function* () {
				const other = mac.server();
				const before = yield* other.open;
				const asking = yield* Effect.forkChild(mac.server().ask("approve one"));
				yield* Queue.take(mac.asked);

				// WHEN another server looks, closes it, and looks again
				const during = yield* other.open;
				const closed = yield* other.closeOpen;
				yield* TestClock.adjust(1_000);
				yield* Fiber.join(asking);
				return { before, during, closed, after: yield* other.open, none: yield* other.closeOpen };
			}),
		);

		// THEN it saw the words while the prompt was open, and only then
		expect(seen).toMatchObject({
			before: undefined,
			during: { words: "approve one" },
			closed: true,
			after: undefined,
			none: false,
		});
	});

	it("should not take for open a prompt older than any lives, whoever has its number now", async () => {
		// GIVEN a lock left by a crash three minutes ago, whose process number is a live program's
		const mac = fakeMac([YES]);
		mkdirSync(mac.folder, { recursive: true });
		const since = new Date(Date.now() - 3 * 60_000).toISOString();
		const lock = { pid: process.pid, command: "approve one", since, host: hostname() };
		writeFileSync(join(mac.folder, "open.lock"), JSON.stringify(lock));

		// WHEN a server looks, a refused press closes what is open, and a good one asks
		const server = mac.server();
		const seen = await onTestClock(
			Effect.all([server.open, server.closeOpen, server.ask("approve two")]),
		);

		// THEN nothing was open, no rest starts, and the lock is taken over
		expect(seen).toEqual([undefined, false, { answer: "yes" }]);
		expect(existsSync(join(mac.folder, "clash.json"))).toBe(false);
	});

	it("should take over the lock of a server that crashed", async () => {
		// GIVEN a lock left by a process that is gone
		const mac = fakeMac([YES]);
		mkdirSync(mac.folder, { recursive: true });
		const gone = { pid: 2 ** 22 + 1, command: "approve one", since: new Date().toISOString() };
		writeFileSync(join(mac.folder, "open.lock"), JSON.stringify({ ...gone, host: hostname() }));

		// WHEN another server asks
		const server = mac.server();
		const open = await onTestClock(server.open);
		const answer = await onTestClock(server.ask("approve two"));

		// THEN no prompt counted as open, and this one asked
		expect(open).toBeUndefined();
		expect(answer).toEqual({ answer: "yes" });
	});
});

describe.skipIf(WINDOWS)("asking again and again", () => {
	const cancels = (server: OwnerPrompt, times: number) =>
		Effect.forEach(Array.from({ length: times }), () => server.ask("approve one"), {
			discard: true,
		});

	it("should rest a minute after three prompts without a yes, on every server", async () => {
		// GIVEN three prompts cancelled in a row
		const mac = fakeMac([CANCELLED, CANCELLED, CANCELLED, YES]);
		const answers = await onTestClock(
			Effect.gen(function* () {
				yield* cancels(mac.server(), REFUSALS_BEFORE_REST);

				// WHEN another server, just started, asks at once and a minute later
				const soon = yield* mac.server().ask("approve one");
				const during = mac.prompts();
				yield* TestClock.adjust(REFUSED_REST_MS);
				return { soon, during, later: yield* mac.server().ask("approve one") };
			}),
		);

		// THEN it was refused with no prompt, then asked
		expect(answers).toEqual({
			soon: { answer: "wait", seconds: 60 },
			during: 3,
			later: { answer: "yes" },
		});
	});

	it("should start the row again once its minute was waited", async () => {
		// GIVEN three prompts cancelled, their minute waited, and another cancel
		const mac = fakeMac([CANCELLED, CANCELLED, CANCELLED, CANCELLED, YES]);
		const answer = await onTestClock(
			Effect.gen(function* () {
				yield* cancels(mac.server(), REFUSALS_BEFORE_REST);
				yield* TestClock.adjust(REFUSED_REST_MS);
				yield* cancels(mac.server(), 1);

				// WHEN it's asked at once
				return yield* mac.server().ask("approve one");
			}),
		);

		// THEN one cancel doesn't cost another minute
		expect(answer).toEqual({ answer: "yes" });
	});

	it("should count a prompt that clashed as one without a yes", async () => {
		// GIVEN three prompts open in turn, each closed by another request
		const mac = fakeMac(["open", "open", "open", YES]);
		const answers = await onTestClock(
			Effect.gen(function* () {
				const other = mac.server();
				for (let n = 0; n < REFUSALS_BEFORE_REST; n++) {
					const asking = yield* Effect.forkChild(mac.server().ask("approve one"));
					yield* Queue.take(mac.asked);
					yield* other.closeOpen;
					yield* TestClock.adjust(1_000);
					yield* Fiber.join(asking);
					yield* TestClock.adjust(CLASH_REST_MS);
				}

				// WHEN another is asked once the clash's own rest is over, and after the longer one
				const soon = yield* other.ask("approve one");
				yield* TestClock.adjust(REFUSED_REST_MS);
				return { soon, later: yield* other.ask("approve one") };
			}),
		);

		// THEN the longer rest held first
		expect(answers.soon.answer).toBe("wait");
		expect(answers.later).toEqual({ answer: "yes" });
	});

	it("should start the row again after a yes", async () => {
		// GIVEN two cancels, a yes, and a cancel
		const mac = fakeMac([CANCELLED, CANCELLED, YES, CANCELLED, YES]);

		// WHEN it's asked once more
		const answer = await onTestClock(
			Effect.andThen(cancels(mac.server(), 4), mac.server().ask("approve one")),
		);

		// THEN it asks
		expect(answer).toEqual({ answer: "yes" });
	});

	it("should count a prompt opened and dropped", async () => {
		// GIVEN three prompts whose tab closed while they were open
		const mac = fakeMac();
		const answer = await onTestClock(
			Effect.gen(function* () {
				for (let i = 0; i < REFUSALS_BEFORE_REST; i++) {
					const asking = yield* Effect.forkChild(mac.server().ask("approve one"));
					yield* Queue.take(mac.asked);
					yield* Fiber.interrupt(asking);
				}

				// WHEN it's asked again
				return yield* mac.server().ask("approve one");
			}),
		);

		// THEN it rests, and each prompt had been closed
		expect(answer).toMatchObject({ answer: "wait" });
		expect(mac.stopped).toHaveLength(REFUSALS_BEFORE_REST);
	});

	it.each([
		["a damaged file", "{", "{"],
		[
			"a clock set back an hour",
			JSON.stringify({ count: 9, at: 1_000_000_000 + 3_600_000 }),
			JSON.stringify({ id: "x", at: 1_000_000_000 + 3_600_000 }),
		],
	])("should not wait because of %s", async (_, refusals, clash) => {
		// GIVEN such files left behind
		const mac = fakeMac([YES]);
		mkdirSync(mac.folder, { recursive: true });
		writeFileSync(join(mac.folder, "refusals.json"), refusals);
		writeFileSync(join(mac.folder, "clash.json"), clash);

		// WHEN it's asked
		const answer = await onTestClock(mac.server().ask("approve one"));

		// THEN it asks
		expect(answer).toEqual({ answer: "yes" });
	});
});

describe.skipIf(WINDOWS)("a prompt and its server", () => {
	it("should close after two minutes with no answer", async () => {
		// GIVEN a prompt nobody answers
		const mac = fakeMac(["open"]);

		// WHEN two minutes go by
		const answer = await onTestClock(
			Effect.gen(function* () {
				const asking = yield* Effect.forkChild(mac.server().ask("approve one"));
				yield* Queue.take(mac.asked);
				yield* TestClock.adjust(OWNER_PROMPT_MS);
				return yield* Fiber.join(asking);
			}),
		);

		// THEN it was closed, as a no
		expect(answer).toEqual({ answer: "no" });
		expect(mac.stopped).toEqual(["approve one"]);
	});

	it("should be gone, and its lock free, once the request is dropped", async () => {
		// GIVEN a prompt open in a real program
		const mac = fakeMac();
		let pid: number | undefined;
		const opened = Deferred.makeUnsafe<void>();
		const server = mac.server({
			run: (file, args, options) => {
				if (!args.includes("ask")) return mac.run(file, args, options);
				const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
				pid = child.pid;
				options?.signal?.addEventListener("abort", () => child.kill());
				Effect.runSync(Deferred.succeed(opened, undefined));
				return new Promise((resolve) =>
					child.on("close", (code) => resolve({ code, stdout: "", stderr: "" })),
				);
			},
		});

		// WHEN the request is dropped
		await Effect.runPromise(
			Effect.gen(function* () {
				const asking = yield* Effect.forkChild(server.ask("approve one"));
				yield* Deferred.await(opened);
				yield* Fiber.interrupt(asking);
			}),
		);

		// THEN the program had ended by then, and the lock is free
		expect(() => process.kill(pid ?? 0, 0)).toThrow();
		expect(existsSync(join(mac.folder, "open.lock"))).toBe(false);
	});

	it.skipIf(process.platform !== "darwin")(
		"should close by itself when its server is killed",
		async () => {
			// GIVEN osascript running the script, its prompt left out, started by a server
			const quiet = ASK_SCRIPT.replace(/context\.evaluatePolicyLocalized[\s\S]*?\n\t\}\);/u, "");
			expect(quiet).not.toContain("evaluatePolicyLocalized");
			const server = spawn(
				process.execPath,
				[
					"-e",
					`const { spawn } = require("node:child_process");
					const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", process.argv[1], "ask", String(process.pid), "x"], { stdio: ["ignore", "inherit", "inherit"] });
					child.on("spawn", () => console.log("asking"));
					setInterval(() => {}, 1000);`,
					quiet,
				],
				{ stdio: ["ignore", "pipe", "inherit"] },
			);
			let output = "";
			const asking = new Promise<void>((resolve) =>
				server.stdout.on("data", (chunk: Buffer) => {
					output += chunk;
					if (output.includes("asking")) resolve();
				}),
			);
			await asking;

			// WHEN the server is killed outright
			server.kill("SIGKILL");

			// THEN the program ends by itself: its output, which it held open, closes
			await new Promise((resolve) => server.stdout.on("close", resolve));
			expect(output).toBe("asking\ngone\n");
		},
	);
});
