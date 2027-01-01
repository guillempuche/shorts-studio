import type { BatchItem, InboxEntry, PostView } from "@shorts-studio/review-contract";
import { describe, expect, it } from "vitest";
import {
	againWords,
	askWords,
	batchOf,
	bytesOf,
	type Choice,
	type Choices,
	cardsOf,
	choiceOn,
	choosableOf,
	commandOf,
	endingOf,
	entryKey,
	fallbackReason,
	foreignWords,
	hasEdits,
	heard,
	isDecided,
	keptChoices,
	noteMoment,
	saysItAll,
	storedChoices,
	summaryLine,
	textOf,
	withoutRecorded,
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
		{ id: "dddddddddddd", world: "daylight", cost: "$0.02" },
		{ id: "eeeeeeeeeeee", world: "dream", cost: "$0.02" },
	],
} satisfies InboxEntry;

/** `choices` as the user made them on `entries` as they are. */
const madeOn = (entries: ReadonlyArray<InboxEntry>, choices: Choices): Choices =>
	Object.fromEntries(
		entries.flatMap((entry) => {
			const choice = choices[entryKey(entry)];
			return choice === undefined ? [] : [[entryKey(entry), choiceOn(entry, undefined, choice)]];
		}),
	);

describe("a look to pick", () => {
	it("should sign the picked look with the looks the page showed, and say it plainly", () => {
		// GIVEN dream picked among the offered looks
		const choices: Choices = { [entryKey(LOOK)]: { look: "dream" } };

		// WHEN the batch is built
		const { items } = batchOf([LOOK], madeOn([LOOK], choices));

		// THEN it picks dream on the version shown, with its summary and the terminal's command
		expect(items).toEqual([{ kind: "look-pick", post: "demo", version: "l1", world: "dream" }]);
		expect(items.map((item) => summaryLine(item, item.post))).toEqual([
			"demo: pick the look of dream for the opening",
		]);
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
		const { items, problems } = batchOf(entries, madeOn(entries, choices));

		// THEN the text the passkey signs is the same, byte for byte, and so are the summary and commands
		expect(problems).toEqual([]);
		expect(JSON.stringify({ items })).toBe(golden.text);
		expect(items.map((item) => summaryLine(item, item.post))).toEqual(golden.summary);
		expect(items.map(commandOf)).toEqual(golden.commands);
	});

	it("should put edits and decisions in, each with the version it was made on", () => {
		// GIVEN a prompt rewritten and the script approved, and a draft asked to fix, leaving one note out
		const choices: Choices = {
			[entryKey(SCRIPT)]: { decision: "approve", prompts: { 1: "a green field" } },
			[entryKey(DRAFT)]: { decision: "fix", note: "shorter", leaveNotes: ["n2"] },
		};

		// WHEN the batch is built
		const { items, problems } = batchOf([SCRIPT, DRAFT], madeOn([SCRIPT, DRAFT], choices));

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
		const { items } = batchOf([SCRIPT], madeOn([SCRIPT], choices));

		// THEN nothing is recorded: an empty prompt can't replace one
		expect(items).toEqual([]);
	});

	it("should name two picks on one beat", () => {
		// GIVEN two attempts picked for one beat
		const choices: Choices = {
			[entryKey(ATTEMPTS)]: { verdicts: { bbbbbbbbbbbb: "pick", cccccccccccc: "pick" } },
		};

		// WHEN the batch is built
		const { problems } = batchOf([ATTEMPTS], madeOn([ATTEMPTS], choices));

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

describe("a script to approve again", () => {
	const AGAIN = {
		...SCRIPT,
		again: { changed: [{ kind: "world", name: "dream" }], remakes: [] },
	} satisfies InboxEntry;

	it("should be the user's to choose beside what waits, though nothing counts it", () => {
		// GIVEN a post whose draft waits, with its script to approve again apart
		const post = { ...postWith("demo", [DRAFT]), again: AGAIN };

		// THEN the page takes choices on both, and names it apart from a first approval
		expect(choosableOf(post)).toEqual([DRAFT, AGAIN]);
		expect(choosableOf(postWith("demo", [DRAFT]))).toEqual([DRAFT]);
	});

	it("should send only the approval, never text typed before it was approved", () => {
		// GIVEN edits kept from when the script could be edited
		const typed: Choice = { text: "New.", hook: "New hook", prompts: { 1: "a green field" } };
		const batch = (choice: Choice) =>
			batchOf([AGAIN], madeOn([AGAIN], { [entryKey(AGAIN)]: choice }));

		// THEN they aren't sent, with the approval or without
		expect(batch(typed).items).toEqual([]);
		const approved = batch({ ...typed, decision: "approve" });
		expect(approved.items).toEqual([{ kind: "approve-script", post: "demo", version: "v1" }]);
		// AND the summary says it's again
		expect(approved.approvedBefore).toEqual(["demo"]);
		expect(summaryLine(approved.items[0] as BatchItem, "The door", true)).toContain(
			"approve the script again",
		);
	});

	it("should say what changed, what waits, and which images it would cost", () => {
		// GIVEN pictures and a voice changed
		const maria = { kind: "character", name: "maria" } as const;
		const deep = { kind: "voice", name: "deep" } as const;

		// THEN what waits says so, and what doesn't leaves it to the user
		expect(againWords({ changed: [maria], remakes: [] }, true)).toBe(
			"Maria's pictures changed since you approved this script, so nothing more is made with them until you approve it again.",
		);
		expect(againWords({ changed: [deep], remakes: [] }, false)).toBe(
			"The voice deep changed since you approved this script. Approve it again only if you want a new voice-over made.",
		);
		expect(againWords({ changed: [maria, deep], remakes: [1, 3] }, false)).toBe(
			"Maria's pictures and the voice deep changed since you approved this script. Approve it again only if you want new images and a new voice-over made. Approving it again means new images for beats 1 and 3, at a new cost.",
		);
		expect(againWords({ changed: [maria], remakes: [2] }, true)).toMatch(
			/new images for beat 2, at a new cost\.$/u,
		);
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
		expect(summaryLine(pick, "The door")).toBe("The door: pick attempt bbbbbbbbbbbb");
	});

	it("should say why the page can't sign, from where it was opened to the browser", () => {
		// GIVEN the page's address, and what can sign here
		const address = { port: "4321", path: "/tok/" };
		const ready = {
			atLocalhost: true,
			pageDecisions: true,
			confirmWith: "passkey",
			browserHasPasskeys: true,
		} as const;
		const nothing = { atLocalhost: true, pageDecisions: true, browserHasPasskeys: true };

		// THEN each missing piece is named, and nothing is when everything's there
		expect(fallbackReason({ ...ready, atLocalhost: false }, address)).toBe(
			"Passkeys work at localhost: open http://localhost:4321/tok/ to confirm here.",
		);
		expect(fallbackReason({ ...ready, pageDecisions: false }, address)).toContain(
			"review.pageDecisions",
		);
		expect(fallbackReason({ ...nothing, why: "only a Mac can ask." }, address)).toBe(
			"No passkey is enrolled, and only a Mac can ask. A passkey works too: run shorts-studio review passkey add in your own terminal, once.",
		);
		expect(fallbackReason({ ...ready, browserHasPasskeys: false }, address)).toBe(
			"This browser can't use passkeys.",
		);
		expect(fallbackReason(ready, address)).toBeUndefined();
	});

	it("should confirm with the Mac at any address, in a browser without passkeys", () => {
		// GIVEN a Mac that asks its owner, and the page at 127.0.0.1
		const confirming = {
			pageDecisions: true,
			confirmWith: "computer",
			atLocalhost: false,
			browserHasPasskeys: false,
		} as const;

		// THEN nothing is missing
		expect(fallbackReason(confirming, { port: "4321", path: "/tok/" })).toBeUndefined();
	});
});

describe("the review page's kept choices", () => {
	it("should drop a decision once its entry changed, keeping the text the user typed", () => {
		// GIVEN a draft approved with a note, and a script approved with a rewritten prompt
		const choices = madeOn([SCRIPT, DRAFT], {
			[entryKey(SCRIPT)]: { decision: "approve", prompts: { 0: "a green door" } },
			[entryKey(DRAFT)]: { decision: "approve", note: "love it" },
		});

		// WHEN both come back changed, also as a reload would read them
		const now = [
			{ ...SCRIPT, version: "v2" },
			{ ...DRAFT, version: "d2" },
		];
		const kept = keptChoices(storedChoices(JSON.stringify(choices)), now);

		// THEN neither is decided, nothing would be sent, and the typed text is there, marked so
		expect(now.map((entry) => isDecided(entry, kept[entryKey(entry)]))).toEqual([false, false]);
		expect(batchOf(now, kept).items).toEqual([]);
		expect(kept[entryKey(SCRIPT)]).toMatchObject({ changed: true, prompts: { 0: "a green door" } });
		expect(kept[entryKey(DRAFT)]).toMatchObject({ changed: true, note: "love it" });
	});

	it("should send what the user chose again after a change, on the version they saw", () => {
		// GIVEN a rewritten prompt kept from an older script
		const now = { ...SCRIPT, version: "v2" };
		const kept = keptChoices(
			madeOn([SCRIPT], { [entryKey(SCRIPT)]: { prompts: { 0: "a green door" } } }),
			[now],
		);

		// WHEN the user ticks Approve on the new one
		const chosen = choiceOn(now, kept[entryKey(now)], { decision: "approve" });

		// THEN both go with the new version, and the page no longer says it changed
		expect(chosen.changed).toBeUndefined();
		expect(batchOf([now], { [entryKey(now)]: chosen }).items).toEqual([
			{ kind: "edit-prompt", post: "demo", version: "v2", beat: 0, prompt: "a green door" },
			{ kind: "approve-script", post: "demo", version: "v2" },
		]);
	});

	it("should send nothing chosen on another version, before the page has dropped it", () => {
		// GIVEN an approval made on the script before it changed
		const choices = madeOn([SCRIPT], { [entryKey(SCRIPT)]: { decision: "approve" } });

		// WHEN the batch is built with the changed script
		const { items } = batchOf([{ ...SCRIPT, version: "v2" }], choices);

		// THEN the approval isn't in it
		expect(items).toEqual([]);
	});

	it("should keep choices as they are while nothing changes, and drop those whose entry left", () => {
		// GIVEN a choice on the draft and one on a carousel that's gone
		const choices: Choices = {
			...madeOn([DRAFT], { [entryKey(DRAFT)]: { decision: "approve" } }),
			"carousel demo tiktok": { version: "c1", decision: "fix" as const },
		};

		// WHEN the posts are read again
		const kept = keptChoices(choices, [DRAFT]);

		// THEN only the draft's choice stays, as it was
		expect(kept).toEqual({ [entryKey(DRAFT)]: choices[entryKey(DRAFT)] });
	});

	it("should leave the choices that weren't in the recorded batch", () => {
		// GIVEN a script approved, and a note typed on a draft with no decision yet
		const choices = madeOn([SCRIPT, DRAFT], {
			[entryKey(SCRIPT)]: { decision: "approve" },
			[entryKey(DRAFT)]: { note: "the end is slow" },
		});

		// WHEN the batch is recorded
		const left = withoutRecorded(choices, batchOf([SCRIPT, DRAFT], choices).keys);

		// THEN the note is still there
		expect(Object.keys(left)).toEqual([entryKey(DRAFT)]);
	});
});

describe("the review page's edits", () => {
	it("should be none once the user typed the text back, so the agent's old text is never theirs", () => {
		// GIVEN a hook and a prompt typed and typed back, on a script the agent then rewrites
		const typed = choiceOn(SCRIPT, undefined, { hook: "x", prompts: { 0: "a red do" } });
		const back = choiceOn(SCRIPT, typed, {
			hook: "",
			prompts: { 0: "a red door" },
			text: SCRIPT.text,
		});
		const now = { ...SCRIPT, version: "v2", text: "Another script" };
		const kept = keptChoices({ [entryKey(SCRIPT)]: back }, [now]);

		// WHEN the user approves the new one
		const chosen = choiceOn(now, kept[entryKey(now)], { decision: "approve" });

		// THEN only the approval is sent
		expect(hasEdits(typed)).toBe(true);
		expect(hasEdits(back)).toBe(false);
		expect(batchOf([now], { [entryKey(now)]: chosen }).items.map((item) => item.kind)).toEqual([
			"approve-script",
		]);
	});
});

describe("the warning about a prompt the page didn't start", () => {
	const mine = { id: "1", words: "record your approval" };
	const another = { id: "2", words: "record your approval" };

	it("should leave out the page's own prompt, and no other, though it says the same", () => {
		// GIVEN a press with no prompt open before it, and the prompt the page then hears of
		const press = heard({ before: undefined }, mine);

		// THEN that one is its own, and the next one isn't, also while the page still waits
		expect(foreignWords(press, mine)).toBeUndefined();
		expect(foreignWords(heard(press, another), another)).toBe("record your approval");
		expect(foreignWords(press, undefined)).toBeUndefined();
	});

	it("should name a prompt that was open before the user pressed, or with no press at all", () => {
		// GIVEN a press while another program's prompt was open
		const press = heard({ before: another.id }, another);

		// THEN it's still a warning
		expect(foreignWords(press, another)).toBe("record your approval");
		expect(foreignWords(undefined, another)).toBe("record your approval");
	});
});

describe("the button that makes the Mac ask", () => {
	const approve: BatchItem = { kind: "approve-script", post: "demo", version: "v1" };
	const review = (decision: "approve" | "fix", notes: ReadonlyArray<string>): BatchItem => ({
		kind: "review-draft",
		post: "demo",
		version: "d1",
		decision,
		notes: [...notes],
	});

	it("should ask at once for one choice, and list several or waiting notes first", () => {
		// THEN one choice needs no summary; several, or one that takes in notes, do
		expect(saysItAll([approve])).toBe(true);
		expect(saysItAll([review("approve", [])])).toBe(true);
		expect(saysItAll([approve, review("approve", [])])).toBe(false);
		expect(saysItAll([review("approve", ["n1"])])).toBe(false);
		expect(saysItAll([])).toBe(false);
	});

	it("should say Approve only when everything in it is an approval", () => {
		// THEN a request for fixes is never called an approval
		expect(askWords([approve, review("approve", [])])).toBe("Approve with Touch ID or password");
		expect(askWords([review("fix", [])])).toBe("Confirm with Touch ID or password");
		expect(askWords([approve, review("fix", [])])).toBe("Confirm with Touch ID or password");
	});

	it("should say Save when nothing in it decides, so an edit isn't taken for an approval", () => {
		// GIVEN an edit of the script and one of the hook
		const text: BatchItem = { kind: "edit-script", post: "demo", version: "v1", text: "New." };
		const hook: BatchItem = { kind: "edit-hook", post: "demo", version: "v1", hook: "New hook" };

		// THEN edits are saved, and one with its approval is confirmed
		expect(askWords([text])).toBe("Save edit with Touch ID or password");
		expect(askWords([text, hook])).toBe("Save edits with Touch ID or password");
		expect(askWords([text, approve])).toBe("Confirm with Touch ID or password");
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

describe("how a recorded confirmation ends", () => {
	const DONE = {
		title: "Recorded. Go back to your chat and say it's done.",
		lines: [],
		stays: false,
	};
	const THEN_CHAT = "When you've finished here, go back to your chat and say it's done.";
	const nameOf = (slug: string) => (slug === "demo" ? "The door" : slug);
	const slides = (platform: "tiktok" | "instagram") =>
		({
			kind: "carousel",
			post: "demo",
			platform,
			version: "r1",
			titles: [],
			notes: [],
		}) satisfies InboxEntry;
	/** What the page says once the user made `choice` on `entry`, and `after` still waits. */
	const ending = (entry: InboxEntry, choice: Choice, after: ReadonlyArray<PostView> | undefined) =>
		endingOf(batchOf([entry], madeOn([entry], { [entryKey(entry)]: choice })).items, after, nameOf);

	it("should send the user back to the chat once nothing waits for them", () => {
		// GIVEN each decision that leaves nothing on the page
		const nothing = [postWith("demo", [])];

		// THEN each ends the same way, and the message may close by itself
		expect(ending(SCRIPT, { decision: "approve" }, nothing)).toEqual(DONE);
		expect(ending(SCRIPT, { text: "New.", decision: "approve" }, nothing)).toEqual(DONE);
		expect(ending(DRAFT, { decision: "approve" }, nothing)).toEqual(DONE);
		expect(ending(DRAFT, { decision: "fix" }, nothing)).toEqual(DONE);
		expect(ending(slides("tiktok"), { decision: "reject" }, nothing)).toEqual(DONE);
	});

	it("should say an edit approved nothing, and stay until dismissed", () => {
		// GIVEN edits of the script, the hook and a prompt, with no approval
		const after = [postWith("demo", [SCRIPT])];
		const lines = ["Still to decide on The door: Script to approve.", THEN_CHAT];
		const one = { title: "Your edit is saved, but not approved yet", lines, stays: true };

		// THEN one or several say so, and what's left to do
		expect(ending(SCRIPT, { text: "New." }, after)).toEqual(one);
		expect(ending(SCRIPT, { hook: "New hook" }, after)).toEqual(one);
		expect(ending(SCRIPT, { prompts: { 1: "a green field" } }, after)).toEqual(one);
		expect(ending(SCRIPT, { text: "New.", hook: "New hook" }, after)).toEqual({
			...one,
			title: "Your edits are saved, but not approved yet",
		});
	});

	it("should name what still waits on the post after another decision on it", () => {
		// GIVEN a look picked before the script is approved, one platform's slides approved, and one of
		// a beat's two images rejected
		const left = (entry: InboxEntry, choice: Choice, after: InboxEntry) =>
			ending(entry, choice, [postWith("demo", [after])]);
		const more = (line: string) => ({
			title: "Recorded, with more to decide",
			lines: [`Still to decide on The door: ${line}.`, THEN_CHAT],
			stays: true,
		});

		// THEN each names the decision left
		expect(left(LOOK, { look: "dream" }, SCRIPT)).toEqual(more("Script to approve"));
		expect(left(slides("tiktok"), { decision: "approve" }, slides("instagram"))).toEqual(
			more("Instagram slides to review"),
		);
		expect(left(ATTEMPTS, { verdicts: { bbbbbbbbbbbb: "reject" } }, ATTEMPTS)).toEqual(
			more("Beat 2's images to judge"),
		);
	});

	it("should count a beat as settled once the user picked its image", () => {
		// GIVEN one of two images picked: the beat shows it now, and the other is still listed
		const after = {
			...ATTEMPTS,
			version: "bbbbbbbbbbbb",
			current: { id: "bbbbbbbbbbbb", at: "t", model: "m" },
			candidates: [{ id: "cccccccccccc", at: "t", model: "m" }],
		};

		// THEN nothing more is asked of the user
		expect(
			ending(ATTEMPTS, { verdicts: { bbbbbbbbbbbb: "pick" } }, [postWith("demo", [after])]),
		).toEqual(DONE);
	});

	it("should say how many other posts wait, without calling this one unfinished", () => {
		// GIVEN a script approved while one, then two other posts wait
		const approve = { decision: "approve" } as const;
		const others = [postWith("a", [SCRIPT]), postWith("b", [DRAFT])];

		// THEN the message counts them, and may close by itself
		expect(ending(SCRIPT, approve, others.slice(0, 1))).toEqual({
			title: "Recorded",
			lines: ["1 post waits for you here too.", THEN_CHAT],
			stays: false,
		});
		expect(ending(SCRIPT, approve, others).lines[0]).toBe("2 posts wait for you here too.");
	});

	it("should still say an edit isn't an approval when the posts can't be read again", () => {
		// THEN an edit says so, and a decision ends as usual
		expect(ending(SCRIPT, { text: "New." }, undefined)).toEqual({
			title: "Your edit is saved, but not approved yet",
			lines: [THEN_CHAT],
			stays: true,
		});
		expect(ending(SCRIPT, { decision: "approve" }, undefined)).toEqual(DONE);
	});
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
