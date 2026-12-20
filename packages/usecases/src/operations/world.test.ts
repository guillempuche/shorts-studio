import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reportOf } from "@shorts-studio/domain/errors";
import { decodeWorld } from "@shorts-studio/domain/manifest/world-file";
import { Result } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { fakeJpeg } from "../test/characters.ts";
import { testContext } from "../test/context.ts";
import { run, runFailure } from "../test/fakes.ts";
import { seedWorld } from "../test/worlds.ts";
import { WORLD_EXAMPLES } from "../world-examples.ts";
import { worldFile } from "../world-files.ts";
import { configCheck } from "./config.ts";
import { worldAdd, worldCheck, worldList, worldShow } from "./world.ts";
import { worldImport } from "./world-make.ts";

const MODE = { dryRun: false, confirmed: true } as const;

type AddInput = Parameters<typeof worldAdd.run>[0];
const add = (ctx: Context, input: Partial<AddInput> & { name: string }) =>
	worldAdd.run(input as AddInput, ctx, MODE);

const savedWorld = (ctx: Context, name: string) =>
	JSON.parse(readFileSync(worldFile(ctx, name), "utf8")) as Record<string, unknown>;

/** Pictures the user has elsewhere on disk; their paths, comma-separated. */
const ownPictures = (ctx: Context, ...labels: ReadonlyArray<string>): string => {
	const dir = join(ctx.paths.data, "..", "camera");
	mkdirSync(dir, { recursive: true });
	return labels
		.map((label) => {
			writeFileSync(join(dir, `${label}.jpg`), fakeJpeg(label));
			return join(dir, `${label}.jpg`);
		})
		.join(",");
};

describe("world add", () => {
	it("should save a world from its flags", async () => {
		// GIVEN no worlds
		const ctx = testContext();

		// WHEN dusk is added with a style, an avoid list, a model and a scene
		const result = await run(
			add(ctx, {
				name: "dusk",
				style: "warm dusk light",
				avoid: "text, logos",
				model: "fake-fine",
				scenes: ["an empty bus stop"],
			}),
		);

		// THEN worlds/dusk.json holds exactly those fields
		expect(result.created).toBe(true);
		expect(savedWorld(ctx, "dusk")).toEqual({
			style: "warm dusk light",
			avoid: ["text", "logos"],
			model: "fake-fine",
			scenes: ["an empty bus stop"],
		});
	});

	it("should keep the fields a later call leaves out, and clear one given empty", async () => {
		// GIVEN dusk with a style and an avoid list
		const ctx = testContext();
		await run(add(ctx, { name: "dusk", style: "warm dusk light", avoid: "text" }));

		// WHEN only a model is set, then the avoid list is cleared
		await run(add(ctx, { name: "dusk", model: "fake-fine" }));
		const result = await run(add(ctx, { name: "dusk", avoid: "" }));

		// THEN the style stays, the model is set and the avoid list is gone
		expect(result.created).toBe(false);
		expect(savedWorld(ctx, "dusk")).toEqual({ style: "warm dusk light", model: "fake-fine" });
	});

	it("should set draft hints, keep them when a later call leaves them out, and clear one given empty", async () => {
		// GIVEN dream with a style
		const ctx = testContext();
		await run(add(ctx, { name: "dream", style: "pastel haze" }));

		// WHEN its hints are set, then only its style changes, then its glow is cleared
		await run(
			add(ctx, {
				name: "dream",
				motionSpeed: "0.6",
				grade: "faded",
				grain: "fine",
				glow: "soft",
				cut: "crossfade",
			}),
		);
		await run(add(ctx, { name: "dream", style: "pastel haze, floating light" }));
		const result = await run(add(ctx, { name: "dream", glow: "" }));

		// THEN the other hints stayed through the style edit, and show says them
		expect(savedWorld(ctx, "dream")).toEqual({
			style: "pastel haze, floating light",
			draft: { motionSpeed: 0.6, grade: "faded", grain: "fine", cut: "crossfade" },
		});
		expect(worldAdd.render?.(result)).toContain(
			"draft: motion speed 0.6, grade faded, grain fine, cut crossfade",
		);
	});

	it("should drop the draft hints when the last one is cleared", async () => {
		// GIVEN dream with only a grade
		const ctx = testContext();
		await run(add(ctx, { name: "dream", style: "pastel haze", grade: "mono" }));

		// WHEN the grade is cleared
		await run(add(ctx, { name: "dream", grade: "" }));

		// THEN the file has no draft object left
		expect(savedWorld(ctx, "dream")).toEqual({ style: "pastel haze" });
	});

	it("should refuse a motion speed out of range or not a number, saving nothing", async () => {
		// GIVEN dream with a style
		const ctx = testContext();
		await run(add(ctx, { name: "dream", style: "pastel haze" }));

		// WHEN its speed is set too fast, then to a word
		const tooFast = await runFailure(add(ctx, { name: "dream", motionSpeed: "3" }));
		const word = await runFailure(add(ctx, { name: "dream", motionSpeed: "slow" }));

		// THEN both fail naming the speed, and the file is as it was
		expect(tooFast.code).toBe("usage");
		expect(tooFast.message).toContain("motionSpeed");
		expect(word.message).toContain("motionSpeed");
		expect(savedWorld(ctx, "dream")).toEqual({ style: "pastel haze" });
	});

	it("should copy an example the CLI ships", async () => {
		// GIVEN no worlds
		const ctx = testContext();

		// WHEN daylight is added from the soft-daylight example
		await run(add(ctx, { name: "daylight", fromExample: "soft-daylight" }));

		// THEN it holds the example's style and scenes, and no model
		const world = savedWorld(ctx, "daylight");
		expect(world["style"]).toContain("daylight");
		expect(world["scenes"]).toHaveLength(2);
		expect(world).not.toHaveProperty("model");
	});

	it("should refuse a world without a style, saving nothing", async () => {
		// GIVEN no worlds
		const ctx = testContext();

		// WHEN dusk is added with only an avoid list
		const error = await runFailure(add(ctx, { name: "dusk", avoid: "text" }));

		// THEN it fails asking for a style, and there's no file
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--style");
		await runFailure(worldShow.run({ name: "dusk" }, ctx, MODE));
	});

	it("should refuse a model the provider doesn't offer", async () => {
		// GIVEN no worlds
		const ctx = testContext();

		// WHEN dusk names a model that isn't there
		const error = await runFailure(add(ctx, { name: "dusk", style: "dusk", model: "nope" }));

		// THEN nothing is saved and the model is named
		expect(error.message).toContain("nope");
		await runFailure(worldShow.run({ name: "dusk" }, ctx, MODE));
	});

	it("should keep reference pictures, at most four", async () => {
		// GIVEN dusk with four pictures
		const ctx = testContext();
		const four = ownPictures(ctx, "a", "b", "c", "d");
		const result = await run(add(ctx, { name: "dusk", style: "dusk", refs: four }));
		expect(result.world.pictures).toHaveLength(4);

		// WHEN a fifth is added
		const error = await runFailure(add(ctx, { name: "dusk", refs: ownPictures(ctx, "e") }));

		// THEN it's refused, saying a world takes at most four
		expect(error.code).toBe("usage");
		expect(error.message).toContain("at most 4");
	});

	it("should refuse a name that can't be a file's", async () => {
		// GIVEN no worlds
		// WHEN a world is added as Dusk/1
		const error = await runFailure(add(testContext(), { name: "Dusk/1", style: "dusk" }));

		// THEN it's a usage error
		expect(error.code).toBe("usage");
	});
});

