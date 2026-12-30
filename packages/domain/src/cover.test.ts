import type { Beat, Post } from "@shorts-studio/manifest";
import { type Cover, Covers } from "@shorts-studio/manifest";
import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { coverStaleness, gridProblems, hookOf } from "./cover.ts";
import { type Layout, SHIPPED_LAYOUTS } from "./layouts.ts";

const post = (fields: Partial<Post> = {}): Post => ({
	manifestVersion: 1,
	slug: "2026-12-06-cover",
	createdAt: "2026-12-06T09:00:00.000Z",
	revision: 1,
	...fields,
});

const script = (hook: string | undefined) =>
	({ file: "script.md", hash: "s", ...(hook === undefined ? {} : { hook }) }) as NonNullable<
		Post["script"]
	>;

/** Beats 0 and 1, a second each at 30 fps: 0 shows an image, 1 a clip. */
const beats = (image = "img-0", clip = "clip-1"): NonNullable<Post["beats"]> =>
	({
		items: [
			{ index: 0, start: 0, end: 1, text: "a", image: { file: "images/0.png", hash: image } },
			{ index: 1, start: 1, end: 2, text: "b", clip: { file: "clips/1.mp4", hash: clip } },
		] as unknown as ReadonlyArray<Beat>,
	}) as NonNullable<Post["beats"]>;

/** A beat whose world finishes nothing. */
const NO_FINISH = Result.succeed(undefined);

const coverHook = SHIPPED_LAYOUTS.find((layout) => layout.name === "cover-hook") as Layout;

describe("hookOf", () => {
	it("should take --text over the copy and the script", () => {
		// GIVEN a post with a copy hook and a script hook
		const withBoth = post({
			copy: { instagram: { hook: "From the copy" } },
			script: script("From the script"),
		});
		// WHEN a cover asks for its hook with --text
		// THEN --text wins
		expect(hookOf(withBoth, "instagram", "Typed now")).toEqual({
			hook: "Typed now",
			from: "text",
		});
	});

	it("should take the platform's own copy hook before the script's", () => {
		// GIVEN a copy hook for TikTok only, and a script hook
		const p = post({ copy: { tiktok: { hook: "TikTok's" } }, script: script("The script's") });
		// WHEN TikTok and Instagram covers ask for their hook
		// THEN TikTok takes its copy, Instagram falls back to the script
		expect(hookOf(p, "tiktok", undefined)).toEqual({ hook: "TikTok's", from: "copy" });
		expect(hookOf(p, "instagram", undefined)).toEqual({ hook: "The script's", from: "script" });
	});

	it("should treat blank text as none and join lines with one space", () => {
		// GIVEN a blank --text, a copy hook of spaces, and a script hook over two lines
		const p = post({ copy: { youtube: { hook: "   " } }, script: script("Two\n  lines ") });
		// WHEN the hook is looked for
		// THEN the script's hook is taken, on one line
		expect(hookOf(p, "youtube", " ")).toEqual({ hook: "Two lines", from: "script" });
	});

	it("should find none when the post has no hook anywhere", () => {
		// GIVEN a music post with no copy and no script hook
		// WHEN the hook is looked for without --text
		// THEN there's none
		expect(hookOf(post({ script: script(undefined) }), "instagram", undefined)).toBeUndefined();
	});
});

describe("gridProblems", () => {
	it("should find nothing for the shipped cover layout at the default size", () => {
		// GIVEN the shipped cover layout, its title taking its most lines
		// WHEN it's checked against Instagram's grid
		// THEN it fits
		expect(gridProblems(coverHook, [{ lines: 5, scale: 1 }], 80, "instagram")).toEqual([]);
	});

	it("should say by how much text above the grid reaches past it, outline included", () => {
		// GIVEN a cover layout whose title hangs 200 px from the top, outlined
		const high: Layout = {
			...coverHook,
			stacks: [{ ...(coverHook.stacks[0] as Layout["stacks"][number]), edge: 200 }],
		};
		// WHEN it's checked
		const problems = gridProblems(high, [{ lines: 1, scale: 1 }], 80, "instagram");
		// THEN it's 40 px into the cut-off top, and the outline's 8 px more (6 px at 80, at 1.3 size)
		expect(problems).toEqual([
			{
				where: "cover-hook, hook",
				what: "reaches past the top of the 3:4 part Instagram's profile grid shows",
				amount: 48,
				unit: "px",
			},
		]);
	});

	it("should count the lines text really takes, and boxed padding", () => {
		// GIVEN a boxed title of 1.3 × 80 px text hanging from y 1200, room for 5 lines
		const low: Layout = {
			...coverHook,
			stacks: [
				{
					anchor: "top",
					edge: 1200,
					left: 80,
					right: 80,
					boxes: [{ role: "title", font: "titles", size: 1.3, style: "boxed", maxLines: 5 }],
				},
			],
		};
		// WHEN it takes 1 line, then 5
		// THEN one line fits; five (624 px, and 42 px of padding) end 186 px under the grid
		expect(gridProblems(low, [{ lines: 1, scale: 1 }], 80, "tiktok")).toEqual([]);
		expect(gridProblems(low, [{ lines: 5, scale: 1 }], 80, "tiktok")[0]?.amount).toBe(186);
	});

	it("should count text drawn smaller to fit a long word at its own size", () => {
		// GIVEN five boxed lines that end 186 px under the grid at their full size
		const low: Layout = {
			...coverHook,
			stacks: [
				{
					anchor: "top",
					edge: 1200,
					left: 80,
					right: 80,
					boxes: [{ role: "title", font: "titles", size: 1.3, style: "boxed", maxLines: 5 }],
				},
			],
		};
		// WHEN they're drawn at 75% of it
		const problems = gridProblems(low, [{ lines: 5, scale: 0.75 }], 80, "tiktok");
		// THEN they take 75% of the height (666 px), and end 20 px under the grid
		expect(problems[0]?.amount).toBe(20);
	});

	it("should catch a bottom stack whose edge sits under the grid", () => {
		// GIVEN a title hanging 100 px from the bottom, below the grid's bottom at y 1680
		const under: Layout = {
			...coverHook,
			stacks: [
				{
					anchor: "bottom",
					edge: 100,
					left: 80,
					right: 80,
					boxes: [{ role: "title", font: "titles", size: 1, style: "plain", maxLines: 2 }],
				},
			],
		};
		// WHEN it's checked
		// THEN its bottom, plus the 2 px shadow, is 142 px past it
		expect(gridProblems(under, [{ lines: 1, scale: 1 }], 80, "instagram")[0]?.amount).toBe(142);
	});
});

