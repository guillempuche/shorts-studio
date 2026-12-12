import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPage, GENERATED, licenceProblems, overBudget } from "./build.ts";

describe("the review page's build", () => {
	it("should make the very module the CLI carries, on every machine", async () => {
		// GIVEN the module committed beside the CLI's review page
		const committed = readFileSync(GENERATED, "utf8");

		// WHEN the page is built from its sources here
		const { module, problems } = await buildPage();

		// THEN it builds, and byte for byte into the module committed: run pnpm page if it isn't
		expect(problems).toEqual([]);
		expect(module === committed).toBe(true);
	}, 60_000);

	it("should refuse a package whose licence the page can't ship, naming it", () => {
		// GIVEN a permissive package and a copyleft one in the bundle
		const packages = [
			{ name: "kept", version: "1.0.0", license: "MIT", notice: "MIT License" },
			{ name: "refused", version: "2.0.0", license: "GPL-3.0-only", notice: "" },
			{ name: "unstated", version: "3.0.0", license: "", notice: "" },
		];

		// WHEN their licences are checked
		const problems = licenceProblems(packages);

		// THEN the two the page can't ship are named, with their licence
		expect(problems).toEqual([
			"refused@2.0.0 is under GPL-3.0-only",
			"unstated@3.0.0 is under no stated licence",
		]);
	});

	it("should refuse a page over its size budget, and take one within it", () => {
		// WHEN the page weighs one byte more than its budget, then exactly its budget
		// THEN the first is refused with its size, the second taken
		expect(overBudget(1025, 1024)).toBe("The page is 2 KB gzipped, over its 1 KB budget.");
		expect(overBudget(1024, 1024)).toBeUndefined();
	});
});
