import { describe, expect, it } from "vitest";
import {
	batchOf,
	bytesOf,
	type Choices,
	cardsOf,
	commandOf,
	entryKey,
	fallbackReason,
	type InboxEntry,
	isDecided,
	keptChoices,
	noteMoment,
	type PostView,
	summaryLine,
	textOf,
} from "./model.ts";
import golden from "./test/signed-review-batch.json" with { type: "json" };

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
} satisfies InboxEntry;
const DRAFT = {
	kind: "draft",
	post: "demo",
	version: "d1",
	notes: [
		{ id: "n1", at: "t", frame: 99, beat: 2, draftHash: "d1", text: "too dark" },
		{ id: "n2", at: "t", frame: 12, draftHash: "d1", text: "cut sooner" },
	],
} satisfies InboxEntry;
const ATTEMPTS = {
	kind: "attempts",
	post: "demo",
	beat: 2,
	version: "aaaaaaaaaaaa",
	candidates: [
		{ id: "bbbbbbbbbbbb", at: "t", model: "m" },
		{ id: "cccccccccccc", at: "t", model: "m" },
	],
} satisfies InboxEntry;

const LOOK = {
	kind: "look",
	post: "demo",
	version: "l1",
	offers: [
		{ id: "dddddddddddd", world: "daylight", usd: 0.02 },
		{ id: "eeeeeeeeeeee", world: "dream", usd: 0.02 },
	],
} satisfies InboxEntry;

describe("a look to pick", () => {
	it("should sign the picked look with the looks the page showed, and say it plainly", () => {
		// GIVEN dream picked among the offered looks
		const choices: Choices = { [entryKey(LOOK)]: { look: "dream" } };

		// WHEN the batch is built
		const { items } = batchOf([LOOK], choices);

		// THEN it picks dream on the version shown, with its summary and the terminal's command
		expect(items).toEqual([{ kind: "look-pick", post: "demo", version: "l1", world: "dream" }]);
		expect(items.map(summaryLine)).toEqual(["demo: pick the look of dream for the opening"]);
		expect(items.map(commandOf)).toEqual(["shorts-studio world pick --post demo --name dream"]);
		expect(isDecided(LOOK, choices[entryKey(LOOK)])).toBe(true);
	});

	it("should put a post waiting for a look first, with scripts", () => {
		// GIVEN a draft to review, then a look to pick
		const cards = cardsOf([postWith("drafted", [DRAFT]), postWith("looking", [LOOK])]);

		// THEN the look comes first
		expect(cards.map((card) => card.post.slug)).toEqual(["looking", "drafted"]);
	});
});

describe("the review page's batch", () => {
	it("should sign the same batch signed-review's page did for the same choices", () => {
		// GIVEN the choices and entries signed-review's page turned into a batch (captured before it went)
		const entries = golden.entries as ReadonlyArray<InboxEntry>;
		const choices = golden.choices as Choices;

		// WHEN this page builds its batch
		const { items, problems } = batchOf(entries, choices);

		// THEN the text the passkey signs is the same, byte for byte, and so are the summary and commands
		expect(problems).toEqual([]);
		expect(JSON.stringify({ items })).toBe(golden.text);
		expect(items.map(summaryLine)).toEqual(golden.summary);
		expect(items.map(commandOf)).toEqual(golden.commands);
	});

	it("should put edits and decisions in, each with the version it was made on", () => {
		// GIVEN a prompt rewritten and the script approved, and a draft asked to fix, leaving one note out
		const choices: Choices = {
			[entryKey(SCRIPT)]: { decision: "approve", prompts: { 1: "a green field" } },
			[entryKey(DRAFT)]: { decision: "fix", note: "shorter", leaveNotes: ["n2"] },
		};

		// WHEN the batch is built
		const { items, problems } = batchOf([SCRIPT, DRAFT], choices);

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
				notes: ["n1"],
			},
		]);
	});

	it("should leave out a prompt left blank or unchanged, and a hook left as it was", () => {
		// GIVEN one prompt emptied, one typed back as it was, and the hook untouched
		const choices: Choices = {
			[entryKey(SCRIPT)]: { prompts: { 0: "  ", 1: "a blue sky" }, hook: "" },
		};

		// WHEN the batch is built
		const { items } = batchOf([SCRIPT], choices);

		// THEN nothing is recorded: an empty prompt can't replace one
		expect(items).toEqual([]);
	});

	it("should name two picks on one beat", () => {
		// GIVEN two attempts picked for one beat
		const choices: Choices = {
			[entryKey(ATTEMPTS)]: { verdicts: { bbbbbbbbbbbb: "pick", cccccccccccc: "pick" } },
		};

		// WHEN the batch is built
		const { problems } = batchOf([ATTEMPTS], choices);

		// THEN it's named for the user to fix
		expect(problems).toEqual(["demo: beat 2 can show one picked attempt, not 2"]);
	});

	it("should leave out entries the user made no choice on", () => {
		// WHEN nothing was chosen
		const { items } = batchOf([SCRIPT, DRAFT, ATTEMPTS], {});

		// THEN the batch is empty
		expect(items).toEqual([]);
	});
});

