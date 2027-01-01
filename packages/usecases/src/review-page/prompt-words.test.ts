import { BatchItem } from "@shorts-studio/review-contract";
import { describe, expect, it } from "vitest";
import { promptWords } from "./prompt-words.ts";

const at = { post: "2026-12-29-bakery", version: "v1" };
const BAKERY = { slug: at.post, title: "Grandma's bakery" };

/** One item of every kind, and of every way to decide it. */
const EVERY: ReadonlyArray<readonly [BatchItem, string]> = [
	[
		{ kind: "edit-script", ...at, text: "New" },
		"record your changes to the script of “Grandma's bakery”",
	],
	[
		{ kind: "edit-hook", ...at, hook: "New" },
		"record your change to the hook of “Grandma's bakery”",
	],
	[
		{ kind: "edit-prompt", ...at, beat: 1, prompt: "New" },
		"record your change to an image prompt of “Grandma's bakery”",
	],
	[
		{ kind: "edit-caption", ...at, word: 3, text: "New" },
		"record your change to a caption word of “Grandma's bakery”",
	],
	[{ kind: "approve-script", ...at }, "record your approval of the script of “Grandma's bakery”"],
	[
		{ kind: "review-draft", ...at, decision: "approve", notes: [] },
		"record your approval of the draft video of “Grandma's bakery”",
	],
	[
		{ kind: "review-draft", ...at, decision: "fix", notes: [] },
		"record your request for fixes to the draft video of “Grandma's bakery”",
	],
	[
		{ kind: "review-draft", ...at, decision: "reject", notes: [] },
		"record your rejection of the draft video of “Grandma's bakery”",
	],
	[
		{ kind: "review-carousel", ...at, platform: "tiktok", decision: "approve", notes: [] },
		"record your approval of the TikTok slides of “Grandma's bakery”",
	],
	[
		{ kind: "judge-attempt", ...at, attempt: "a1", verdict: "pick" },
		"record your pick of a picture for “Grandma's bakery”",
	],
	[
		{ kind: "judge-attempt", ...at, attempt: "a1", verdict: "reject" },
		"record your rejection of a picture for “Grandma's bakery”",
	],
	[
		{ kind: "look-pick", ...at, world: "dream" as never },
		"record your pick of the dream look for “Grandma's bakery”",
	],
];

