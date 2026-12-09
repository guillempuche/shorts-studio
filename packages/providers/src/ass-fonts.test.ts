import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { tempDir } from "@shorts-studio/usecases/test/context";
import { shippedTextFonts } from "@shorts-studio/usecases/test/fonts";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { assFontsFolder, filterPath } from "./ass-fonts.ts";

describe("assFontsFolder", () => {
	it("should write the caption family's files once, and reuse the folder after", async () => {
		// GIVEN an empty cache and a draft's fonts, Inter for captions
		const cache = tempDir();
		const fonts = shippedTextFonts();

		// WHEN the folder is asked for twice
		const first = await Effect.runPromise(assFontsFolder(cache, fonts));
		const second = await Effect.runPromise(assFontsFolder(cache, fonts));

		// THEN it's the same folder, holding only Inter's two files, and no temporary folder is left
		expect(second).toBe(first);
		expect(readdirSync(first)).toHaveLength(2);
		expect(readdirSync(join(cache, "fonts"))).toEqual([basename(first)]);
	});

	it("should make the folder again when a file in it is cut short or gone", async () => {
		// GIVEN a folder made, then one of its files emptied and another removed
		const cache = tempDir();
		const fonts = shippedTextFonts();
		const dir = await Effect.runPromise(assFontsFolder(cache, fonts));
		const [a, b] = readdirSync(dir);
		writeFileSync(join(dir, a as string), "");
		rmSync(join(dir, b as string));

		// WHEN the folder is asked for again
		await Effect.runPromise(assFontsFolder(cache, fonts));

		// THEN both files are whole again
		expect(readdirSync(dir).sort()).toEqual([a, b].sort());
		expect(existsSync(join(dir, a as string))).toBe(true);
	});

	it("should give every render the same folder when several ask at once", async () => {
		// GIVEN an empty cache
		const cache = tempDir();
		const fonts = shippedTextFonts();

		// WHEN five renders ask for the folder at once
		const dirs = await Effect.runPromise(
			Effect.all(
				Array.from({ length: 5 }, () => assFontsFolder(cache, fonts)),
				{ concurrency: "unbounded" },
			),
		);

		// THEN they share one whole folder
		expect(new Set(dirs).size).toBe(1);
		expect(readdirSync(join(cache, "fonts"))).toHaveLength(1);
	});
});

describe("filterPath", () => {
	it("should escape a Windows path, quotes and a colon for an ffmpeg filter graph", () => {
		// GIVEN a Windows cache path and a path with a quote and a comma
		// WHEN each is written as a filter value
		// THEN the drive colon and backslashes survive both levels of ffmpeg's escaping
		expect(filterPath("C:\\Users\\me\\cache")).toBe("C\\\\:\\\\\\\\Users\\\\\\\\me\\\\\\\\cache");
		expect(filterPath("/tmp/it's,here")).toBe("/tmp/it\\\\\\'s\\,here");
		expect(filterPath("/Users/me/Library/Caches/shorts-studio/fonts/0a1b")).toBe(
			"/Users/me/Library/Caches/shorts-studio/fonts/0a1b",
		);
	});
});
