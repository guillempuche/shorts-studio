import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { characterFolder } from "../characters.ts";
import type { Context } from "../context.ts";
import { fakeJpeg, seedCharacter } from "../test/characters.ts";
import { testContext } from "../test/context.ts";
import { run, runFailure } from "../test/fakes.ts";
import { characterAdd, characterList } from "./character.ts";

const MODE = { dryRun: false, confirmed: true } as const;

/** Pictures the user has elsewhere on disk, by file name; their paths, comma-separated. */
const ownPictures = (
	ctx: Context,
	files: Readonly<Record<string, Uint8Array | string>>,
): string => {
	const dir = join(ctx.paths.data, "..", "camera");
	mkdirSync(dir, { recursive: true });
	return Object.entries(files)
		.map(([name, bytes]) => {
			writeFileSync(join(dir, name), bytes);
			return join(dir, name);
		})
		.join(",");
};

/** The files in a character's folder, temporary ones included. */
const filesOf = (ctx: Context, name: string) => readdirSync(characterFolder(ctx, name)).sort();

const add = (ctx: Context, name: string, file: string) =>
	characterAdd.run({ name, file }, ctx, MODE);

describe("character add", () => {
	it("should keep each picture in the character's folder, named by its hash", async () => {
		// GIVEN two photos of Maria
		const ctx = testContext();
		const files = ownPictures(ctx, {
			"front.jpg": fakeJpeg("front"),
			"side.jpg": fakeJpeg("side"),
		});

		// WHEN they're added as the character maria
		const result = await run(add(ctx, "maria", files));

		// THEN maria has two pictures, each in her folder under its hash, and nothing temporary
		expect(result.total).toBe(2);
		expect(result.pictures.map((p) => p.alreadyThere)).toEqual([false, false]);
		expect(filesOf(ctx, "maria")).toEqual(
			result.pictures.map((p) => `${p.hash.slice(0, 16)}.jpg`).sort(),
		);
	});

	it("should keep a picture added twice once", async () => {
		// GIVEN maria with her front view
		const ctx = testContext();
		const front = ownPictures(ctx, { "front.jpg": fakeJpeg("front") });
		await run(add(ctx, "maria", front));

		// WHEN the same picture is added again
		const result = await run(add(ctx, "maria", front));

		// THEN it says she has it already, and she still has one picture
		expect(result.pictures[0]?.alreadyThere).toBe(true);
		expect(result.total).toBe(1);
		expect(filesOf(ctx, "maria")).toHaveLength(1);
	});

	it("should add, and report, a picture passed twice in one call once", async () => {
		// GIVEN the same photo named twice
		const ctx = testContext();
		const front = ownPictures(ctx, { "front.jpg": fakeJpeg("front") });

		// WHEN it's added as maria with both
		const result = await run(add(ctx, "maria", `${front},${front}`));

		// THEN it's one new picture, reported once
		expect(result.pictures).toHaveLength(1);
		expect(result.pictures[0]?.alreadyThere).toBe(false);
		expect(result.total).toBe(1);
	});

	it("should refuse a file that isn't a picture, adding nothing", async () => {
		// GIVEN a photo and a text file named like a photo
		const ctx = testContext();
		const files = ownPictures(ctx, {
			"front.jpg": fakeJpeg("front"),
			"notes.jpg": "not a picture",
		});

		// WHEN both are added
		const error = await runFailure(add(ctx, "maria", files));

		// THEN it fails with usage, naming the file, and maria has no pictures
		expect(error.code).toBe("usage");
		expect(error.message).toContain("notes.jpg");
		const listed = await run(characterList.run({}, ctx, MODE));
		expect(listed.characters).toEqual([]);
	});

	it("should refuse a fifth picture, adding none of the new ones", async () => {
		// GIVEN maria with four pictures already
		const ctx = testContext();
		seedCharacter(ctx, "maria", "a", "b", "c", "d");

		// WHEN a fifth is added
		const error = await runFailure(add(ctx, "maria", ownPictures(ctx, { "e.jpg": fakeJpeg("e") })));

		// THEN it fails with usage, and her folder holds the same four, with nothing temporary left
		expect(error.code).toBe("usage");
		expect(error.message).toContain("at most 4");
		expect(filesOf(ctx, "maria")).toHaveLength(4);
	});

	it("should refuse a name that can't be a folder's, suggesting the one it meant", async () => {
		// GIVEN a photo
		const ctx = testContext();
		const front = ownPictures(ctx, { "front.jpg": fakeJpeg("front") });

		// WHEN it's added as "María José"
		const error = await runFailure(add(ctx, "María José", front));

		// THEN it fails with usage, suggesting maria-jose
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--name maria-jose");
	});
});

describe("character list", () => {
	it("should leave out a file not named by its own hash, which a run could never find", async () => {
		// GIVEN maria with one kept picture, a photo dropped in by hand, a kept one edited by hand, and a
		// temporary file left by a cut-off add
		const ctx = testContext();
		const [kept, edited] = seedCharacter(ctx, "maria", "front", "side");
		const folder = characterFolder(ctx, "maria");
		writeFileSync(join(folder, "IMG_1.jpg"), fakeJpeg("by hand"));
		writeFileSync(join(folder, `${(edited as string).slice(0, 16)}.jpg`), fakeJpeg("changed"));
		writeFileSync(join(folder, ".adding-1.jpg"), fakeJpeg("half"));

		// WHEN the characters are listed
		const result = await run(characterList.run({}, ctx, MODE));

		// THEN only the picture still named by its hash counts
		expect(result.characters[0]?.pictures.map((p) => p.hash)).toEqual([kept]);
	});

	it("should list each character with pictures, and leave out empty folders", async () => {
		// GIVEN maria with two pictures, leo with one, and an empty folder
		const ctx = testContext();
		seedCharacter(ctx, "maria", "front", "side");
		seedCharacter(ctx, "leo", "front");
		mkdirSync(characterFolder(ctx, "nobody"), { recursive: true });

		// WHEN the characters are listed
		const result = await run(characterList.run({}, ctx, MODE));

		// THEN leo and maria come with their pictures, by name
		expect(result.characters.map((c) => [c.name, c.pictures.length])).toEqual([
			["leo", 1],
			["maria", 2],
		]);
	});
});