describe("the review page's progress", () => {
	it("should count a decision or a verdict as made, and an edit alone as not", () => {
		// GIVEN a script with only a prompt edited, a draft asked to fix, and an attempt rejected
		// THEN the script isn't decided yet, the draft and the attempts are
		expect(isDecided(SCRIPT, { prompts: { 0: "a green door" } })).toBe(false);
		expect(isDecided(DRAFT, { decision: "fix" })).toBe(true);
		expect(isDecided(ATTEMPTS, { verdicts: { cccccccccccc: "reject" } })).toBe(true);
		expect(isDecided(ATTEMPTS, undefined)).toBe(false);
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
		} as const;
		const pick = {
			kind: "judge-attempt",
			post: "demo",
			version: "x",
			attempt: "bbbbbbbbbbbb",
			verdict: "pick",
		} as const;

		// THEN each reads as the command that records the same
		expect(commandOf(review)).toBe(
			'shorts-studio post review --post demo --decision fix --note "say \\"hi\\""',
		);
		expect(commandOf(pick)).toBe("shorts-studio attempt pick --post demo --attempt bbbbbbbbbbbb");
		expect(summaryLine(pick)).toBe("demo: pick attempt bbbbbbbbbbbb");
	});

	it("should say why the page can't sign, from where it was opened to the browser", () => {
		// GIVEN the page's address, and what can sign here
		const address = { port: "4321", path: "/tok/" };
		const ready = {
			atLocalhost: true,
			canDecide: true,
			pageDecisions: true,
			passkeys: ["k"],
			browserHasPasskeys: true,
		};

		// THEN each missing piece is named, and nothing is when everything's there
		expect(fallbackReason({ ...ready, atLocalhost: false }, address)).toBe(
			"Passkeys work at localhost: open http://localhost:4321/tok/ to confirm here.",
		);
		expect(fallbackReason({ ...ready, pageDecisions: false }, address)).toContain(
			"review.pageDecisions",
		);
		expect(fallbackReason({ ...ready, passkeys: [] }, address)).toContain("review passkey add");
		expect(fallbackReason({ ...ready, browserHasPasskeys: false }, address)).toBe(
			"This browser can't use passkeys.",
		);
		expect(fallbackReason(ready, address)).toBeUndefined();
	});
});

describe("the review page's kept choices", () => {
	it("should keep the choices on entries still waiting, though their version changed", () => {
		// GIVEN a choice on the draft and one on a carousel that's gone
		const choices: Choices = {
			"draft demo": { decision: "approve" },
			"carousel demo tiktok": { decision: "fix" },
		};

		// WHEN the posts come back with a new draft version and no carousel
		const kept = keptChoices(choices, [{ ...DRAFT, version: "d2" }]);

		// THEN only the draft's choice stays
		expect(kept).toEqual({ "draft demo": { decision: "approve" } });
	});
});

/** A post as /api/posts sends it, waiting on `entries`. */
const postWith = (slug: string, entries: ReadonlyArray<InboxEntry>): PostView => ({
	slug,
	mode: "creator",
	stage: "draft",
	archived: false,
	next: "",
	decide: [],
	entries,
	board: [],
	sheets: 0,
	slides: [],
	covers: [],
	notes: { draft: [], slides: [] },
});

describe("the review page's cards", () => {
	it("should put first what the user must do first, and fold the posts with nothing waiting", () => {
		// GIVEN, in the page's order, a quiet post, a draft, a script and another quiet post
		const posts = [
			postWith("quiet-a", []),
			postWith("draft", [{ ...DRAFT, post: "draft" }]),
			postWith("script", [
				{ ...SCRIPT, post: "script" },
				{ ...DRAFT, post: "script" },
			]),
			postWith("quiet-b", []),
		];

		// WHEN the page lays out its cards
		const cards = cardsOf(posts);

		// THEN the script comes first, then the draft, then the quiet ones in their order, folded
		expect(cards.map((card) => [card.post.slug, card.folded])).toEqual([
			["script", false],
			["draft", false],
			["quiet-a", true],
			["quiet-b", true],
		]);
	});
});

describe("the moment a beat's note is saved at", () => {
	// Beat 2's frames in the draft.
	const frames = { first: 60, last: 119 };

	it("should be the paused moment when the draft is paused inside the beat", () => {
		// WHEN the draft is paused on frame 99, inside beat 2
		// THEN the note is saved at frame 99's moment
		expect(noteMoment(frames, 99)).toBe(99 / 30);
	});

	it("should be the beat's first frame when the draft is elsewhere or not paused", () => {
		// WHEN the draft is paused in another beat, or isn't paused
		// THEN the note is saved at beat 2's first frame, so the server records it on beat 2
		expect(noteMoment(frames, 10)).toBe(2);
		expect(noteMoment(frames, undefined)).toBe(2);
	});
});

describe("the review page's base64url", () => {
	it("should turn bytes into base64url and back", () => {
		// GIVEN bytes that need every character base64url changes
		const bytes = new Uint8Array([251, 255, 191, 0, 1]);

		// WHEN they go to text and back
		const text = textOf(bytes);

		// THEN the text has no padding or URL-unsafe characters, and the bytes come back
		expect(text).toBe(Buffer.from(bytes).toString("base64url"));
		expect([...bytesOf(text)]).toEqual([...bytes]);
	});
});
