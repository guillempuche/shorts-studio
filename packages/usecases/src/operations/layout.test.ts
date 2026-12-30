import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Layout, SHIPPED_LAYOUTS } from "@shorts-studio/domain/layouts";
import { reportOf } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { layoutsFolder } from "../layouts.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { fakeLayoutDrawer } from "../test/fonts.ts";
import { layoutCheck, layoutList } from "./layout.ts";

const MODE = { dryRun: false, confirmed: true } as const;

const forkLayout = (overrides: Partial<Layout> = {}): Layout => ({
	name: "quote-card",
	kind: "slide",
	description: "A quote over a photo.",
	photo: "full",
	scrim: "bottom",
	stacks: [
		{
			anchor: "bottom",
			edge: 200,
			left: 80,
			right: 80,
			boxes: [{ role: "title", font: "titles", size: 1, style: "plain", maxLines: 4 }],
		},
	],
	...overrides,
});

const writeLayout = (ctx: Context, file: string, layout: unknown) => {
	mkdirSync(layoutsFolder(ctx), { recursive: true });
	writeFileSync(join(layoutsFolder(ctx), file), JSON.stringify(layout));
};

describe("layout list", () => {
	it("should list the shipped layouts, then the fork's, and name a file that can't be used", async () => {
		// GIVEN a fork layout, one that reuses a shipped name, and one that isn't JSON
		const ctx = testContext();
		writeLayout(ctx, "quote-card.json", forkLayout());
		writeLayout(ctx, "boxed.json", forkLayout({ name: "boxed" }));
		writeLayout(ctx, "broken.json", "{");

		// WHEN layouts are listed
		const result = await run(layoutList.run({}, ctx, MODE));

		// THEN every shipped layout comes first, then the fork's, and the other two are problems
		expect(result.layouts.map((l) => l.name)).toEqual([
			...SHIPPED_LAYOUTS.map((l) => l.name),
			"quote-card",
		]);
		expect(result.problems.map((p) => p.what).join(" ")).toContain(
			'reuses the shipped layout name "boxed"',
		);
		expect(result.problems.some((p) => p.where.endsWith("broken.json"))).toBe(true);
	});
});

describe("layout check", () => {
	it("should pass every shipped layout, writing one picture per size", async () => {
		// GIVEN the shipped layouts
		const ctx = testContext();
		const drawer = fakeLayoutDrawer();

		for (const layout of SHIPPED_LAYOUTS) {
			// WHEN each is checked
			const result = await run(
				layoutCheck.run({ name: layout.name }, ctx, MODE),
				fakePorts({ layoutDrawer: drawer }),
			);

			// THEN it holds its text at each size, with a picture to look at
			expect(result.pictures).toHaveLength(result.sizes.length);
			for (const picture of result.pictures) expect(existsSync(picture)).toBe(true);
		}
	});

	it("should fail naming the box and the pixels when a fork's title box is too short", async () => {
		// GIVEN a fork layout whose title box takes one line
		const ctx = testContext();
		const short = forkLayout();
		writeLayout(ctx, "quote-card.json", {
			...short,
			stacks: [{ ...short.stacks[0], boxes: [{ ...short.stacks[0]?.boxes[0], maxLines: 1 }] }],
		});

		// WHEN it's checked
		const error = await runFailure(layoutCheck.run({ name: "quote-card" }, ctx, MODE));

		// THEN it fails with its problems, naming the box, the size and by how many pixels it overflows
		expect(error.code).toBe("problems");
		expect(error.message).toMatch(/quote-card at 1080×1350, title box, Latin text: .* \(\d+ px\)/);
		expect(reportOf(error).problems).toContainEqual(
			expect.objectContaining({
				where: "quote-card at 1080×1350, title box, Latin text",
				unit: "px",
			}),
		);
		expect(error.fix).toContain("quote-card.json");
	});

	it("should name a stack that leaves the frame, without measuring it", async () => {
		// GIVEN a fork layout hanging past the bottom of a 4:5 slide
		const ctx = testContext();
		writeLayout(
			ctx,
			"quote-card.json",
			forkLayout({
				stacks: [
					{ ...forkLayout().stacks[0], anchor: "top", edge: 1300 } as Layout["stacks"][number],
				],
			}),
		);

		// WHEN it's checked
		const error = await runFailure(layoutCheck.run({ name: "quote-card" }, ctx, MODE));

		// THEN the problem is the stack's place
		expect(error.message).toContain("reaches");
	});

	it("should refuse a name that's not there, listing the layouts there are", async () => {
		// GIVEN no layout called photo-left
		// WHEN it's checked
		const error = await runFailure(layoutCheck.run({ name: "photo-left" }, testContext(), MODE));

		// THEN it's a usage error listing them
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("photo-bottom");
	});
});
