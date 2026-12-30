import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { lookChecks } from "./look-checks.ts";
import { run } from "./test/fakes.ts";
import { renamedInter, writeBrandFont } from "./test/fonts.ts";

describe("lookChecks", () => {
	it("should be all fine on a fresh install", async () => {
		// GIVEN no look and no fonts/
		// WHEN the look is checked
		const rows = await run(lookChecks(testContext(), "ass"));

		// THEN fonts and layout are ok
		expect(rows.map((row) => [row.name, row.status])).toEqual([
			["fonts", "ok"],
			["layout", "ok"],
		]);
	});

	it("should fail with missing-tool, naming the family and how to add it, when the look names one with no file", async () => {
		// GIVEN brand.json naming Lora for titles, with no Lora file
		const ctx = { ...testContext(), brand: { look: { fonts: { titles: "Lora" } } } };

		// WHEN the look is checked
		const rows = await run(lookChecks(ctx, "ass"));

		// THEN a failing fonts row says font add --google Lora or --file
		const failing = rows.find((row) => row.status === "fail");
		expect(failing?.code).toBe("missing-tool");
		expect(failing?.detail).toContain('"Lora"');
		expect(failing?.fix).toContain('shorts-studio font add --google "Lora"');
		expect(failing?.fix).toContain("shorts-studio font add --file");
	});

	it("should warn when the caption family has no bold face", async () => {
		// GIVEN captions in Lorem, which fonts/ has only at 400
		const ctx = { ...testContext(), brand: { look: { fonts: { captions: "Lorem" } } } };
		writeBrandFont(ctx, "lorem-400.ttf", renamedInter("Inter-Regular.ttf", "Lorem"));

		// WHEN the look is checked
		const rows = await run(lookChecks(ctx, "ass"));

		// THEN a warning says to add its bold weight
		expect(rows.find((row) => row.status === "warn")?.fix).toContain("--weights 700");
	});

	it("should fail the layout row when ASS is asked to draw boxed captions", async () => {
		// GIVEN the boxed caption layout with render.text ass
		const ctx = { ...testContext(), brand: { look: { captionLayout: "boxed" } } };

		// WHEN the look is checked for each renderer
		const ass = await run(lookChecks(ctx, "ass"));
		const takumi = await run(lookChecks(ctx, "takumi"));

		// THEN ASS can't draw it and says to use Takumi; Takumi can
		expect(ass.find((row) => row.name === "layout")?.fix).toContain('render.text to "takumi"');
		expect(takumi.find((row) => row.name === "layout")?.status).toBe("ok");
	});
});
