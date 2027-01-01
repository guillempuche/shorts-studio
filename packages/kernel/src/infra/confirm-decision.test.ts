import { PassThrough, Writable } from "node:stream";
import { Effect, Fiber } from "effect";
import { describe, expect, it, vi } from "vitest";
import { confirmDecisionWith, dialogAnswer, terminalAnswer } from "./confirm-decision.ts";
import type { RunResult } from "./process.ts";

/** A fake `osascript` that answers with `result`, and records what it was run with. */
const fakeRun = (result: RunResult | Error) => {
	const calls: Array<{ file: string; args: ReadonlyArray<string> }> = [];
	const run = async (file: string, args: ReadonlyArray<string>) => {
		calls.push({ file, args });
		if (result instanceof Error) throw result;
		return result;
	};
	return { run, calls };
};

const CONFIRMED: RunResult = {
	code: 0,
	stdout: "button returned:Confirm, gave up:false\n",
	stderr: "",
};

describe("dialogAnswer", () => {
	it("should pass the question as the script's argument, never inside the script", async () => {
		// GIVEN a question holding quotes and AppleScript, as a note might
		const question = `post review --note 'say "hi"' & do shell script "x"`;
		const { run, calls } = fakeRun(CONFIRMED);

		// WHEN the dialog asks it
		await Effect.runPromise(dialogAnswer(run, question));

		// THEN the question is the last argument, and no -e line holds it
		const [call] = calls;
		expect(call?.file).toBe("osascript");
		expect(call?.args.at(-1)).toBe(question);
		const script = call?.args.filter((_, i, all) => all[i - 1] === "-e") ?? [];
		expect(script.some((line) => line.includes("say"))).toBe(false);
	});

	it("should read Confirm as yes, and Cancel or giving up as no", async () => {
		// GIVEN the three ways the dialog can end
		const confirmed = fakeRun(CONFIRMED).run;
		const cancelled = fakeRun({
			code: 1,
			stdout: "",
			stderr: "execution error: User canceled. (-128)",
		}).run;
		const gaveUp = fakeRun({ code: 0, stdout: "button returned:, gave up:true\n", stderr: "" }).run;

		// WHEN each is asked
		// THEN only Confirm is a yes
		expect(await Effect.runPromise(dialogAnswer(confirmed, "q"))).toBe("yes");
		expect(await Effect.runPromise(dialogAnswer(cancelled, "q"))).toBe("no");
		expect(await Effect.runPromise(dialogAnswer(gaveUp, "q"))).toBe("no");
	});

	it("should say it couldn't ask when there's no screen or no osascript", async () => {
		// GIVEN an osascript that fails for another reason, and none at all
		const noScreen = fakeRun({ code: 1, stdout: "", stderr: "No user interaction allowed." }).run;
		const missing = fakeRun(new Error("spawn osascript ENOENT")).run;

		// WHEN each is asked
		// THEN neither gives an answer
		expect(await Effect.runPromise(dialogAnswer(noScreen, "q"))).toBeUndefined();
		expect(await Effect.runPromise(dialogAnswer(missing, "q"))).toBeUndefined();
	});
});

