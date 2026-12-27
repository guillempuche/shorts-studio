import {
	appendFileSync,
	chmodSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { decodeWorld } from "@shorts-studio/domain/manifest/world-file";
import { reportOf } from "@shorts-studio/kernel";
import { Result } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { fakeJpeg } from "../test/characters.ts";
import { testContext } from "../test/context.ts";
import { run, runFailure } from "../test/fakes.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { WORLD_EXAMPLES } from "../world-examples.ts";
import { worldFile, worldsFolder } from "../world-files.ts";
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

describe("world add --repair", () => {
	const BROKEN = '{"stile": "pastel haze", "avoid": ["text"], "draft": {"grade": "sepia"}}\r\n';

	/** Writes dream.json exactly as given, and gives the world a reference picture. */
	const brokenDream = (ctx: Context, text = BROKEN) => {
		seedWorld(ctx, "dream", {});
		writeFileSync(worldFile(ctx, "dream"), text);
		seedWorldPictures(ctx, "dream", "sky");
	};
	/** Shows a world's repair, then saves it as the step says, with `flags` the user gave. */
	const repaired = async (ctx: Context, flags: Partial<AddInput> = {}) => {
		const shown = await run(add(ctx, { ...flags, name: "dream", repair: "show" }));
		const repairHash = shown.repair?.repairHash;
		return run(add(ctx, { ...flags, name: "dream", repair: "save", repairHash }));
	};
	const dreamText = (ctx: Context) => readFileSync(worldFile(ctx, "dream"), "utf8");

	it("should say what a repair changes, save nothing, and name the call that saves", async () => {
		// GIVEN a world with a misspelt style and a grade that isn't one
		const ctx = testContext();
		brokenDream(ctx);
		const filesBefore = readdirSync(worldsFolder(ctx));

		// WHEN its repair is shown
		const result = await run(add(ctx, { name: "dream", repair: "show" }));

		// THEN both changes are named, with the world as it would be
		expect(result.repair?.saved).toBe(false);
		expect(result.repair?.changes).toEqual([
			expect.stringContaining('draft.grade "sepia" is dropped'),
			"stile is renamed to style",
		]);
		expect(result.world).toMatchObject({ style: "pastel haze", avoid: ["text"] });
		expect(result.world.pictures).toHaveLength(1);
		// AND nothing is written
		expect(dreamText(ctx)).toBe(BROKEN);
		expect(readdirSync(worldsFolder(ctx))).toEqual(filesBefore);
		// AND the save waits for the user's yes
		expect(result.nextSteps).toEqual([
			expect.objectContaining({
				tool: "world_add",
				args: { name: "dream", repair: "save", repairHash: result.repair?.repairHash },
				note: expect.stringContaining("only after the user's yes"),
			}),
		]);
	});

	it("should save the repair, keeping the pictures and the broken file's exact bytes", async () => {
		// GIVEN the same world
		const ctx = testContext();
		brokenDream(ctx);
		const pictures = (await run(worldShow.run({ name: "dream" }, ctx, MODE))).world.pictures;

		// WHEN its repair is saved
		const result = await repaired(ctx);

		// THEN the world has its valid fields and its picture
		expect(savedWorld(ctx, "dream")).toEqual({ style: "pastel haze", avoid: ["text"] });
		expect(result.world.problem).toBeUndefined();
		expect(result.world.pictures).toEqual(pictures);
		// AND the broken file is kept, and isn't a world of its own
		expect(result.repair?.saved).toBe(true);
		expect(readFileSync(result.repair?.copy ?? "", "utf8")).toBe(BROKEN);
		const listed = await run(worldList.run({}, ctx, MODE));
		expect(listed.worlds.map(({ name }) => name)).toEqual(["dream"]);
	});

	it("should keep both broken files when a world breaks twice", async () => {
		// GIVEN a world repaired once, then broken in another way
		const ctx = testContext();
		brokenDream(ctx);
		const first = await repaired(ctx);
		writeFileSync(worldFile(ctx, "dream"), '{"style": "x", "camera": 1}');

		// WHEN it's repaired again
		const second = await repaired(ctx);

		// THEN each copy has its own mistake
		expect(readFileSync(first.repair?.copy ?? "", "utf8")).toBe(BROKEN);
		expect(readFileSync(second.repair?.copy ?? "", "utf8")).toContain("camera");
	});

	it("should refuse to save when the file changed since the repair was shown", async () => {
		// GIVEN a repair shown, then another edit of the file
		const ctx = testContext();
		brokenDream(ctx);
		const { repair } = await run(add(ctx, { name: "dream", grade: "faded", repair: "show" }));
		const edited = '{"stile": "neon", "camera": 1}';
		writeFileSync(worldFile(ctx, "dream"), edited);

		// WHEN the repair is saved
		const error = await runFailure(
			add(ctx, { name: "dream", grade: "faded", repair: "save", repairHash: repair?.repairHash }),
		);

		// THEN nothing is written, no copy either, and the step shows it again with the same flags
		expect(error.code).toBe("conflict");
		expect(dreamText(ctx)).toBe(edited);
		expect(readdirSync(worldsFolder(ctx)).some((file) => file.includes(".broken-"))).toBe(false);
		expect(error.nextSteps?.[0]?.args).toEqual({ name: "dream", grade: "faded", repair: "show" });
	});

	it("should refuse to save a repair that wasn't shown", async () => {
		// GIVEN a broken world
		const ctx = testContext();
		brokenDream(ctx);

		// WHEN its repair is saved straight away
		const error = await runFailure(add(ctx, { name: "dream", repair: "save" }));

		// THEN nothing is written, and the step shows it
		expect(error.code).toBe("usage");
		expect(dreamText(ctx)).toBe(BROKEN);
		expect(error.nextSteps?.[0]?.args).toEqual({ name: "dream", repair: "show" });
	});

	it("should leave the repaired world alone when the save is sent twice", async () => {
		// GIVEN a repair saved
		const ctx = testContext();
		brokenDream(ctx);
		const { repair } = await run(add(ctx, { name: "dream", repair: "show" }));
		const save = { name: "dream", repair: "save", repairHash: repair?.repairHash } as const;
		await run(add(ctx, save));
		const files = readdirSync(worldsFolder(ctx));

		// WHEN the same call comes again
		const again = await run(add(ctx, save));

		// THEN it finds nothing to repair
		expect(again.repair).toEqual({ saved: false, changes: [] });
		expect(again.warnings.join()).not.toContain("applied no flags");
		expect(readdirSync(worldsFolder(ctx))).toEqual(files);
	});

	it("should say what a repair means for posts in the world", async () => {
		// GIVEN a broken world
		const ctx = testContext();
		brokenDream(ctx);

		// WHEN its repair is shown, without and with a new reference picture
		const plain = await run(add(ctx, { name: "dream", repair: "show" }));
		const refs = ownPictures(ctx, "stairs");
		const withPicture = await run(add(ctx, { name: "dream", refs, repair: "show" }));

		// THEN only the picture asks for approval again
		expect(plain.repair?.effects).toMatch(
			/^Images already made stay, and no script needs approving/,
		);
		expect(plain.repair?.effects).toContain("only if its draft hints");
		expect(withPicture.repair?.effects).toContain("need the user's approval again");
	});

	it("should put the flags given over what's kept, in the save it names too", async () => {
		// GIVEN the same world, and a grade the user chose for the one dropped
		const ctx = testContext();
		brokenDream(ctx);
		const flags = { name: "dream", grade: "faded", scenes: ["a stair"] } as const;

		// WHEN its repair is shown with it
		const result = await run(add(ctx, { ...flags, repair: "show" }));

		// THEN the preview and the next call have it
		expect(result.world.draft).toEqual({ grade: "faded" });
		expect(result.nextSteps?.[0]?.args).toEqual({
			name: "dream",
			grade: "faded",
			scenes: '["a stair"]',
			repair: "save",
			repairHash: result.repair?.repairHash,
		});
	});

	it("should refuse to save flags that weren't shown", async () => {
		// GIVEN a repair shown as the file alone makes it
		const ctx = testContext();
		brokenDream(ctx);
		const repairHash = (await run(add(ctx, { name: "dream", repair: "show" }))).repair?.repairHash;
		const files = readdirSync(worldsFolder(ctx));

		// WHEN it's saved with a style, a hint or a picture nobody saw
		const save = { name: "dream", repair: "save", repairHash } as const;
		const style = await runFailure(add(ctx, { ...save, style: "never shown" }));
		const grade = await runFailure(add(ctx, { ...save, grade: "faded" }));
		const refs = await runFailure(add(ctx, { ...save, refs: ownPictures(ctx, "stairs") }));

		// THEN each is refused with nothing written, and the step shows it with that flag
		expect([style.code, grade.code, refs.code]).toEqual(["conflict", "conflict", "conflict"]);
		expect(dreamText(ctx)).toBe(BROKEN);
		expect(readdirSync(worldsFolder(ctx))).toEqual(files);
		expect((await run(worldShow.run({ name: "dream" }, ctx, MODE))).world.pictures).toHaveLength(1);
		expect(grade.nextSteps?.[0]?.args).toEqual({ name: "dream", grade: "faded", repair: "show" });
	});

	it("should save the picture that was shown, not another put in its place", async () => {
		// GIVEN a repair shown with a new reference picture, replaced since
		const ctx = testContext();
		brokenDream(ctx);
		const refs = ownPictures(ctx, "stairs");
		const flags = { name: "dream", refs } as const;
		const repairHash = (await run(add(ctx, { ...flags, repair: "show" }))).repair?.repairHash;
		appendFileSync(refs, "another");

		// WHEN it's saved
		const error = await runFailure(add(ctx, { ...flags, repair: "save", repairHash }));

		// THEN it's refused
		expect(error.code).toBe("conflict");
	});

	it("should refuse more pictures than a world keeps before the user is asked", async () => {
		// GIVEN a broken world with one picture
		const ctx = testContext();
		brokenDream(ctx);

		// WHEN its repair is shown with four more
		const refs = ownPictures(ctx, "a", "b", "c", "d");
		const error = await runFailure(add(ctx, { name: "dream", refs, repair: "show" }));

		// THEN it says how many it keeps
		expect(error.code).toBe("usage");
		expect(error.message).toContain("at most 4");
	});

	it("should show a file that isn't JSON again with its fields, then save what was shown", async () => {
		// GIVEN a file cut off mid-way
		const CUT = '{"avoid": ["text"], "style": "pas';
		const ctx = testContext();
		brokenDream(ctx, CUT);

		// WHEN its repair is shown, and saved without a style
		const first = await run(add(ctx, { name: "dream", repair: "show" }));
		const error = await runFailure(add(ctx, { name: "dream", repair: "save" }));

		// THEN the text is there to read the fields from, and the next call shows it again with them
		expect(first.repair?.text).toBe(CUT);
		expect(first.repair).not.toHaveProperty("repairHash");
		expect(first.world.problem).toBe("it has no style");
		expect(first.nextSteps).toEqual([
			expect.objectContaining({
				args: { name: "dream", style: "<style>", repair: "show" },
				fill: ["style"],
				note: expect.stringContaining("pass its other fields too"),
			}),
		]);
		// AND nothing was saved
		expect(error.code).toBe("usage");
		expect(dreamText(ctx)).toBe(CUT);

		// WHEN that call is made with the fields, and then the one it gives
		const flags = { style: "pastel", avoid: "text" };
		const second = await run(add(ctx, { ...flags, name: "dream", repair: "show" }));
		await run(add(ctx, second.nextSteps?.[0]?.args as unknown as AddInput));

		// THEN the user could see the whole world first, and it's saved
		expect(second.world).toMatchObject({ style: "pastel", avoid: ["text"] });
		expect(second.nextSteps?.[0]?.note).toContain("show it again with that field first");
		expect(savedWorld(ctx, "dream")).toEqual({ style: "pastel", avoid: ["text"] });
	});

	it("should ask for a style when that's all the file lacks", async () => {
		// GIVEN a world whose file has only an avoid list
		const ctx = testContext();
		brokenDream(ctx, '{"avoid": ["text"]}');

		// WHEN its repair is shown
		const result = await run(add(ctx, { name: "dream", repair: "show" }));

		// THEN it's not called fine, and the next call needs a style
		expect(worldAdd.render?.(result)).toContain("a world needs one");
		expect(result.nextSteps?.[0]?.args).toEqual({
			name: "dream",
			style: "<style>",
			repair: "show",
		});
	});

	it("should ask for another model before the user's yes, when it isn't on offer", async () => {
		// GIVEN a broken world that also names such a model
		const ctx = testContext();
		brokenDream(ctx, '{"stile": "pastel haze", "model": "nope"}');

		// WHEN its repair is shown
		const shown = await run(add(ctx, { name: "dream", repair: "show" }));

		// THEN the steps list the models, then show it again with one: no save yet
		expect(shown.world.problem).toContain("nope");
		expect(shown.repair).not.toHaveProperty("repairHash");
		expect(shown.nextSteps).toEqual([
			expect.objectContaining({ tool: "models_list" }),
			expect.objectContaining({
				tool: "world_add",
				args: { name: "dream", model: "<model>", repair: "show" },
				note: expect.stringContaining("nope"),
			}),
		]);

		// WHEN the model is left out
		await repaired(ctx, { model: "" });

		// THEN it's saved without one
		expect(savedWorld(ctx, "dream")).toEqual({ style: "pastel haze" });
	});

	it("should give the steps to another model when a world is refused for it", async () => {
		// GIVEN no worlds
		// WHEN one is added with a model that isn't on offer
		const flags = { name: "dusk", style: "dusk", model: "nope" };
		const error = await runFailure(add(testContext(), flags));

		// THEN the steps list the models, then add it with one
		expect(error.nextSteps?.map(({ tool }) => tool)).toEqual(["models_list", "world_add"]);
		expect(error.nextSteps?.[1]?.args).toEqual({ ...flags, model: "<model>" });
	});

	it("should name the encoding when a file isn't UTF-8, everywhere it's read", async () => {
		// GIVEN a world saved as Latin-1
		const ctx = testContext();
		brokenDream(ctx);
		const latin1 = Buffer.from('{"stile": "café light"}', "latin1");
		writeFileSync(worldFile(ctx, "dream"), latin1);

		// WHEN its repair is shown
		const result = await run(add(ctx, { name: "dream", repair: "show" }));

		// THEN the broken word isn't in the world, and the user is asked for it
		expect(result.repair?.changes[0]).toContain("isn't saved as UTF-8");
		expect(result.world.style).toBeUndefined();
		expect(result.nextSteps?.[0]?.note).toContain("ask the user for each word with a \uFFFD");
		const listed = await run(worldList.run({}, ctx, MODE));
		expect(listed.worlds[0]?.problem).toContain("isn't saved as UTF-8");
	});

	it("should read a world whose file starts with a byte order mark", async () => {
		// GIVEN a good one, as some Windows editors write it
		const ctx = testContext();
		brokenDream(ctx, '\uFEFF{"style": "pastel haze"}');

		// WHEN it's listed, and its repair shown
		const listed = await run(worldList.run({}, ctx, MODE));
		const result = await run(add(ctx, { name: "dream", repair: "show" }));

		// THEN nothing is wrong with it
		expect(listed.worlds[0]).toMatchObject({ style: "pastel haze" });
		expect(listed.worlds[0]).not.toHaveProperty("problem");
		expect(result.repair).toEqual({ saved: false, changes: [] });
	});

	it("should show the world as saved, not the flags, when there's nothing to repair", async () => {
		// GIVEN a world that can be used
		const ctx = testContext();
		seedWorld(ctx, "dream", { style: "pastel haze" });

		// WHEN a repair with another style is sent
		const result = await run(add(ctx, { name: "dream", style: "neon", repair: "save" }));

		// THEN the saved style is shown, and it says the flags weren't applied
		expect(result.world.style).toBe("pastel haze");
		expect(result.warnings).toEqual([expect.stringContaining("applied no flags")]);
		expect(savedWorld(ctx, "dream")).toEqual({ style: "pastel haze" });
	});

	it("should say there's nothing to repair in a world that can be used", async () => {
		// GIVEN one
		const ctx = testContext();
		seedWorld(ctx, "dream", { style: "pastel haze" });

		// WHEN its repair is shown
		const result = await run(add(ctx, { name: "dream", repair: "show" }));

		// THEN nothing changes and no step follows
		expect(result.repair).toEqual({ saved: false, changes: [] });
		expect(result.nextSteps).toBeUndefined();
		expect(worldAdd.render?.(result)).toContain("nothing to repair");
	});

	it("should send a world with no file to be made again", async () => {
		// GIVEN no worlds
		// WHEN one is repaired
		const error = await runFailure(add(testContext(), { name: "dream", repair: "show" }));

		// THEN the step makes it, with a style to fill in
		expect(error.code).toBe("usage");
		expect(error.nextSteps).toEqual([
			expect.objectContaining({ tool: "world_add", fill: ["style"] }),
		]);
		expect(error.nextSteps?.[0]).not.toHaveProperty("or");
	});

	it("should refuse a broken file without repair, naming the repair", async () => {
		// GIVEN a broken world
		const ctx = testContext();
		brokenDream(ctx);

		// WHEN one field is changed
		const error = await runFailure(add(ctx, { name: "dream", style: "neon" }));

		// THEN nothing changes, and the step shows the repair
		expect(dreamText(ctx)).toBe(BROKEN);
		expect(error.nextSteps).toEqual([
			expect.objectContaining({ tool: "world_add", args: { name: "dream", repair: "show" } }),
		]);
	});

	it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
		"should leave a file it can't open to the user",
		async () => {
			// GIVEN a world's file with no permission to read it
			const ctx = testContext();
			brokenDream(ctx);
			chmodSync(worldFile(ctx, "dream"), 0o000);

			// WHEN its repair is saved
			const error = await runFailure(add(ctx, { name: "dream", style: "x", repair: "save" }));
			chmodSync(worldFile(ctx, "dream"), 0o644);

			// THEN the user makes it readable, and it's as it was
			expect(error.nextSteps?.[0]).toMatchObject({
				by: "user",
				note: expect.stringContaining("readable"),
			});
			expect(dreamText(ctx)).toBe(BROKEN);
		},
	);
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
