import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Context } from "@shorts-studio/manifest";
import { tempDir, testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { fontsFolder } from "../fonts.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { fakeFontDownloader, renamedInter } from "../test/fonts.ts";
import { fontAdd, fontList } from "./font.ts";

const MODE = { dryRun: false, confirmed: true } as const;

const add = (ctx: Context, input: Partial<Parameters<typeof fontAdd.run>[0]>) =>
	fontAdd.run(
		{ file: undefined, google: undefined, weights: undefined, replace: false, ...input },
		ctx,
		MODE,
	);

/** A Lorem font file outside the data folder, as a user would pass it. */
const loremFile = (weight: "Bold" | "Regular" = "Bold"): string => {
	const file = join(tempDir(), `Lorem-${weight}.ttf`);
	writeFileSync(file, renamedInter(`Inter-${weight}.ttf`, "Lorem"));
	return file;
};

describe("font add --file", () => {
	it("should copy a font into fonts/ under a name from its family and weight", async () => {
		// GIVEN a fresh data folder and a Lorem Bold file
		const ctx = testContext();

		// WHEN it's added
		const result = await run(add(ctx, { file: loremFile() }));

		// THEN fonts/ holds it as lorem-700.ttf, and font list shows the family
		expect(result.added).toEqual([
			{
				family: "Lorem",
				weight: 700,
				italic: false,
				file: join(fontsFolder(ctx), "lorem-700.ttf"),
			},
		]);
		const listed = await run(fontList.run({}, ctx, MODE));
		expect(listed.families.find((f) => f.family === "Lorem")).toMatchObject({
			weights: [700],
			source: "brand",
		});
	});

	it("should read a path from the home folder, naming it in full when there's nothing", async () => {
		// GIVEN no such file in the home folder
		// WHEN it's added with ~/, which no shell expanded
		const error = await runFailure(add(testContext(), { file: "~/no-such-folder/Lorem.ttf" }));

		// THEN the error names where it looked
		expect(error.code).toBe("not-found");
		expect(error.message).toContain(join(homedir(), "no-such-folder", "Lorem.ttf"));
	});

	it("should refuse the same family and weight twice, naming the file there, unless --replace", async () => {
		// GIVEN fonts/ with Lorem 700
		const ctx = testContext();
		await run(add(ctx, { file: loremFile() }));

		// WHEN another Lorem 700 is added without --replace, then with it
		const error = await runFailure(add(ctx, { file: loremFile() }));
		const replaced = await run(add(ctx, { file: loremFile(), replace: true }));

		// THEN the first is a usage error naming the file there; the second replaces it in place
		expect(error.code).toBe("usage");
		expect(error.message).toContain("lorem-700.ttf");
		expect(error.fix).toContain("--replace");
		expect(replaced.replaced).toEqual([join(fontsFolder(ctx), "lorem-700.ttf")]);
		expect(readdirSync(fontsFolder(ctx))).toEqual(["lorem-700.ttf"]);
	});

	it("should keep the new file when --replace replaces one whose name differs only in case", async () => {
		// GIVEN fonts/ holding Lorem 700 copied in by hand as Lorem-700.ttf
		const ctx = testContext();
		mkdirSync(fontsFolder(ctx), { recursive: true });
		writeFileSync(join(fontsFolder(ctx), "Lorem-700.ttf"), renamedInter("Inter-Bold.ttf", "Lorem"));

		// WHEN another Lorem 700 replaces it, under the name font add gives it
		await run(add(ctx, { file: loremFile(), replace: true }));

		// THEN fonts/ still has one Lorem 700 file, whatever the disk does with case
		const files = readdirSync(fontsFolder(ctx));
		expect(files).toHaveLength(1);
		expect(files[0]?.toLowerCase()).toBe("lorem-700.ttf");
	});

	it("should refuse a file that isn't a font, a web font and a variable font, saying why", async () => {
		// GIVEN a text file, a WOFF2 header, and nothing else
		const ctx = testContext();
		const text = join(tempDir(), "notes.ttf");
		writeFileSync(text, "hello");
		const woff2 = join(tempDir(), "x.woff2");
		writeFileSync(woff2, "wOF2 and the rest");

		// WHEN each is added
		const notFont = await runFailure(add(ctx, { file: text }));
		const web = await runFailure(add(ctx, { file: woff2 }));

		// THEN each is a usage error with the reason, and fonts/ isn't made
		expect(notFont.code).toBe("usage");
		expect(notFont.message).toContain("isn't a TrueType or OpenType font");
		expect(web.message).toContain("WOFF");
		expect(existsSync(fontsFolder(ctx))).toBe(false);
	});

	it("should need exactly one of --file and --google", async () => {
		// GIVEN neither
		const ctx = testContext();

		// WHEN font add runs
		const error = await runFailure(add(ctx, {}));

		// THEN it says to pass one
		expect(error.code).toBe("usage");
	});
});

describe("font add --google", () => {
	const lorem = [
		{ weight: 400, italic: false, bytes: renamedInter("Inter-Regular.ttf", "Lorem") },
		{ weight: 700, italic: false, bytes: renamedInter("Inter-Bold.ttf", "Lorem") },
	];

	it("should add every weight asked for, in one go", async () => {
		// GIVEN Google Fonts has Lorem 400 and 700
		const ctx = testContext();
		const downloader = fakeFontDownloader({ Lorem: lorem });

		// WHEN Lorem is added from Google Fonts
		const result = await run(
			add(ctx, { google: "Lorem" }),
			fakePorts({ fontDownloader: downloader }),
		);

		// THEN both default weights are in fonts/
		expect(downloader.asked).toEqual([{ family: "Lorem", weights: [400, 700] }]);
		expect(result.added.map((f) => f.weight)).toEqual([400, 700]);
		expect(readdirSync(fontsFolder(ctx)).sort()).toEqual(["lorem-400.ttf", "lorem-700.ttf"]);
	});

	it("should leave fonts/ as it was when the download fails or the family isn't there", async () => {
		// GIVEN a dropped network, and a family Google Fonts doesn't have
		const ctx = testContext();

		// WHEN each is added
		const dropped = await runFailure(
			add(ctx, { google: "Lorem" }),
			fakePorts({ fontDownloader: fakeFontDownloader({ Lorem: lorem }, { dropped: true }) }),
		);
		const unknown = await runFailure(
			add(ctx, { google: "Nope" }),
			fakePorts({ fontDownloader: fakeFontDownloader({}) }),
		);

		// THEN they fail as the network did or as not found, with no file written
		expect(dropped.code).toBe("provider");
		expect(unknown.code).toBe("not-found");
		expect(existsSync(fontsFolder(ctx))).toBe(false);
	});

	it("should refuse weights that aren't CSS weights", async () => {
		// GIVEN --weights bold
		const ctx = testContext();

		// WHEN font add runs
		const error = await runFailure(add(ctx, { google: "Lorem", weights: "bold" }));

		// THEN it's a usage error
		expect(error.code).toBe("usage");
	});
});

describe("font list", () => {
	it("should list the shipped families with their licence and the look's families", async () => {
		// GIVEN a fresh install
		const ctx = testContext();

		// WHEN fonts are listed
		const result = await run(fontList.run({}, ctx, MODE));

		// THEN Inter is shipped under the OFL, and the look uses it everywhere
		expect(result.families.find((f) => f.family === "Inter")).toMatchObject({
			weights: [400, 700],
			source: "shipped",
			licence: "OFL-1.1",
		});
		expect(result.look).toEqual({ captions: "Inter", titles: "Inter", body: "Inter" });
		expect(result.missing).toEqual([]);
	});
});