describe("world list and show", () => {
	it("should list every world with what's wrong with a broken one", async () => {
		// GIVEN a good world and one with a misspelt key
		const ctx = testContext();
		seedWorld(ctx, "daylight", { style: "daylight" });
		seedWorld(ctx, "dusk", { style: "dusk", avoyd: ["text"] });

		// WHEN the worlds are listed
		const result = await run(worldList.run({}, ctx, MODE));

		// THEN both are there, and dusk's problem names the key
		expect(result.worlds.map((world) => world.name)).toEqual(["daylight", "dusk"]);
		expect(result.worlds[1]?.problem).toContain("avoyd");
	});

	it("should fail not-found for a world that isn't there, suggesting the closest", async () => {
		// GIVEN daylight
		const ctx = testContext();
		seedWorld(ctx, "daylight", { style: "daylight" });

		// WHEN dayligt is shown
		const error = await runFailure(worldShow.run({ name: "dayligt" }, ctx, MODE));

		// THEN it's not found, and daylight is suggested
		expect(error.code).toBe("not-found");
		expect(error.fix).toContain("daylight");
	});
});

describe("world check", () => {
	it("should name each broken world and pass the good ones", async () => {
		// GIVEN a good world, one with a typo and one with an unknown model
		const ctx = testContext();
		seedWorld(ctx, "daylight", { style: "daylight" });
		seedWorld(ctx, "dusk", { style: "dusk", avoyd: ["text"] });
		seedWorld(ctx, "dream", { style: "dream", model: "nope" });
		seedWorld(ctx, "sepia", { style: "old", draft: { grade: "sepia" } });

		// WHEN every world is checked
		const error = await runFailure(worldCheck.run({ name: undefined }, ctx, MODE));

		// THEN dusk's key, dream's model and sepia's grade (with the grades it takes) are named
		const found = reportOf(error)
			.problems?.map((problem) => problem.what)
			.join("\n");
		expect(found).toContain("avoyd");
		expect(found).toContain("nope");
		expect(found).toContain("warm-film");
		expect(error.message).not.toContain("daylight");
	});

	it("should pass when every world is fine", async () => {
		// GIVEN one good world
		const ctx = testContext();
		seedWorld(ctx, "daylight", { style: "daylight", model: "fake-fine" });

		// WHEN it's checked
		const result = await run(worldCheck.run({ name: undefined }, ctx, MODE));

		// THEN it's listed as fine
		expect(result.worlds).toEqual(["daylight"]);
	});

	it("should pass a world with negative wording or an avoid list its model won't get, warning about each", async () => {
		// GIVEN a world whose style forbids people and which avoids text, made with fake-fast,
		// which reads neither a negative prompt nor exclusions
		const ctx = testContext();
		seedWorld(ctx, "dusk", { style: "warm light, no people", avoid: ["text"] });

		// WHEN it's checked
		const result = await run(worldCheck.run({ name: undefined }, ctx, MODE));

		// THEN it can be used, with one warning about the wording and one about the avoid list
		expect(result.worlds).toEqual(["dusk"]);
		expect(result.warnings).toEqual([
			expect.stringMatching(/^dusk's style: "no people" may draw what it names/u),
			expect.stringMatching(/^dusk's avoid list \(text\) isn't sent to fake-fast/u),
		]);
	});

	it('should not warn about "no …" or the avoid list for a model that reads exclusions', async () => {
		// GIVEN the same world, made with a fake-fast that reads exclusions, as Nano Banana does
		const ctx = testContext({ config: { models: { "fake-fast": { avoid: "exclude" } } } });
		seedWorld(ctx, "dusk", { style: "warm light, no people", avoid: ["text"] });

		// WHEN it's checked
		const result = await run(worldCheck.run({ name: undefined }, ctx, MODE));

		// THEN it passes with no warnings: the model keeps out what "no" names, and gets the list
		expect(result.warnings).toEqual([]);
	});

	it("should show doctor the same problems, and a default world with no file", async () => {
		// GIVEN a world with a typo, and a brand whose default world isn't there
		const ctx = testContext({ brand: { defaultWorld: "dream" } });
		seedWorld(ctx, "dusk", { style: "dusk", avoyd: ["text"] });

		// WHEN doctor runs
		const error = await runFailure(configCheck.run({}, ctx, MODE));

		// THEN it fails on its worlds row, naming both
		expect(error.message).toMatch(/✗ worlds/);
		expect(error.message).toContain("avoyd");
		expect(error.message).toContain("defaultWorld dream");
	});
});

describe("world import", () => {
	/** A notes file with `table`; its path. */
	const notes = (ctx: Context, table: string): string => {
		const file = join(ctx.paths.data, "..", "worlds.md");
		writeFileSync(file, `# Looks to try\n\n${table}\n\nMore notes.\n`);
		return file;
	};

	it("should make one world per row", async () => {
		// GIVEN a table of two worlds, one with an avoid list and a model
		const ctx = testContext();
		const file = notes(
			ctx,
			[
				"| name | style | avoid | model |",
				"| --- | --- | --- | --- |",
				"| daylight | soft daylight | text, logos | fake-fine |",
				"| dream | pastel haze | | |",
			].join("\n"),
		);

		// WHEN it's imported
		const result = await run(worldImport.run({ file }, ctx, MODE));

		// THEN both worlds are saved with their fields
		expect(result.worlds).toEqual(["daylight", "dream"]);
		expect(savedWorld(ctx, "daylight")).toEqual({
			style: "soft daylight",
			avoid: ["text", "logos"],
			model: "fake-fine",
		});
		expect(savedWorld(ctx, "dream")).toEqual({ style: "pastel haze" });
	});

	it("should save no world when one row is bad, naming the row", async () => {
		// GIVEN a table whose third row has no style
		const ctx = testContext();
		const file = notes(
			ctx,
			[
				"| name | style |",
				"|---|---|",
				"| daylight | soft daylight |",
				"| dream | pastel haze |",
				"| dusk | |",
			].join("\n"),
		);

		// WHEN it's imported
		const error = await runFailure(worldImport.run({ file }, ctx, MODE));

		// THEN row 3 is named and no world was saved
		expect(error.code).toBe("usage");
		expect(error.message).toContain("Row 3");
		expect((await run(worldList.run({}, ctx, MODE))).worlds).toEqual([]);
	});
});

describe("the example worlds", () => {
	it("should each be a world with test scenes, and name no model", () => {
		// GIVEN the examples the CLI ships
		// WHEN each is read as a world
		// THEN each is valid, has scenes to sample, and changes no price by naming a model
		for (const [name, example] of Object.entries(WORLD_EXAMPLES)) {
			const read = decodeWorld(example);
			expect(Result.isSuccess(read), name).toBe(true);
			expect(example["scenes"], name).toBeDefined();
			expect(example, name).not.toHaveProperty("model");
		}
	});
});
