import { describe, expect, it } from "vitest";
import { confirmDecisionWith, dialogAnswer } from "./confirm-decision.ts";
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
		await dialogAnswer(run, question);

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
		expect(await dialogAnswer(confirmed, "q")).toBe("yes");
		expect(await dialogAnswer(cancelled, "q")).toBe("no");
		expect(await dialogAnswer(gaveUp, "q")).toBe("no");
	});

	it("should say it couldn't ask when there's no screen or no osascript", async () => {
		// GIVEN an osascript that fails for another reason, and none at all
		const noScreen = fakeRun({ code: 1, stdout: "", stderr: "No user interaction allowed." }).run;
		const missing = fakeRun(new Error("spawn osascript ENOENT")).run;

		// WHEN each is asked
		// THEN neither gives an answer
		expect(await dialogAnswer(noScreen, "q")).toBeUndefined();
		expect(await dialogAnswer(missing, "q")).toBeUndefined();
	});
});

describe("confirmDecisionWith", () => {
	const askedInTerminal = () => {
		const questions: Array<string> = [];
		const ask = async (question: string) => {
			questions.push(question);
			return "yes" as const;
		};
		return { questions, ask };
	};

	it("should use the dialog on a Mac at its screen", async () => {
		// GIVEN macOS outside SSH
		const { run, calls } = fakeRun(CONFIRMED);
		const terminal = askedInTerminal();
		const confirm = confirmDecisionWith({ platform: "darwin", env: {}, run, ask: terminal.ask });

		// WHEN a decision is confirmed
		const answer = await confirm("q");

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
			await confirmDecisionWith({ platform, env, run, ask: terminal.ask })("q");

			// THEN the terminal was asked
			expect(terminal.questions, `${platform} ${JSON.stringify(env)}`).toEqual(["q"]);
		}
	});
});
