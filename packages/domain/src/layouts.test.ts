import { describe, expect, it } from "vitest";
import {
	type Box,
	boxOf,
	type Layout,
	layoutShapeProblems,
	SHIPPED_LAYOUTS,
	sizesOf,
	stackRows,
	textRoom,
} from "./layouts.ts";
import { DEFAULT_LOOK } from "./manifest/look-defaults.ts";
import { FRAME } from "./manifest/numbers.ts";
import { CAPTION_LAYOUT, SLIDE_SIZES } from "./render/numbers.ts";
import { HOOK_LAYOUT } from "./story/numbers.ts";

const shipped = (name: string): Layout => {
	const layout = SHIPPED_LAYOUTS.find((l) => l.name === name);
	if (layout === undefined) throw new Error(`no layout ${name}`);
	return layout;
};

describe("SHIPPED_LAYOUTS", () => {
	it("should be sound at every size they're drawn at, at the default and largest text sizes", () => {
		// GIVEN every shipped layout
		for (const layout of SHIPPED_LAYOUTS) {
			for (const size of sizesOf(layout.kind, SLIDE_SIZES)) {
				// WHEN its shape is checked
				// THEN nothing leaves the frame and every box its kind needs is there
				expect(layoutShapeProblems(layout, DEFAULT_LOOK.textSize, size)).toEqual([]);
			}
		}
	});

	it("should put bold-outline's captions and hook where ASS puts them", () => {
		// GIVEN bold-outline
		const [hook, caption] = shipped("bold-outline").stacks;

		// WHEN its stacks are placed on the frame
		// THEN the hook starts at the hook's margin and the captions end at their bottom margin
		expect(stackRows(hook as Layout["stacks"][number], 80, FRAME.height).top).toBe(
			HOOK_LAYOUT.marginTop,
		);
		expect(stackRows(caption as Layout["stacks"][number], 80, FRAME.height).bottom).toBe(
			FRAME.height - CAPTION_LAYOUT.marginBottom,
		);
	});
});

describe("layoutShapeProblems", () => {
	it("should name a box the kind doesn't take, a missing one, and a stack past the frame", () => {
		// GIVEN a slide layout with a caption box, no title, hanging below the frame
		const layout: Layout = {
			name: "broken",
			kind: "slide",
			description: "",
			photo: "full",
			scrim: "none",
			stacks: [
				{
					anchor: "bottom",
					edge: 0,
					left: 80,
					right: 80,
					boxes: [{ role: "caption", font: "captions", size: 1, style: "plain", maxLines: 8 }],
				},
				{
					anchor: "top",
					edge: 1300,
					left: 80,
					right: 80,
					boxes: [{ role: "body", font: "body", size: 1, style: "plain", maxLines: 2 }],
				},
			],
		};

		// WHEN its shape is checked on a 4:5 slide
		const problems = layoutShapeProblems(layout, 80, { width: 1080, height: 1350 });

		// THEN each problem is named
		expect(problems).toContain("a slide layout has no caption box");
		expect(problems).toContain("a slide layout needs one title box, not 0");
		expect(problems.some((p) => p.startsWith("stack 2 reaches"))).toBe(true);
	});
});

describe("caption layouts' places", () => {
	it("should refuse a caption layout whose hook hangs from the bottom and captions from the top", () => {
		// GIVEN bold-outline with its two stacks' anchors swapped
		const base = SHIPPED_LAYOUTS.find((l) => l.name === "bold-outline") as Layout;
		const swapped: Layout = {
			...base,
			name: "swapped",
			stacks: base.stacks.map((stack) => ({
				...stack,
				anchor: stack.anchor === "top" ? "bottom" : "top",
			})),
		};

		// WHEN its shape is checked
		const problems = layoutShapeProblems(swapped, 80, { width: 1080, height: 1920 });

		// THEN both boxes are named, with where they belong
		expect(problems).toContain("stack 1: the hook box hangs alone from the top");
		expect(problems).toContain("stack 2: the caption box hangs alone from the bottom");
	});
});

describe("textRoom", () => {
	it("should count the room boxed text loses to its padding", () => {
		// GIVEN the hook boxes of both caption layouts, as wide as each other
		const [outline, boxed] = [shipped("bold-outline"), shipped("boxed")];
		const hook = boxOf(boxed, "hook") as Box;
		const width = 1080 - (boxed.stacks[0]?.left ?? 0) - (boxed.stacks[0]?.right ?? 0);

		// WHEN their room is worked out
		// THEN boxed text has less, by its padding on both sides
		expect(textRoom(boxOf(outline, "hook") as Box, width, 100)).toBe(width);
		expect(textRoom(hook, width, 100)).toBe(width - 90);
	});
});
