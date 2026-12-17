import { describe, expect, it } from "vitest";
import {
	carouselProblems,
	carouselStatusOf,
	charactersOf,
	type PhotoOfLayout,
	type SlideDraft,
	safeAreaProblems,
	slideSize,
	upscaleOf,
} from "./carousel.ts";
import { type Layout, SHIPPED_LAYOUTS } from "./layouts.ts";
import type { Carousel, CarouselRender } from "./manifest/carousel.ts";
import { DEFAULT_LOOK } from "./manifest/look-defaults.ts";

const photoOf: PhotoOfLayout = (name) =>
	SHIPPED_LAYOUTS.find((layout) => layout.name === name && layout.kind === "slide")?.photo;

const slide = (fields: Partial<SlideDraft> = {}): SlideDraft => ({
	role: "point",
	title: "Walk before nine",
	layout: "photo-bottom",
	hasPhoto: true,
	...fields,
});

/** A sound carousel of `n` slides: a hook, points, and a call to action. */
const slides = (n = 5): Array<SlideDraft> =>
	Array.from({ length: n }, (_, i) =>
		slide({ role: i === 0 ? "hook" : i === n - 1 ? "cta" : "point" }),
	);

const shipped = (name: string): Layout => {
	const layout = SHIPPED_LAYOUTS.find((l) => l.name === name);
	if (layout === undefined) throw new Error(`no layout ${name}`);
	return layout;
};

describe("carouselProblems", () => {
	it("should find nothing wrong with five sound slides", () => {
		// GIVEN a hook, three points and a call to action
		// WHEN they're checked
		// THEN there's nothing to fix
		expect(carouselProblems(slides(5), photoOf)).toEqual([]);
	});

	it("should refuse fewer than 5 and more than 10 slides", () => {
		// GIVEN carousels of 4 and 11 slides
		// WHEN they're checked
		// THEN each is named for its count
		expect(carouselProblems(slides(4), photoOf)).toEqual([
			{ where: "carousel", what: "has 4 slides; a carousel has 5 to 10" },
		]);
		expect(carouselProblems(slides(11), photoOf)[0]?.what).toBe(
			"has 11 slides; a carousel has 5 to 10",
		);
	});

	it("should want the hook first and the call to action last", () => {
		// GIVEN a carousel that opens on a point and ends on a proof
		const wrong = slides(5).map((s, i) =>
			i === 0 || i === 4 ? { ...s, role: "proof" as const } : s,
		);

		// WHEN it's checked
		// THEN both ends are named, slides numbered from 1
		expect(carouselProblems(wrong, photoOf).map((p) => p.where)).toEqual(["slide 1", "slide 5"]);
	});

	it("should name slide 3 when its English title has 12 words", () => {
		// GIVEN slide 3 with a twelve-word title
		const long = slides(5);
		long[2] = slide({ title: "one two three four five six seven eight nine ten eleven twelve" });

		// WHEN it's checked
		// THEN the problem names slide 3, the limit and how far over it is
		expect(carouselProblems(long, photoOf)).toContainEqual({
			where: "slide 3, title",
			what: "has 12 words, more than 8",
			amount: 4,
			unit: "words",
		});
	});

	it("should count characters in a Japanese title with no spaces", () => {
		// GIVEN slide 2 with 70 Japanese characters and no spaces
		const japanese = slides(5);
		japanese[1] = slide({ title: "朝".repeat(70) });

		// WHEN it's checked
		// THEN it's one word, but over the 60-character limit
		const problems = carouselProblems(japanese, photoOf);
		expect(problems).toContainEqual({
			where: "slide 2, title",
			what: "has 70 characters, more than 60",
			amount: 10,
			unit: "characters",
		});
		expect(problems.some((p) => p.unit === "words")).toBe(false);
	});

	it("should take a Catalan body at its limit, and refuse one past it", () => {
		// GIVEN a Catalan body of exactly 25 words, and one of 26
		const body = (n: number) => Array.from({ length: n }, () => "camí").join(" ");
		const atLimit = slides(5);
		atLimit[1] = slide({ body: body(25) });
		const past = slides(5);
		past[1] = slide({ body: body(26) });

		// WHEN they're checked
		// THEN 25 words pass and 26 are one too many
		expect(carouselProblems(atLimit, photoOf)).toEqual([]);
		expect(carouselProblems(past, photoOf)).toContainEqual({
			where: "slide 2, body",
			what: "has 26 words, more than 25",
			amount: 1,
			unit: "words",
		});
	});

	it("should refuse an empty title, a line break in one, and hidden reordering controls", () => {
		// GIVEN titles that are blank, broken over two lines (also by U+2028), or hold a bidi override
		const bad = slides(5);
		bad[1] = slide({ title: "   " });
		bad[2] = slide({ title: "first\nsecond" });
		bad[3] = slide({ title: "first\u2028second" });
		bad[4] = slide({ role: "cta", title: "follow \u202emore" });

		// WHEN they're checked
		const problems = carouselProblems(bad, photoOf);

		// THEN each is named
		expect(problems).toContainEqual({ where: "slide 2, title", what: "is empty" });
		expect(problems).toContainEqual({
			where: "slide 3, title",
			what: "has a line break; a title is one line",
		});
		expect(problems).toContainEqual({
			where: "slide 4, title",
			what: "has a line break; a title is one line",
		});
		expect(problems).toContainEqual({
			where: "slide 5, title",
			what: "has a hidden control that reorders the text; remove it",
		});
	});

	it("should match layouts and images: a photo layout needs one, text-only takes none", () => {
		// GIVEN a photo slide with no image, a text-only slide with one, and an unknown layout
		const mixed = slides(5);
		mixed[1] = slide({ hasPhoto: false });
		mixed[2] = slide({ layout: "text-only" });
		mixed[3] = slide({ layout: "bold-outline" });

		// WHEN they're checked
		const problems = carouselProblems(mixed, photoOf);

		// THEN each slide's mismatch is named; a caption layout isn't a slide layout
		expect(problems.map((p) => p.where)).toEqual([
			"slide 2, image",
			"slide 3, image",
			"slide 4, layout",
		]);
	});
});

