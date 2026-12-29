// Where a cover's hook really lands, against where the grid check says it does: each cover drawn
// by Takumi with its hook and without, and the rows that differ compared with `drawnRows` from the
// lines `measure` counts. If the two ever disagree, `cover render` would pass a hook that
// Instagram's grid cuts.

import { readFileSync } from "node:fs";
import { type Box, drawnRows, type Layout, SHIPPED_LAYOUTS } from "@shorts-studio/domain/layouts";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import { COVER } from "@shorts-studio/domain/render/numbers";
import { hashOf } from "@shorts-studio/kernel";
import type { PictureJob, TextFonts } from "@shorts-studio/usecases/render/ports";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { readShippedFonts } from "./shipped-fonts.ts";
import { makeTextLayers } from "./takumi.ts";
import { decodePng } from "./test/png.ts";

const FONTS: TextFonts = (() => {
	const files = readShippedFonts().fonts.map((font) => ({
		...font,
		bytes: readFileSync(font.file),
	}));
	const chain = ["Inter", "Noto Color Emoji"];
	return {
		files,
		chains: { captions: chain, titles: chain, body: chain },
		assFamily: "Inter",
		hash: hashOf(files.map((font) => font.hash)),
	};
})();
const LOOK = resolveLook(undefined);
const drawer = Effect.runSync(makeTextLayers(() => import("@takumi-rs/core"))).drawer;

const COVER_HOOK = SHIPPED_LAYOUTS.find((l) => l.name === "cover-hook") as Layout;
/** 60 characters, the most a hook may have (TEXT_LIMITS.title), in wide words. */
const LONGEST = "Wonderful mornings: walking, wandering, wondering, whistling";

/** The first and last rows where two pictures of one size differ at all. */
const differingRows = (a: Uint8Array, b: Uint8Array) => {
	const one = decodePng(a);
	const two = decodePng(b);
	const stride = one.width * 4;
	let top = Number.POSITIVE_INFINITY;
	let bottom = Number.NEGATIVE_INFINITY;
	for (let y = 0; y < one.height; y++) {
		for (let i = y * stride; i < (y + 1) * stride; i++) {
			if (one.rgba[i] !== two.rgba[i]) {
				top = Math.min(top, y);
				bottom = Math.max(bottom, y + 1);
				break;
			}
		}
	}
	return { top, bottom };
};

/** `layout` drawn with `hook` and with none, and the rows its text took, measured and checked. */
const drawnAndChecked = async (layout: Layout, hook: string) => {
	const job = (title: string): PictureJob => ({
		layout,
		look: LOOK,
		fonts: FONTS,
		text: { title },
		size: COVER.size,
	});
	const fits = await Effect.runPromise(drawer.measure(job(hook)));
	const [withHook, without] = await Promise.all([
		Effect.runPromise(drawer.draw(job(hook))),
		Effect.runPromise(drawer.draw(job(""))),
	]);
	const stack = layout.stacks[0] as Layout["stacks"][number];
	return {
		lines: fits.map((fit) => fit.lines),
		drawn: differingRows(withHook, without),
		checked: drawnRows(stack, fits, LOOK.textSize, COVER.size.height),
	};
};

/** `COVER_HOOK` with its one stack moved and its boxes in `style`. */
const variant = (change: Partial<Layout["stacks"][number]>, style: Box["style"]): Layout => ({
	...COVER_HOOK,
	stacks: COVER_HOOK.stacks.map((stack) => ({
		...stack,
		...change,
		boxes: stack.boxes.map((box) => ({ ...box, style })),
	})),
});

describe("a cover's hook rows", () => {
	it("should keep the longest hook in the shipped layout inside Instagram's 3:4", async () => {
		// GIVEN the shipped cover layout and a hook of the most characters a hook may have
		expect(LONGEST).toHaveLength(60);
		// WHEN it's drawn
		const { lines, drawn } = await drawnAndChecked(COVER_HOOK, LONGEST);
		// THEN it takes several lines, and every pixel it changed is between y 240 and 1680
		expect(lines[0]).toBeGreaterThanOrEqual(4);
		expect(drawn.top).toBeGreaterThanOrEqual(240);
		expect(drawn.bottom).toBeLessThanOrEqual(1680);
	});

	const cases: ReadonlyArray<{ readonly name: string; readonly layout: Layout }> = [
		{ name: "outlined, from the top", layout: COVER_HOOK },
		{ name: "boxed, from the bottom", layout: variant({ anchor: "bottom", edge: 300 }, "boxed") },
		{ name: "plain, from the middle", layout: variant({ anchor: "middle", edge: 0 }, "plain") },
	];
	const hooks = [
		{ hook: "Walk before nine", drawnAs: "at its own size" },
		{ hook: "Die Geschwindigkeitsbegrenzung heute", drawnAs: "smaller for a long word" },
	];
	for (const { name, layout, hook, drawnAs } of cases.flatMap((each) =>
		hooks.map((hook) => ({ ...each, ...hook })),
	)) {
		it(`should never draw outside the rows the check gives: ${name}, ${drawnAs}`, async () => {
			// GIVEN a cover layout and a hook
			// WHEN it's drawn and checked
			const { drawn, checked } = await drawnAndChecked(layout, hook);
			// THEN what it drew lies inside the checked rows, and not far inside: within 40 px
			expect(drawn.top).toBeGreaterThanOrEqual(Math.floor(checked.top));
			expect(drawn.bottom).toBeLessThanOrEqual(Math.ceil(checked.bottom));
			expect(drawn.top - checked.top).toBeLessThan(40);
			expect(checked.bottom - drawn.bottom).toBeLessThan(40);
		});
	}
});