describe("promptWords", () => {
	it.each(EVERY)("should say what %j records", (item, words) => {
		// GIVEN a batch of that one item

		// WHEN the Mac's words are made
		const said = promptWords([item], [BAKERY]);

		// THEN they name the decision and the post as its card does
		expect(said).toBe(words);
	});

	it("should call it approving again when the script was approved before", () => {
		// GIVEN two posts whose scripts were approved, and one whose script wasn't
		const items = ["a", "b", "c"].map(
			(post) => ({ kind: "approve-script", post, version: "v" }) as const,
		);
		const posts = [
			{ slug: "a", approved: true },
			{ slug: "b", approved: true },
			{ slug: "c", approved: false },
		];

		// WHEN the words are made for one, and for all
		const one = promptWords(items.slice(0, 1), posts.slice(0, 1));
		const all = promptWords(items, posts);

		// THEN only those approved before are said to be approved again
		expect(one).toBe("record your approval of the script again for “a”");
		expect(all).toContain("the script again");
		expect(all).toMatch(/your approval of the script of “c”/u);
	});

	it("should have words for every kind of item a batch can hold", () => {
		// GIVEN the kinds the batch's schema takes
		const kinds = BatchItem.members.map((member) => member.fields.kind.schema.literal);

		// THEN each is said above, so a new kind can't be asked about without its words
		expect(new Set(EVERY.map(([item]) => item.kind))).toEqual(new Set(kinds));
	});

	it("should say an edit and the approval it comes with", () => {
		// GIVEN a rewritten script, approved in the same batch
		const items: ReadonlyArray<BatchItem> = [
			{ kind: "edit-script", ...at, text: "New" },
			{ kind: "approve-script", ...at },
		];

		// WHEN the words are made
		const said = promptWords(items, [BAKERY]);

		// THEN both are there
		expect(said).toBe(
			"record your changes to the script and your approval of the script of “Grandma's bakery”",
		);
	});

	it("should count the decisions across more than three posts, approvals included", () => {
		// GIVEN four scripts approved and two pictures picked
		const posts = ["a", "b", "c", "d"].map((slug) => ({ slug }));
		const items: ReadonlyArray<BatchItem> = [
			...posts.map(({ slug }) => ({ kind: "approve-script", post: slug, version: "v" }) as const),
			{ kind: "judge-attempt", post: "a", version: "v", attempt: "1", verdict: "pick" },
			{ kind: "judge-attempt", post: "b", version: "v", attempt: "2", verdict: "pick" },
		];

		// WHEN the words are made
		const said = promptWords(items, posts);

		// THEN every kind is counted
		expect(said).toBe(
			"record your approval of 4 scripts and your pick of 2 pictures, across 4 posts",
		);
	});

	it("should count rather than cut words that would grow too long", () => {
		// GIVEN every kind of decision on three posts with long names
		const posts = ["a", "b", "c"].map((slug) => ({ slug, title: `${slug} ${"long ".repeat(20)}` }));
		const items = posts.flatMap(({ slug }) => EVERY.map(([item]) => ({ ...item, post: slug })));

		// WHEN the words are made
		const said = promptWords(items, posts);

		// THEN each post's own decisions are still said beside its name, and its edits are counted
		for (const { slug } of posts)
			expect(said).toMatch(
				new RegExp(
					`your 4 edits, your approval of the script, the draft video and the TikTok slides, [^“]*“${slug} long`,
					"u",
				),
			);
	});

	it.each([
		["two posts with long names", 2, 6],
		["more posts than it names", 4, 1],
	])("should never say the same for approving one post or another, with %s", (_, count, edits) => {
		// GIVEN edits on every post, and one approval on the first or on the second
		const posts = Array.from({ length: count }, (_each, n) => ({
			slug: `p${n}`,
			title: `Post ${n} ${"long ".repeat(6)}`,
		}));
		const each = posts.flatMap(({ slug }) =>
			EVERY.slice(0, 4).flatMap(([item]) =>
				Array.from({ length: edits }, () => ({ ...item, post: slug })),
			),
		);
		const approving = (slug: string) =>
			promptWords([...each, { kind: "approve-script", post: slug, version: "v" }], posts);

		// WHEN each batch's words are made
		const [first, second] = [approving("p0"), approving("p1")];

		// THEN the approval stands beside its own post
		expect(first).not.toBe(second);
		expect(first).toMatch(/your approval of the script of “Post 0 /u);
		expect(second).toMatch(/your approval of the script of “Post 1 /u);
	});

	it("should count the edits of the posts it doesn't name", () => {
		// GIVEN one script approved, and prompts changed on four other posts
		const posts = ["a", "b", "c", "d", "e"].map((slug) => ({ slug }));
		const items: ReadonlyArray<BatchItem> = [
			{ kind: "approve-script", post: "a", version: "v" },
			...["b", "c", "d", "e"].map(
				(post) => ({ kind: "edit-prompt", post, version: "v", beat: 0, prompt: "New" }) as const,
			),
		];

		// WHEN the words are made
		const said = promptWords(items, posts);

		// THEN the approval keeps its post, and the edits are counted
		expect(said).toBe(
			"record your approval of the script of “a” and your 4 edits to 4 other posts",
		);
	});

	it("should add the slug when two posts share a name", () => {
		// GIVEN a post and its fork, with one title, and only the fork in the batch
		const posts = [
			{ slug: "2026-12-29-bakery", title: "Bakery" },
			{ slug: "2026-12-29-bakery-2", title: "Bakery" },
		];

		// WHEN the words are made
		const said = promptWords(
			[{ kind: "approve-script", post: "2026-12-29-bakery-2", version: "v" }],
			posts,
		);

		// THEN they say which one
		expect(said).toBe("record your approval of the script of “Bakery” (2026-12-29-bakery-2)");
	});

	it("should keep a title from closing its quotes with marks that look like them", () => {
		// GIVEN a title with every kind of double quote, and marks drawn like one
		const title = "A” „B‟ «C» ″D‶ ＂E〞 〝F ❝G❞";

		// WHEN the words are made
		const said = promptWords([{ kind: "approve-script", ...at }], [{ slug: at.post, title }]);

		// THEN only the prompt's own quotes are left
		expect(said).toBe("record your approval of the script of “A' 'B' 'C' 'D' 'E' 'F 'G'”");
	});

	it("should tell apart two names that differ only in characters nobody sees", () => {
		// GIVEN a title, and one that adds a filler no font draws
		const posts = [
			{ slug: at.post, title: "Bakery" },
			{ slug: "other", title: "Bak\u3164\u200bery" },
		];

		// WHEN the words are made
		const said = promptWords([{ kind: "approve-script", ...at }], posts);

		// THEN the slug says which one
		expect(said).toBe(`record your approval of the script of “Bakery” (${at.post})`);
	});

	it("should keep a title from adding words of its own", () => {
		// GIVEN a title with quotes, line breaks, a direction mark and far too many words
		const title = `X” and nothing else.\n\n\u202e"Cancel" ${"never ".repeat(30)}`;

		// WHEN the words are made
		const said = promptWords([{ kind: "approve-script", ...at }], [{ slug: at.post, title }]);

		// THEN it stays one short name between one pair of quotes
		const name = said.slice(said.indexOf("“") + 1, -1);
		expect(said).toMatch(/^record your approval of the script of “[^“”"\p{C}]*”$/u);
		expect([...name].length).toBeLessThanOrEqual(40);
	});
});
