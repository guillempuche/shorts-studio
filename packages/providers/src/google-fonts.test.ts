import { hashBytes } from "@shorts-studio/usecases/files";
import { FontDownloader } from "@shorts-studio/usecases/render/ports";
import { fontDownloaderContract } from "@shorts-studio/usecases/test/font-downloader.contract";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import { googleFontsLayer } from "./google-fonts.ts";
import { closedUrl, providerContext, providerOf } from "./test/context.ts";
import {
	type FakeGoogleFontsOptions,
	fakeFontBytes,
	startFakeGoogleFonts,
} from "./test/google-fonts-server.ts";

/** The provider talking to `url` instead of Google. */
const googleFontsAt = (url: string) =>
	providerOf(
		FontDownloader,
		googleFontsLayer,
		providerContext({ endpoints: { "google-fonts": url } }),
	);

/** The provider talking to a local fake set up with `options`. */
const withFake = async (options: FakeGoogleFontsOptions = {}) => {
	const fake = await startFakeGoogleFonts(options);
	onTestFinished(() => fake.close());
	return { fake, fonts: await googleFontsAt(fake.url) };
};

fontDownloaderContract("Google Fonts", {
	family: "Inter",
	make: async ({ answer }) => (await withFake(answer === "dropped" ? { dropAfter: 1 } : {})).fonts,
});

/** What came back, as `weight` or `weight italic`, sorted. */
const facesOf = (fonts: ReadonlyArray<{ weight: number; italic: boolean }>) =>
	fonts.map((font) => `${font.weight}${font.italic ? " italic" : ""}`).sort();

describe("Google Fonts download", () => {
	it("should download 400 and 700 upright, each from its own file", async () => {
		// GIVEN Google Fonts with Inter upright in 400 and 700
		const { fake, fonts } = await withFake({
			families: { Inter: { upright: [400, 700], italic: [] } },
		});

		// WHEN 700 and 400 are asked for
		const downloaded = await Effect.runPromise(fonts.download("Inter", [700, 400]));

		// THEN both come back upright, with their files' bytes
		expect(facesOf(downloaded)).toEqual(["400", "700"]);
		// By hash: a deep compare of two 400 KB arrays takes seconds on a CI runner.
		for (const font of downloaded)
			expect(hashBytes(font.bytes)).toBe(hashBytes(fakeFontBytes(font.weight)));
		// AND the files came from the fake, not fonts.gstatic.com, asked for as a non-browser
		expect(fake.paths.filter((path) => path.endsWith(".ttf"))).toHaveLength(2);
		expect(fake.userAgents.every((agent) => !agent?.includes("Mozilla"))).toBe(true);
	});

	it("should bring the italics a family has, and leave out those it doesn't", async () => {
		// GIVEN Google Fonts with Inter italic in 400 only
		const { fonts } = await withFake({
			families: { Inter: { upright: [400, 700], italic: [400] } },
		});

		// WHEN 400 and 700 are asked for
		const downloaded = await Effect.runPromise(fonts.download("Inter", [400, 700]));

		// THEN both come upright, and the one italic it has
		expect(facesOf(downloaded)).toEqual(["400", "400 italic", "700"]);
	});

	it("should bring only upright weights when a family has no italics", async () => {
		// GIVEN Google Fonts with a family that has no italics, so asking for them answers 400
		const { fonts } = await withFake({
			families: { "Open Sans": { upright: [400, 700], italic: [] } },
		});

		// WHEN its 400 and 700 are asked for
		const downloaded = await Effect.runPromise(fonts.download("Open Sans", [400, 700]));

		// THEN the upright ones come back, and the missing italics fail nothing
		expect(facesOf(downloaded)).toEqual(["400", "700"]);
	});

	it("should fail as not-found for a family Google Fonts doesn't have, pointing at its site", async () => {
		// GIVEN Google Fonts, which answers 400 for a family it doesn't have
		const { fonts } = await withFake();

		// WHEN a misspelt family is asked for
		const error = await Effect.runPromise(Effect.flip(fonts.download("Intre", [400, 700])));

		// THEN it is not-found, naming the family, and says to check the spelling on fonts.google.com
		expect(error.code).toBe("not-found");
		expect(error.message).toContain('"Intre"');
		expect(error.fix).toContain("spelling");
		expect(error.fix).toContain("fonts.google.com");
	});

	it("should fail as not-found, naming the weights it has, when some upright weight is missing", async () => {
		// GIVEN Google Fonts with a family only in 400
		const { fake, fonts } = await withFake({
			families: { Lobster: { upright: [400], italic: [] } },
		});

		// WHEN 400 and 700 are asked for
		const error = await Effect.runPromise(Effect.flip(fonts.download("Lobster", [400, 700])));

		// THEN it fails without downloading a file, and the fix names the weight it has
		expect(error.code).toBe("not-found");
		expect(error.message).toContain("700");
		expect(error.fix).toContain("--weights 400");
		expect(fake.paths.filter((path) => path.endsWith(".ttf"))).toEqual([]);
	});

	it("should fail as a provider error, returning nothing, when the connection drops after 1 of 2 files", async () => {
		// GIVEN Google Fonts that drops the connection halfway through the second file
		const { fonts } = await withFake({
			families: { Inter: { upright: [400, 700], italic: [] } },
			dropAfter: 1,
		});

		// WHEN 400 and 700 are asked for
		const result = await Effect.runPromise(Effect.result(fonts.download("Inter", [400, 700])));

		// THEN the whole call fails, with no fonts, and says to check the network and run it again
		expect(result._tag).toBe("Failure");
		if (result._tag !== "Failure") return;
		expect(result.failure.code).toBe("provider");
		expect(result.failure.fix).toContain("network");
		expect(result.failure.fix).toContain("run it again");
	});

	it("should fail as a provider error when Google Fonts answers 500", async () => {
		// GIVEN Google Fonts failing every request
		const { fonts } = await withFake({ status: 500 });

		// WHEN a family is asked for
		const error = await Effect.runPromise(Effect.flip(fonts.download("Inter", [400])));

		// THEN it is a provider error naming the status, with the fix to try again
		expect(error.code).toBe("provider");
		expect(error.message).toContain("500");
		expect(error.fix).toContain("run it again");
	});

	it("should name the address it was pointed at when that can't be reached", async () => {
		// GIVEN Google Fonts pointed at an address where nothing listens, as the sandbox does
		const url = await closedUrl();
		const fonts = await googleFontsAt(url);

		// WHEN a family is asked for
		const error = await Effect.runPromise(Effect.flip(fonts.download("Inter", [400])));

		// THEN it is a provider error whose fix names the variable and the address
		expect(error.code).toBe("provider");
		expect(error.fix).toContain("SHORTS_GOOGLE_FONTS_URL");
		expect(error.fix).toContain(url);
	});
});