const cover = (fields: Partial<Cover> = {}): Cover => ({
	file: "covers/instagram.png",
	hash: "png",
	hook: "From the copy",
	hookFrom: "copy",
	picture: { beat: 0, kind: "image", sourceHash: "img-0" },
	layout: "cover-hook",
	look: "look-1",
	at: "2026-12-06T10:00:00.000Z",
	...fields,
});

describe("coverStaleness", () => {
	const current = post({ copy: { instagram: { hook: "From the copy" } }, beats: beats() });

	it("should find nothing when the cover shows what it would now", () => {
		// GIVEN a cover drawn from the current hook, picture and look
		// WHEN its staleness is asked for
		// THEN there's none
		expect(coverStaleness(current, "instagram", cover(), "look-1", "png", NO_FINISH)).toEqual([]);
	});

	it("should name each thing that changed since", () => {
		// GIVEN a post whose copy hook and beat image changed, a new look and an edited file
		const changed = post({ copy: { instagram: { hook: "New words" } }, beats: beats("img-0b") });
		// WHEN the cover's staleness is asked for
		// THEN each is named
		expect(coverStaleness(changed, "instagram", cover(), "look-2", "edited", NO_FINISH)).toEqual([
			"hook",
			"picture",
			"look",
			"file",
		]);
	});

	it("should keep a --text hook, and not blame a look it can't work out", () => {
		// GIVEN a cover whose hook was typed, a post with another hook, and no look to compare
		// WHEN its staleness is asked for
		// THEN neither counts
		expect(
			coverStaleness(
				current,
				"instagram",
				cover({ hook: "Typed", hookFrom: "text" }),
				"unavailable",
				"png",
				NO_FINISH,
			),
		).toEqual([]);
	});

	it("should call a frame stale when the beats moved under it", () => {
		// GIVEN a cover taken at frame 40 (beat 1's clip), then beats re-cut so frame 40 is in beat 0
		const recut = post({
			copy: { instagram: { hook: "From the copy" } },
			beats: {
				items: [
					{
						index: 0,
						start: 0,
						end: 1.5,
						text: "a",
						image: { file: "images/0.png", hash: "img-0" },
					},
					{
						index: 1,
						start: 1.5,
						end: 2,
						text: "b",
						clip: { file: "clips/1.mp4", hash: "clip-1" },
					},
				] as unknown as ReadonlyArray<Beat>,
			} as NonNullable<Post["beats"]>,
		});
		const atFrame40 = cover({
			picture: { beat: 1, frame: 40, kind: "clip", sourceHash: "clip-1" },
		});
		// WHEN its staleness is asked for
		// THEN its picture is out of date
		expect(coverStaleness(recut, "instagram", atFrame40, "look-1", "png", NO_FINISH)).toEqual([
			"picture",
		]);
	});

	it("should call a cover whose file is gone out of date", () => {
		// GIVEN a recorded cover whose PNG isn't there
		// WHEN its staleness is asked for
		// THEN the file is named
		expect(coverStaleness(current, "instagram", cover(), "look-1", undefined, NO_FINISH)).toEqual([
			"file",
		]);
	});
});

describe("coverStaleness with a world's finish", () => {
	const current = post({ copy: { instagram: { hook: "From the copy" } }, beats: beats() });

	it("should keep a cover drawn before finishes current while its beat has none", () => {
		// GIVEN a cover recorded with no finish, its beat in a world without one
		// WHEN its staleness is asked for
		// THEN there's none
		expect(coverStaleness(current, "instagram", cover(), "look-1", "png", NO_FINISH)).toEqual([]);
	});

	it("should call the picture out of date when its beat's world changes its grade", () => {
		// GIVEN a cover drawn while its beat was faded
		const faded = cover({
			picture: { beat: 0, kind: "image", sourceHash: "img-0", finish: { grade: "faded" } },
		});

		// WHEN its beat's world is mono now, then when the world can't be read
		// THEN the picture is out of date, and an unreadable world blames nothing
		expect(
			coverStaleness(
				current,
				"instagram",
				faded,
				"look-1",
				"png",
				Result.succeed({ grade: "mono" }),
			),
		).toEqual(["picture"]);
		expect(
			coverStaleness(
				current,
				"instagram",
				faded,
				"look-1",
				"png",
				Result.fail("its world is gone"),
			),
		).toEqual([]);
	});
});

describe("Covers", () => {
	it("should keep a recorded cover through a round trip", () => {
		// GIVEN a recorded cover taken at a frame
		const covers = {
			tiktok: cover({ picture: { beat: 1, frame: 40, kind: "clip", sourceHash: "c" } }),
		};
		// WHEN it's encoded and decoded
		const back = Schema.decodeUnknownSync(Covers)(Schema.encodeSync(Covers)(covers));
		// THEN it's the same
		expect(back).toEqual(covers);
	});
});