describe("charactersOf", () => {
	it("should count an emoji with its skin tone as one character", () => {
		// GIVEN text with 👍🏽, two UTF-16 pairs
		// WHEN its characters are counted
		// THEN the emoji counts once
		expect(charactersOf("ok 👍🏽")).toBe(4);
	});
});

describe("upscaleOf", () => {
	it("should be 0 for a photo big enough and the share enlarged for a small one", () => {
		// GIVEN a generated 1344×2400 image and a 720×1280 phone screenshot
		// WHEN each covers a 1080×1920 slide
		// THEN the first isn't enlarged and the second is by half
		expect(upscaleOf({ width: 1344, height: 2400 }, { width: 1080, height: 1920 })).toBe(0);
		expect(upscaleOf({ width: 720, height: 1280 }, { width: 1080, height: 1920 })).toBe(0.5);
	});
});

describe("slideSize", () => {
	it("should draw TikTok at 9:16 and Instagram at its aspect", () => {
		// GIVEN each platform and aspect
		// WHEN its size is asked for
		// THEN TikTok is 1080×1920, Instagram 1080×1350 at 4:5 and 1080×1440 at 3:4
		expect(slideSize("tiktok", undefined)).toEqual({ width: 1080, height: 1920 });
		expect(slideSize("instagram", "4:5")).toEqual({ width: 1080, height: 1350 });
		expect(slideSize("instagram", "3:4")).toEqual({ width: 1080, height: 1440 });
	});
});

describe("safeAreaProblems", () => {
	it("should say how far photo-bottom's text can reach under TikTok's bottom and right", () => {
		// GIVEN photo-bottom, whose text hangs 280 px above the bottom with 80 px margins
		// WHEN it's placed on a TikTok slide
		const problems = safeAreaProblems(
			shipped("photo-bottom"),
			"tiktok",
			{ width: 1080, height: 1920 },
			DEFAULT_LOOK.textSize,
		);

		// THEN it reaches 380 px into the bottom and 40 px into each side
		expect(problems.map((p) => [p.what, p.amount])).toEqual([
			["can reach under tiktok's bottom interface", 380],
			["can reach under tiktok's left interface", 40],
			["can reach under tiktok's right interface", 40],
		]);
	});

	it("should find nothing on Instagram, which covers no part of a feed carousel", () => {
		// GIVEN text-only, centred with 80 px margins
		// WHEN it's placed on a 4:5 Instagram slide
		// THEN it's clear of Instagram's margins
		expect(
			safeAreaProblems(
				shipped("text-only"),
				"instagram",
				{ width: 1080, height: 1350 },
				DEFAULT_LOOK.textSize,
			),
		).toEqual([]);
	});
});

describe("carouselStatusOf", () => {
	const render: CarouselRender = {
		id: "r1",
		width: 1080,
		height: 1920,
		inputHash: "h",
		look: "l",
		slides: [],
		at: "2026-12-05T10:00:00.000Z",
	};
	const carousel = (tiktok: Carousel["tiktok"]): Carousel => ({
		platforms: ["tiktok"],
		slides: [],
		...(tiktok === undefined ? {} : { tiktok }),
	});
	const review = (decision: "approve" | "fix" | "reject", on = "r1") => ({
		decision,
		at: "2026-12-05T11:00:00.000Z",
		render: on,
	});

	it("should be written before a render, and rendered once the render matches", () => {
		// GIVEN no render, then a render that matches the slides
		// WHEN the status is worked out
		// THEN it goes from written to rendered
		expect(carouselStatusOf(carousel(undefined), "tiktok", true)).toBe("written");
		expect(carouselStatusOf(carousel({ render }), "tiktok", true)).toBe("rendered");
	});

	it("should go back to written when a slide changes after approval", () => {
		// GIVEN an approved render whose slides then changed
		const approved = carousel({ render, review: review("approve") });

		// WHEN the status is worked out
		// THEN the approval no longer holds
		expect(carouselStatusOf(approved, "tiktok", true)).toBe("approved");
		expect(carouselStatusOf(approved, "tiktok", false)).toBe("written");
	});

	it("should keep needs-fix and rejected while the agent edits, until a new render", () => {
		// GIVEN a fix request and a rejection, then slides edited after them
		// WHEN the status is worked out
		// THEN the user's decision still shows
		expect(carouselStatusOf(carousel({ render, review: review("fix") }), "tiktok", false)).toBe(
			"needs-fix",
		);
		expect(carouselStatusOf(carousel({ render, review: review("reject") }), "tiktok", false)).toBe(
			"rejected",
		);
	});

	it("should ignore a review of an earlier render", () => {
		// GIVEN an approval of render r0, and r1 rendered since
		// WHEN the status is worked out
		// THEN r1 waits for its own review
		expect(
			carouselStatusOf(carousel({ render, review: review("approve", "r0") }), "tiktok", true),
		).toBe("rendered");
	});
});