describe("terminalAnswer", () => {
	/** A terminal whose person types the next of `answers` each time they're asked. */
	const typing = (...answers: ReadonlyArray<string>) => {
		const input = new PassThrough();
		const questions: Array<string> = [];
		const output = new Writable({
			write: (chunk, _, done) => {
				questions.push(String(chunk));
				const answer = answers[questions.length - 1];
				// Typed a moment later, as a person would.
				if (answer !== undefined) setImmediate(() => input.write(answer));
				done();
			},
		});
		return { input, output, questions };
	};

	it("should read each answer when one question follows another", async () => {
		// GIVEN a person who says yes, then no, then yes in capitals
		const terminal = typing("yes\n", "no\n", " YES \n");

		// WHEN three posts with notes are asked about, one after another
		const answers = await Effect.runPromise(
			Effect.forEach(["a", "b", "c"], (question) => terminalAnswer(question, terminal)),
		);

		// THEN each got its own answer, and nothing reads the terminal any more
		expect(answers).toEqual(["yes", "no", "yes"]);
		expect(terminal.questions).toHaveLength(3);
		expect(terminal.input.isPaused()).toBe(true);
	});

	it("should take a closed terminal as no, for that question and the next", async () => {
		// GIVEN a person who closes the input (Ctrl-D) in place of answering
		const terminal = typing();

		// WHEN they're asked twice
		const asking = Effect.runPromise(
			Effect.forEach(["a", "b"], (question) => terminalAnswer(question, terminal)),
		);
		terminal.input.end();

		// THEN both are a no, and neither waits for an answer that can't come
		expect(await asking).toEqual(["no", "no"]);
	});

	it("should stop reading when the run is stopped", async () => {
		// GIVEN a question nobody answers
		const terminal = typing();
		const asking = Effect.runFork(terminalAnswer("a", terminal));
		await vi.waitUntil(() => terminal.questions.length === 1);

		// WHEN Ctrl-C stops the run
		await Effect.runPromise(Fiber.interrupt(asking));

		// THEN the terminal is let go, so the program can end
		expect(terminal.input.isPaused()).toBe(true);
	});
});

describe("stopping the run while the dialog is open", () => {
	it("should close the dialog, and not ask in the terminal instead", async () => {
		// GIVEN a dialog nobody answers, which ends once it's told to stop
		const opened = Promise.withResolvers<void>();
		let closed = false;
		const run = (_: string, __: ReadonlyArray<string>, { signal }: { signal: AbortSignal }) =>
			new Promise<RunResult>((resolve) => {
				signal.addEventListener("abort", () => {
					closed = true;
					resolve({ code: null, stdout: "", stderr: "" });
				});
				opened.resolve();
			});
		let askedInTerminal = false;
		const ask = () =>
			Effect.sync(() => {
				askedInTerminal = true;
				return "yes" as const;
			});

		// WHEN Ctrl-C stops the run
		const asking = Effect.runFork(
			confirmDecisionWith({ platform: "darwin", env: {}, run, ask })("q"),
		);
		await opened.promise;
		await Effect.runPromise(Fiber.interrupt(asking));

		// THEN the dialog is closed, and no other question opens
		expect(closed).toBe(true);
		expect(askedInTerminal).toBe(false);
	});
});

describe("confirmDecisionWith", () => {
	const askedInTerminal = () => {
		const questions: Array<string> = [];
		const ask = (question: string) =>
			Effect.sync(() => {
				questions.push(question);
				return "yes" as const;
			});
		return { questions, ask };
	};

	it("should use the dialog on a Mac at its screen", async () => {
		// GIVEN macOS outside SSH
		const { run, calls } = fakeRun(CONFIRMED);
		const terminal = askedInTerminal();
		const confirm = confirmDecisionWith({ platform: "darwin", env: {}, run, ask: terminal.ask });

		// WHEN a decision is confirmed
		const answer = await Effect.runPromise(confirm("q"));

		// THEN the dialog answered, and the terminal wasn't asked
		expect(answer).toBe("yes");
		expect(calls).toHaveLength(1);
		expect(terminal.questions).toHaveLength(0);
	});

	it("should ask in the terminal over SSH, on other systems, and when the dialog can't open", async () => {
		// GIVEN the three cases without a usable dialog
		const cases = [
			{
				platform: "darwin" as const,
				env: { SSH_CONNECTION: "1.2.3.4 5 6.7.8.9 22" },
				result: CONFIRMED,
			},
			{ platform: "linux" as const, env: {}, result: CONFIRMED },
			{ platform: "darwin" as const, env: {}, result: new Error("ENOENT") },
		];
		for (const { platform, env, result } of cases) {
			const { run } = fakeRun(result);
			const terminal = askedInTerminal();

			// WHEN a decision is confirmed
			await Effect.runPromise(confirmDecisionWith({ platform, env, run, ask: terminal.ask })("q"));

			// THEN the terminal was asked
			expect(terminal.questions, `${platform} ${JSON.stringify(env)}`).toEqual(["q"]);
		}
	});
});
