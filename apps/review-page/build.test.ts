import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPage, GENERATED, licenceProblems } from "./build.ts";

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

	it("should refuse a page that runs the workspace's code, naming the file and what it imports", async () => {
		// GIVEN a page file that imports a value from the contract, by name, and one by its path
		const file = join(import.meta.dirname, "src/test/runs-server-code.ts");

		// WHEN the page is built from it
		const { problems } = await buildPage(file);

		// THEN each import is named, with the file it's in
		expect(problems).toEqual([
			"src/test/runs-server-code.ts runs code from ../../../../packages/usecases/src/money.ts: the page may take only types from there",
			"src/test/runs-server-code.ts runs code from @shorts-studio/review-contract: the page may take only types from there",
		]);
	}, 60_000);

	it("should refuse a workspace file in the script, however it got there", async () => {
		// GIVEN a workspace file outside the page, built as if it were part of it
		const file = join(import.meta.dirname, "../../packages/usecases/src/money.ts");

		// WHEN the page is built from it
		const { problems } = await buildPage(file);

		// THEN the file is named
		expect(problems).toEqual([
			"../../packages/usecases/src/money.ts is in the script, and isn't the page's",
		]);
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
});
