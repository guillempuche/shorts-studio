import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RunMode } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { brandFile } from "../brand-files.ts";
import { fakeVoiceMaker } from "../test/audio-makers.ts";
import { fakeBrands } from "../test/brands.ts";
import { fakeMediaTools, fakePorts, run, runFailure } from "../test/fakes.ts";
import { voiceAdd, voicePreview, voiceSearch } from "./voice.ts";

const MODE: RunMode = { dryRun: false, confirmed: true };

const add = (
	ctx: ReturnType<typeof testContext>,
	fields: Partial<Parameters<typeof voiceAdd.run>[0]> = {},
) =>
	voiceAdd.run(
		{
			name: "bright-young",
			voiceId: "v-bright",
			languages: "en",
			owner: undefined,
			vibe: undefined,
			model: undefined,
			preview: undefined,
			brand: undefined,
			...fields,
		},
		ctx,
		MODE,
	);

describe("voice search", () => {
	it("should list voices that speak the language asked for, naming those in the library", async () => {
		// GIVEN a library with v-deep saved as narrator
		const ctx = testContext({
			brand: {
				voices: { narrator: { provider: "fake-voices", voiceId: "v-deep", languages: ["en"] } },
			},
		});

		// WHEN voices speaking Catalan are searched for
		const result = await run(
			voiceSearch.run({ query: undefined, language: "ca", limit: undefined }, ctx, MODE),
		);

		// THEN only the voice that speaks it comes back, with its sample and its library name
		expect(result.voices).toEqual([
			expect.objectContaining({
				voiceId: "v-deep",
				inLibrary: "narrator",
				previewUrl: "https://voices.example/deep.mp3",
			}),
		]);
	});
});

describe("voice add", () => {
	it("should save the voice in brand.json, keeping what's there, and add a shared voice to the account", async () => {
		// GIVEN a brand.json with a style already
		const ctx = testContext();
		mkdirSync(ctx.paths.data, { recursive: true });
		writeFileSync(
			join(ctx.paths.data, "brand.json"),
			JSON.stringify({ imagePrompt: { suffix: "film grain" } }),
		);
		const maker = fakeVoiceMaker();

		// WHEN a shared voice is saved, with its owner and how it sounds
		const result = await run(
			add(ctx, { owner: "owner-1", vibe: "playful, young" }),
			fakePorts({ voiceMaker: maker }),
		);

		// THEN brand.json keeps its style and gains the voice, by the provider in use
		const brand = JSON.parse(readFileSync(join(ctx.paths.data, "brand.json"), "utf8"));
		expect(brand.imagePrompt).toEqual({ suffix: "film grain" });
		expect(brand.voices["bright-young"]).toEqual({
			provider: "fake-voices",
			voiceId: "v-bright",
			languages: ["en"],
			vibe: ["playful", "young"],
		});
		// AND it was added to the account
		expect(maker.added).toEqual(["v-bright"]);
		expect(result.addedToAccount).toBe(true);
	});

	it("should save the voice in a brand profile's library with --brand, leaving brand.json", async () => {
		// GIVEN a profile north
		const ctx = testContext();
		const brands = fakeBrands({ north: { brand: {} } });

		// WHEN a voice is saved for north
		const result = await run(add(ctx, { brand: "north" }), fakePorts({ brands }));

		// THEN north's file has it, and brand.json wasn't made
		const saved = JSON.parse(readFileSync(brandFile(ctx.paths.data, "north"), "utf8"));
		expect(saved.voices["bright-young"]).toEqual(expect.objectContaining({ voiceId: "v-bright" }));
		expect(result).toEqual(expect.objectContaining({ brand: "north" }));
		expect(existsSync(join(ctx.paths.data, "brand.json"))).toBe(false);
	});

	it("should refuse a brand that isn't a profile before changing the account", async () => {
		// GIVEN a profile north
		const ctx = testContext();
		const maker = fakeVoiceMaker();
		const brands = fakeBrands({ north: { brand: {} } });

		// WHEN a shared voice is saved for nort
		const error = await runFailure(
			add(ctx, { brand: "nort", owner: "owner-1" }),
			fakePorts({ voiceMaker: maker, brands }),
		);

		// THEN it's a usage error suggesting north, and the account is as it was
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("north");
		expect(maker.added).toEqual([]);
	});

	it.each([
		["a name scripts can't use", { name: "Bright Young" }, "lowercase"],
		["a language that isn't a code", { languages: "English" }, "ISO 639"],
	])("should refuse %s, changing nothing", async (_, fields, why) => {
		// GIVEN no library yet
		const ctx = testContext();
		const maker = fakeVoiceMaker();

		// WHEN the voice is saved with that
		const error = await runFailure(add(ctx, fields), fakePorts({ voiceMaker: maker }));

		// THEN it's refused, saying why, and the account is untouched
		expect(error.code).toBe("usage");
		expect(`${error.message} ${error.fix}`).toContain(why);
		expect(maker.added).toHaveLength(0);
	});
});

describe("voice add and a brand.json it can't read", () => {
	it("should refuse a brand.json whose voices aren't an object, leaving it as it is", async () => {
		// GIVEN a brand.json whose voices a hand edit made a list
		const ctx = testContext();
		mkdirSync(ctx.paths.data, { recursive: true });
		const file = join(ctx.paths.data, "brand.json");
		writeFileSync(file, JSON.stringify({ voices: ["x"] }));

		// WHEN a voice is saved
		const error = await runFailure(add(ctx), fakePorts({ voiceMaker: fakeVoiceMaker() }));

		// THEN it's refused, naming the file, and the file is untouched
		expect(error.code).toBe("failed");
		expect(error.message).toContain("voices");
		expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ voices: ["x"] });
	});

	it("should refuse a sample address that isn't https", async () => {
		// GIVEN no library yet
		const ctx = testContext();

		// WHEN a voice is saved with an http sample
		const error = await runFailure(
			add(ctx, { preview: "http://voices.example/a.mp3" }),
			fakePorts(),
		);

		// THEN it says the address must be https
		expect(error.code).toBe("usage");
		expect(error.message).toContain("https://");
	});
});

describe("voice preview", () => {
	it("should fetch a sample once and play it", async () => {
		// GIVEN a sample address
		const ctx = testContext();
		const media = fakeMediaTools();
		mkdirSync(ctx.paths.cache, { recursive: true });

		// WHEN it's previewed
		await run(
			voicePreview.run({ name: undefined, url: "https://voices.example/deep.mp3" }, ctx, MODE),
			fakePorts({ mediaTools: media }),
		);

		// THEN it was played from the cache
		expect(media.played[0]).toContain(join(ctx.paths.cache, "voice-samples"));
	});

	it("should refuse an address that isn't https", async () => {
		const ctx = testContext();
		const error = await runFailure(
			voicePreview.run({ name: undefined, url: "file:///etc/passwd" }, ctx, MODE),
		);
		expect(error.code).toBe("usage");
	});
});
