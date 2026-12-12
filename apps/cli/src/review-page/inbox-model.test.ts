import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { INBOX_MODEL_JS } from "./inbox-model.ts";

/** The page's model functions, run as the browser runs them. */
const model = (() => {
	const scope: Record<string, unknown> = { atob, btoa, Uint8Array };
	runInNewContext(
		`${INBOX_MODEL_JS}; this.api = { entryKey, batchOf, summaryLine, commandOf, keptChoices, bytesOf, textOf };`,
		scope,
	);
	return scope["api"] as {
		entryKey: (entry: unknown) => string;
		batchOf: (
			entries: unknown,
			choices: unknown,
		) => { items: Array<Record<string, unknown>>; problems: Array<string> };
		summaryLine: (item: unknown) => string;
		commandOf: (item: unknown) => string;
		keptChoices: (choices: unknown, entries: unknown) => Record<string, unknown>;
		bytesOf: (text: string) => Uint8Array;
		textOf: (bytes: Uint8Array) => string;
	};
})();

const SCRIPT = {
	kind: "script",
	post: "demo",
	version: "v1",
	text: "The story.",
	beats: [
		{ beat: 0, prompt: "a red door", characters: [] },
		{ beat: 1, prompt: "a blue sky", characters: [] },
	],
	pictures: [],
};
const DRAFT = {
	kind: "draft",
	post: "demo",
	version: "d1",
	notes: [
		{ id: "n1", text: "too dark" },
		{ id: "n2", text: "cut sooner" },
	],
};
const ATTEMPTS = {
	kind: "attempts",
	post: "demo",
	beat: 2,
	version: "aaaaaaaaaaaa",
	candidates: [{ id: "bbbbbbbbbbbb" }, { id: "cccccccccccc" }],
};

describe("the review page's batch", () => {
	it("should put edits and decisions in, each with the version it was made on", () => {
		// GIVEN a prompt rewritten and the script approved, and a draft asked to fix with notes
		const choices = {
			[model.entryKey(SCRIPT)]: { decision: "approve", prompts: { 1: "a green field" } },
			[model.entryKey(DRAFT)]: {
				decision: "fix",
				note: "shorter",
				beatNotes: "3: too dark\n5: wrong face",
				leaveNotes: ["n2"],
			},
		};

		// WHEN the batch is built
		const { items, problems } = model.batchOf([SCRIPT, DRAFT], choices);

		// THEN it holds the prompt edit, the approval and the review, taking in only the notes kept
		expect(problems).toEqual([]);
		expect(items).toEqual([
			{ kind: "edit-prompt", post: "demo", version: "v1", beat: 1, prompt: "a green field" },
			{ kind: "approve-script", post: "demo", version: "v1" },
			{
				kind: "review-draft",
				post: "demo",
				version: "d1",
				decision: "fix",
				note: "shorter",
				beatNotes: [
					{ beat: 3, note: "too dark" },
					{ beat: 5, note: "wrong face" },
				],
				notes: ["n1"],
			},
		]);
	});

	it("should name a beat note it can't read, and two picks on one beat", () => {
		// GIVEN a note without its beat number, and two attempts picked for one beat
		const choices = {
			[model.entryKey(DRAFT)]: { decision: "fix", beatNotes: "too dark" },
			[model.entryKey(ATTEMPTS)]: { verdicts: { bbbbbbbbbbbb: "pick", cccccccccccc: "pick" } },
		};

		// WHEN the batch is built
		const { problems } = model.batchOf([DRAFT, ATTEMPTS], choices);

		// THEN both are named for the user to fix
		expect(problems).toHaveLength(2);
		expect(problems[0]).toContain("too dark");
		expect(problems[1]).toContain("one picked attempt");
	});

	it("should leave out entries the user made no choice on", () => {
		// WHEN nothing was chosen
		const { items } = model.batchOf([SCRIPT, DRAFT, ATTEMPTS], {});

		// THEN the batch is empty
		expect(items).toEqual([]);
	});
});

describe("the review page's fallback commands", () => {
	it("should give the terminal command for each choice, quoting what the user wrote", () => {
		// GIVEN a review with a note holding quotes, and a pick
		const review = {
			kind: "review-draft",
			post: "demo",
			version: "d1",
			decision: "fix",
			note: 'say "hi"',
			notes: [],
		};
		const pick = {
			kind: "judge-attempt",
			post: "demo",
			version: "x",
			attempt: "bbbbbbbbbbbb",
			verdict: "pick",
		};

		// THEN each reads as the command that records the same
		expect(model.commandOf(review)).toBe(
			'shorts-studio post review --post demo --decision fix --note "say \\"hi\\""',
		);
		expect(model.commandOf(pick)).toBe(
			"shorts-studio attempt pick --post demo --attempt bbbbbbbbbbbb",
		);
		expect(model.summaryLine(pick)).toBe("demo: pick attempt bbbbbbbbbbbb");
	});
});

describe("the review page's kept choices", () => {
	it("should keep the choices on entries still waiting, though their version changed", () => {
		// GIVEN a choice on the draft and one on a carousel that's gone
		const choices = {
			"draft demo": { decision: "approve" },
			"carousel demo tiktok": { decision: "fix" },
		};

		// WHEN the inbox comes back with a new draft version and no carousel
		const kept = model.keptChoices(choices, [{ ...DRAFT, version: "d2" }]);

		// THEN only the draft's choice stays
		expect(kept).toEqual({ "draft demo": { decision: "approve" } });
	});
});

describe("the review page's base64url", () => {
	it("should turn bytes into base64url and back", () => {
		// GIVEN bytes that need every character base64url changes
		const bytes = new Uint8Array([251, 255, 191, 0, 1]);

		// WHEN they go to text and back
		const text = model.textOf(bytes);

		// THEN the text has no padding or URL-unsafe characters, and the bytes come back
		expect(text).toBe(Buffer.from(bytes).toString("base64url"));
		expect([...model.bytesOf(text)]).toEqual([...bytes]);
	});
});
