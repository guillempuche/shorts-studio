import type { PlatformCopy } from "@shorts-studio/manifest";
import { PostCopy } from "@shorts-studio/manifest";
import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { captionOf, cleanHashtags, copyMarkdown, copyWarnings, lengthOf } from "./copy.ts";

describe("PostCopy", () => {
	it("should say what a hashtag is when a hand edit stores one with #", () => {
		// GIVEN post.json copy whose hashtag kept its #
		// WHEN it's read
		const result = Schema.decodeUnknownResult(PostCopy)({ tiktok: { hashtags: ["#travel"] } });

		// THEN the error says what a hashtag is
		expect(Result.isFailure(result) ? String(result.failure) : "").toContain(
			"a hashtag is one word of letters, digits and _, stored without its #",
		);
	});
});

describe("cleanHashtags", () => {
	it("should drop the # and repeats that differ only in case, keeping the first", () => {
		// GIVEN hashtags with and without #, one repeated in another case
		// WHEN they're cleaned
		const { tags, bad } = cleanHashtags(["#Travel", "budget", "travel", " #café "]);
		// THEN each is kept once, without #, in the order given
		expect(tags).toEqual(["Travel", "budget", "café"]);
		expect(bad).toEqual([]);
	});

	it("should take an accent typed two ways as one hashtag", () => {
		// GIVEN "café" with a precomposed é, then with e and a combining accent
		// WHEN they're cleaned
		const { tags } = cleanHashtags(["caf\u00e9", "cafe\u0301"]);
		// THEN it's kept once
		expect(tags).toEqual(["caf\u00e9"]);
	});

	it("should name hashtags that aren't single words", () => {
		// GIVEN two hashtags pasted as one, and one with punctuation
		// WHEN they're cleaned
		const { tags, bad } = cleanHashtags(["#travel #budget", "a-b", "ok", ""]);
		// THEN only the single word is kept, and the others are named
		expect(tags).toEqual(["ok"]);
		expect(bad).toEqual(["#travel #budget", "a-b", ""]);
	});
});

describe("captionOf", () => {
	it("should put the description, the call to action, then the hashtags", () => {
		// GIVEN copy with every caption field
		const copy: PlatformCopy = {
			description: "Paris on a budget.",
			cta: "Save it for later.",
			hashtags: ["travel", "paris"],
		};
		// WHEN its caption is built
		// THEN the parts are in pasting order, a blank line apart
		expect(captionOf(copy)).toBe("Paris on a budget.\n\nSave it for later.\n\n#travel #paris");
	});

	it("should leave out the parts that are missing", () => {
		// GIVEN copy with only hashtags
		// WHEN its caption is built
		// THEN it's just the hashtags
		expect(captionOf({ hashtags: ["travel"] })).toBe("#travel");
	});
});

describe("lengthOf", () => {
	it("should count an emoji with a skin tone as one character", () => {
		// GIVEN text with a two-code-point emoji and an accent
		// WHEN it's measured
		// THEN each counts once
		expect(lengthOf("👍🏽 café")).toBe(6);
	});
});

describe("copyWarnings", () => {
	it("should warn about six hashtags on Instagram", () => {
		// GIVEN six hashtags for Instagram
		const copy: PlatformCopy = { hashtags: ["a", "b", "c", "d", "e", "f"] };
		// WHEN its warnings are listed
		// THEN one says Instagram uses five
		expect(copyWarnings("instagram", copy)).toEqual([
			"Instagram gets 6 hashtags; it uses at most 5.",
		]);
	});

	it("should warn about a caption over the limit, counted with its hashtags", () => {
		// GIVEN a TikTok description that only goes over the limit with its hashtag
		const copy: PlatformCopy = { description: "x".repeat(2195), hashtags: ["travel"] };
		// WHEN its warnings are listed
		// THEN the caption's whole length is named
		expect(copyWarnings("tiktok", copy)).toEqual([
			"TikTok's caption is 2204 characters; it shows at most 2200.",
		]);
	});

	it("should warn about a long YouTube title and a long hook", () => {
		// GIVEN a 101-character title and a 9-word hook
		const copy: PlatformCopy = {
			title: "t".repeat(101),
			hook: "one two three four five six seven eight nine",
		};
		// WHEN its warnings are listed
		// THEN both are named
		expect(copyWarnings("youtube", copy)).toEqual([
			"YouTube's title is 101 characters; it shows at most 100.",
			"YouTube's hook has 9 words; a cover reads best with 3–7.",
		]);
	});

	it("should say nothing when the copy fits", () => {
		// GIVEN short copy
		// WHEN its warnings are listed
		// THEN there are none
		expect(copyWarnings("instagram", { hook: "Paris for 40 euros", description: "Hi" })).toEqual(
			[],
		);
	});
});

describe("copyMarkdown", () => {
	it("should give one section per platform, in a fixed order", () => {
		// GIVEN copy for TikTok and YouTube, given in that order
		// WHEN copy.md is written
		const text = copyMarkdown({
			youtube: { title: "Paris for 40 euros", description: "How." },
			tiktok: { hook: "Paris?", hashtags: ["travel"] },
		});
		// THEN TikTok comes before YouTube, each with its text as it's pasted
		expect(text).toBe(
			[
				"## TikTok",
				"Cover hook: Paris?",
				"",
				"#travel",
				"",
				"## YouTube",
				"Title: Paris for 40 euros",
				"",
				"How.",
				"",
			].join("\n"),
		);
	});
});
