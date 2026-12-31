import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context, Post } from "@shorts-studio/manifest";
import { postDir } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { seedCharacter } from "../test/characters.ts";
import { run, runFailure } from "../test/fakes.ts";
import { approveAsIs, approvedAsIs, handEdit, seedPost } from "../test/posts.ts";
import { macThatSays } from "../test/signed.ts";
import { pageThenTerminal } from "../test/steps.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { imageExport } from "./image-export.ts";

const SLUG = "2026-12-14-lighthouse";
const MODE = { dryRun: false, confirmed: true } as const;

type Fields = Omit<Post, "manifestVersion" | "slug" | "createdAt" | "revision">;
type Beats = NonNullable<Fields["beats"]>["items"];

const beat = (
	index: number,
	prompt: string,
	fields: Partial<Beats[number]> = {},
): Beats[number] => ({
	index,
	start: index * 2,
	end: index * 2 + 2,
	text: `words of beat ${index}`,
	prompt,
	...fields,
});

/** A post in world `film`, its script approved with `items` as they are. */
const approvedPost = (items: Beats, fields: Fields = {}): Fields =>
	approvedAsIs({
		script: { file: "script.md", hash: "s" },
		world: "film",
		beats: { inputHash: "b", items },
		...fields,
	});

const filmWorld = (ctx: Context) =>
	seedWorld(ctx, "film", { style: "soft film grain", avoid: ["text", "logos"] });

const exportOf = (ctx: Context, fields: Partial<{ beat: string; missing: boolean }> = {}) =>
	imageExport.run(
		{ post: SLUG, for: undefined, beat: fields.beat, missing: fields.missing ?? false },
		ctx,
		MODE,
	);

const folderOf = (ctx: Context) => join(postDir(ctx, SLUG), "midjourney");

describe("image export", () => {
	it("should give one line per beat with the world's style, its avoid list and the pinned parameters", async () => {
		// GIVEN an approved post in a world with a style and an avoid list
		const ctx = testContext();
		filmWorld(ctx);
		await seedPost(
			ctx,
			SLUG,
			approvedPost([beat(0, "a lighthouse at dusk,"), beat(1, "a quiet harbour at night")]),
		);

		// WHEN it is exported for Midjourney
		const result = await run(exportOf(ctx));

		// THEN each beat's line is its prompt as a sentence, the style, then --no and the parameters
		expect(result.lines.map((line) => line.line)).toEqual([
			"a lighthouse at dusk. Style: soft film grain. --no text, logos --ar 9:16 --v 9",
			"a quiet harbour at night. Style: soft film grain. --no text, logos --ar 9:16 --v 9",
		]);
		// AND it says who bills it, and that it is public without Stealth mode
		expect(result.notes[0]).toContain("bills your own plan");
		expect(result.notes.some((note) => note.includes("public"))).toBe(true);
		// AND the lines are saved to paste, with a record of what was exported
		expect(readFileSync(join(folderOf(ctx), "prompts.txt"), "utf8")).toContain(
			result.lines[0]?.line,
		);
		const record = JSON.parse(readFileSync(join(folderOf(ctx), "export.json"), "utf8"));
		const look = { world: "film", style: "soft film grain", avoid: ["text", "logos"] };
		expect(record.beats).toEqual([
			{
				beat: 0,
				prompt: "a lighthouse at dusk,",
				text: "a lighthouse at dusk. Style: soft film grain.",
				look,
				pictures: [],
			},
			{
				beat: 1,
				prompt: "a quiet harbour at night",
				text: "a quiet harbour at night. Style: soft film grain.",
				look,
				pictures: [],
			},
		]);
		// AND the next step is the user's, in Midjourney, then the import
		expect(result.nextSteps.map((step) => step.by)).toEqual(["user", "agent"]);
		expect(result.next).toContain(`image import --post ${SLUG}`);
	});

	it("should refuse a script that isn't approved, writing nothing", async () => {
		// GIVEN a post whose prompt changed after the user approved it
		const ctx = testContext();
		filmWorld(ctx);
		const approved = approvedPost([beat(0, "a lighthouse at dusk")]);
		await seedPost(ctx, SLUG, {
			...approved,
			beats: { inputHash: "b", items: [beat(0, "a lighthouse at noon")] },
		});

		// WHEN it is exported
		const error = await runFailure(exportOf(ctx));

		// THEN it needs the user's approval, names the change, and writes nothing
		expect(error.code).toBe("needs-approval");
		expect(error.message).toContain("the prompt of beat 0");
		expect(error.fix).toContain(`script approve --post ${SLUG}`);
		expect(existsSync(folderOf(ctx))).toBe(false);
	});

	it("should copy a beat's character and world pictures under short names, and say they'll be public", async () => {
		// GIVEN beat 0 shows maria, with two approved pictures, in a world with one picture
		const ctx = testContext();
		filmWorld(ctx);
		const maria = seedCharacter(ctx, "maria", "front", "side");
		const world = seedWorldPictures(ctx, "film", "harbour");
		await seedPost(
			ctx,
			SLUG,
			approvedPost([beat(0, "maria waves from the pier", { characters: ["maria"] })], {
				script: {
					file: "script.md",
					hash: "s",
					approvedPictures: { maria: [...maria].sort() },
					approvedWorldPictures: { film: [...world] },
				},
			}),
		);

		// WHEN it is exported
		const result = await run(exportOf(ctx));

		// AND exporting again keeps a picture the user added to beat-00 themselves
		writeFileSync(join(folderOf(ctx), "beat-00", "my-own.png"), "mine");
		await run(exportOf(ctx));
		expect(readFileSync(join(folderOf(ctx), "beat-00", "my-own.png"), "utf8")).toBe("mine");
		// THEN the pictures are in beat-00, named by whose they are
		const attach = result.lines[0]?.attach;
		expect(attach?.characters).toEqual(["maria-1.jpg", "maria-2.jpg"]);
		expect(attach?.styles).toEqual(["style-1.jpg"]);
		expect(existsSync(join(folderOf(ctx), "beat-00", "maria-2.jpg"))).toBe(true);
		// AND maria's photos are said to be public on Midjourney
		expect(attach?.publicPeople).toEqual(["maria"]);
	});

	/** Approves beat 0 showing maria, with the pictures given, and exports it. */
	const exportMaria = async (ctx: Context, pictures: ReadonlyArray<string>) => {
		handEdit(ctx, SLUG, (post) => ({
			...post,
			script: {
				file: "script.md",
				hash: "s",
				...(post["script"] as object),
				approvedPictures: { maria: [...pictures].sort() },
			},
		}));
		return run(exportOf(ctx));
	};

	it("should delete only the pictures it copied, and never write over the user's", async () => {
		// GIVEN beat 0 exported with maria's two pictures
		const ctx = testContext();
		filmWorld(ctx);
		const maria = seedCharacter(ctx, "maria", "front", "side");
		await seedPost(
			ctx,
			SLUG,
			approvedPost([beat(0, "maria waves from the pier", { characters: ["maria"] })]),
		);
		await exportMaria(ctx, maria);
		const inBeat = (name: string) => join(folderOf(ctx), "beat-00", name);
		const namedBefore = new Map(
			["maria-1.jpg", "maria-2.jpg"].map((name) => [name, readFileSync(inBeat(name))]),
		);
		// AND the user's own files beside them, named as an export names pictures
		writeFileSync(inBeat("photo-1.jpg"), "mine");
		writeFileSync(inBeat("style-1.jpg"), "mine too");

		// WHEN maria has one picture and the world gains its first, and it is exported again
		const world = seedWorldPictures(ctx, "film", "harbour");
		handEdit(ctx, SLUG, (post) => ({
			...post,
			script: {
				file: "script.md",
				hash: "s",
				...(post["script"] as object),
				approvedWorldPictures: { film: [...world] },
			},
		}));
		const result = await exportMaria(ctx, maria.slice(0, 1));

		// THEN the picture still in use keeps the name it had, and the other is gone
		const [kept = ""] = result.lines[0]?.attach.characters ?? [];
		expect(readFileSync(inBeat(kept))).toEqual(namedBefore.get(kept));
		expect(
			readdirSync(join(folderOf(ctx), "beat-00")).filter((f) => f.startsWith("maria")),
		).toEqual([kept]);
		// AND the user's files are as they were, and the world's picture has the next free name
		expect(readFileSync(inBeat("photo-1.jpg"), "utf8")).toBe("mine");
		expect(readFileSync(inBeat("style-1.jpg"), "utf8")).toBe("mine too");
		expect(result.lines[0]?.attach.styles).toEqual(["style-2.jpg"]);
		expect(existsSync(inBeat("style-2.jpg"))).toBe(true);
	});

	it("should copy nothing when a picture is missing, and send the user to the review page", async () => {
		// GIVEN beats 0 and 1 show maria and pedro, and pedro's approved picture is gone, on a Mac
		const ctx = testContext({ ownerPrompt: macThatSays({ answer: "yes" }).ownerPrompt });
		filmWorld(ctx);
		const maria = seedCharacter(ctx, "maria", "front");
		await seedPost(
			ctx,
			SLUG,
			approvedPost(
				[
					beat(0, "maria waves", { characters: ["maria"] }),
					beat(1, "pedro waves back", { characters: ["pedro"] }),
				],
				{
					script: {
						file: "script.md",
						hash: "s",
						approvedPictures: { maria: [...maria], pedro: ["0".repeat(64)] },
					},
				},
			),
		);
		seedCharacter(ctx, "pedro", "front");

		// WHEN it is exported
		const error = await runFailure(exportOf(ctx));

		// THEN it fails before copying maria's, which no record would name
		expect(error.code).toBe("not-found");
		expect(existsSync(folderOf(ctx))).toBe(false);
		// AND it gives both ways to approve again: someone who only chats has no terminal
		expect(error.fix).toContain("Restore it");
		expect(error.nextSteps).toEqual(pageThenTerminal(SLUG));
	});

	it("should keep a file the user saved under a copied picture's name", async () => {
		// GIVEN maria's picture copied, then replaced by the user with their own
		const ctx = testContext();
		filmWorld(ctx);
		const maria = seedCharacter(ctx, "maria", "front");
		await seedPost(
			ctx,
			SLUG,
			approvedPost([beat(0, "maria waves from the pier", { characters: ["maria"] })]),
		);
		await exportMaria(ctx, maria);
		const inBeat = (name: string) => join(folderOf(ctx), "beat-00", name);
		writeFileSync(inBeat("maria-1.jpg"), "mine");

		// WHEN it is exported twice more
		const second = await exportMaria(ctx, maria);
		const third = await exportMaria(ctx, maria);

		// THEN the user's file stays, and the copy has the next name, the same both times
		expect(readFileSync(inBeat("maria-1.jpg"), "utf8")).toBe("mine");
		expect(second.lines[0]?.attach.characters).toEqual(["maria-2.jpg"]);
		expect(third.lines[0]?.attach.characters).toEqual(["maria-2.jpg"]);
		expect(readdirSync(join(folderOf(ctx), "beat-00")).sort()).toEqual([
			"maria-1.jpg",
			"maria-2.jpg",
		]);
	});

	it("should keep a copy per name when a character's picture is also the world's", async () => {
		// GIVEN one image kept as maria's picture and as the world's
		const ctx = testContext();
		filmWorld(ctx);
		const maria = seedCharacter(ctx, "maria", "harbour");
		const world = seedWorldPictures(ctx, "film", "harbour");
		await seedPost(
			ctx,
			SLUG,
			approvedPost([beat(0, "maria waves from the pier", { characters: ["maria"] })], {
				script: {
					file: "script.md",
					hash: "s",
					approvedPictures: { maria: [...maria] },
					approvedWorldPictures: { film: [...world] },
				},
			}),
		);
		await run(exportOf(ctx));

		// WHEN it is exported again
		const result = await run(exportOf(ctx));

		// THEN each has its own copy, named by whose it is
		expect(result.lines[0]?.attach).toMatchObject({
			characters: ["maria-1.jpg"],
			styles: ["style-1.jpg"],
		});
		expect(readdirSync(join(folderOf(ctx), "beat-00")).sort()).toEqual([
			"maria-1.jpg",
			"style-1.jpg",
		]);
	});

	it.each(["prompts.txt", "export.json"])(
		"should leave the last export whole when %s can't be written",
		async (blocked) => {
			// GIVEN an export with maria's front picture
			const ctx = testContext();
			filmWorld(ctx);
			const [front = "", side = ""] = seedCharacter(ctx, "maria", "front", "side");
			await seedPost(
				ctx,
				SLUG,
				approvedPost([beat(0, "maria waves from the pier", { characters: ["maria"] })]),
			);
			await exportMaria(ctx, [front]);
			const whole = () => ({
				prompts: readFileSync(join(folderOf(ctx), "prompts.txt"), "utf8"),
				pictures: readdirSync(join(folderOf(ctx), "beat-00")),
			});
			const before = whole();

			// WHEN another picture is approved, and the next export can't write one of its files
			const file = join(folderOf(ctx), blocked);
			const held = readFileSync(file);
			const failing = { ...ctx, now: () => new Date(Number.NaN) };
			if (blocked === "prompts.txt") {
				rmSync(file);
				mkdirSync(file);
			}
			await expect(
				exportMaria(blocked === "prompts.txt" ? ctx : failing, [side]),
			).rejects.toThrow();
			if (blocked === "prompts.txt") rmSync(file, { recursive: true });
			writeFileSync(file, held);

			// THEN the pictures and the lines are the last export's
			expect(whole()).toEqual(before);
		},
	);

	it("should leave no copies behind when the export fails after making them", async () => {
		// GIVEN beat 0 shows maria, and prompts.txt can't be written
		const ctx = testContext();
		filmWorld(ctx);
		const maria = seedCharacter(ctx, "maria", "front", "side");
		await seedPost(
			ctx,
			SLUG,
			approvedPost([beat(0, "maria waves from the pier", { characters: ["maria"] })]),
		);
		const blocked = join(folderOf(ctx), "prompts.txt");
		mkdirSync(blocked, { recursive: true });
		await expect(exportMaria(ctx, maria)).rejects.toThrow();

		// WHEN it can be, maria has one picture, and it is exported again
		rmSync(blocked, { recursive: true });
		const result = await exportMaria(ctx, maria.slice(0, 1));

		// THEN the folder holds that picture alone
		expect(result.lines[0]?.attach.characters).toEqual(["maria-1.jpg"]);
		expect(readdirSync(join(folderOf(ctx), "beat-00"))).toEqual(["maria-1.jpg"]);
	});

	it("should leave the public lines out for a user with Stealth mode", async () => {
		// GIVEN a user who set midjourney.stealth
		const ctx = testContext({ config: { midjourney: { stealth: true } } });
		filmWorld(ctx);
		const maria = seedCharacter(ctx, "maria", "front");
		await seedPost(
			ctx,
			SLUG,
			approvedPost([beat(0, "maria waves from the pier", { characters: ["maria"] })], {
				script: { file: "script.md", hash: "s", approvedPictures: { maria: [...maria] } },
			}),
		);

		// WHEN it is exported
		const result = await run(exportOf(ctx));

		// THEN only the billing line is said, and no photo is called public
		expect(result.notes.some((note) => note.includes("public"))).toBe(false);
		expect(result.lines[0]?.attach.publicPeople).toBeUndefined();
	});

	it("should skip clips and paid requests, and with --missing beats that have an image", async () => {
		// GIVEN beats with an image, a clip, a saved request, and nothing yet
		const ctx = testContext();
		filmWorld(ctx);
		const image = {
			file: "images/beat-00.jpg",
			hash: "i",
			inputHash: "h",
			provider: "fake-images",
			model: "fake-fast",
			seed: 1,
			source: "generated" as const,
		};
		const clip = {
			file: "clips/a.mp4",
			hash: "c",
			sourceHash: "s",
			source: "walk.mov",
			from: 0,
			frames: 60,
			hasSound: false,
			focus: { x: 0.5, y: 0.5 },
			sound: "mute" as const,
			origin: "mine" as const,
		};
		const pending = {
			provider: "fake-images",
			model: "fake-fast",
			requestId: "r",
			statusUrl: "memory://r/status",
			responseUrl: "memory://r",
			inputHash: "h",
			seed: 1,
			ledgerId: "l",
		};
		await seedPost(
			ctx,
			SLUG,
			approvedPost([
				beat(0, "a lighthouse", { image }),
				beat(1, "a pier", { clip }),
				beat(2, "a boat", { pending }),
				beat(3, "a gull over the water"),
			]),
		);

		// WHEN the beats still missing a picture are exported
		const result = await run(exportOf(ctx, { missing: true }));

		// THEN only beat 3 has a line, and the others say why not
		expect(result.lines.map((line) => line.beat)).toEqual([3]);
		expect(result.skipped.map(({ beat, reason }) => [beat, reason.split(":")[0]])).toEqual([
			[0, "it has an image already"],
			[1, "it shows a clip"],
			[2, "its image is paid for and not fetched yet"],
		]);
	});

	it("should skip a line too long for Midjourney, and export the others", async () => {
		// GIVEN beat 1's prompt runs past 4,096 characters
		const ctx = testContext();
		filmWorld(ctx);
		await seedPost(
			ctx,
			SLUG,
			approvedPost([beat(0, "a lighthouse"), beat(1, "waves ".repeat(800))]),
		);

		// WHEN it is exported
		const result = await run(exportOf(ctx));

		// THEN beat 1 is skipped with the fix to shorten it, and beat 0 is exported
		expect(result.lines.map((line) => line.beat)).toEqual([0]);
		expect(result.skipped[0]?.reason).toContain("shorten the prompt");
	});

	it("should keep the user's own files and remember the line a beat had before", async () => {
		// GIVEN an export, a note the user left in its folder, and beat 0's prompt changed and approved
		const ctx = testContext();
		filmWorld(ctx);
		await seedPost(ctx, SLUG, approvedPost([beat(0, "a lighthouse at dusk")]));
		await run(exportOf(ctx));
		writeFileSync(join(folderOf(ctx), "my-notes.txt"), "try a warmer light");
		handEdit(ctx, SLUG, (post) => ({
			...post,
			beats: { inputHash: "b", items: [beat(0, "a lighthouse at dawn")] },
		}));
		await approveAsIs(ctx, SLUG);

		// WHEN it is exported again
		await run(exportOf(ctx));

		// THEN the note is still there, and the old line is kept as an earlier one
		expect(readFileSync(join(folderOf(ctx), "my-notes.txt"), "utf8")).toBe("try a warmer light");
		const record = JSON.parse(readFileSync(join(folderOf(ctx), "export.json"), "utf8"));
		expect(record.beats[0].text).toBe("a lighthouse at dawn. Style: soft film grain.");
		expect(record.earlier[0].text).toBe("a lighthouse at dusk. Style: soft film grain.");
	});

	it("should say how to carry on from the beat before", async () => {
		// GIVEN beat 1 continues from beat 0
		const ctx = testContext();
		filmWorld(ctx);
		await seedPost(
			ctx,
			SLUG,
			approvedPost([
				beat(0, "a lighthouse"),
				beat(1, "the same lighthouse, closer", { continues: true }),
			]),
		);

		// WHEN it is exported
		const result = await run(exportOf(ctx));

		// THEN beat 1 says to carry on from beat 0's picture
		expect(result.lines[1]?.attach.continueFrom).toBe(0);
		expect(readFileSync(join(folderOf(ctx), "prompts.txt"), "utf8")).toContain(
			"Carries on from beat 0: drag the picture you chose for it",
		);
	});

	it("should warn when beats start alike", async () => {
		// GIVEN two beats whose lines start the same for well over 40 letters
		const ctx = testContext();
		filmWorld(ctx);
		const start = "Maria, an old woman with grey hair and round glasses,";
		await seedPost(
			ctx,
			SLUG,
			approvedPost([beat(0, `${start} at the market`), beat(1, `${start} by the sea`)]),
		);

		// WHEN it is exported
		const result = await run(exportOf(ctx));

		// THEN it says to save their downloads with the download button
		expect(result.warnings.some((warning) => warning.startsWith("Beats 0, 1 start alike"))).toBe(
			true,
		);
	});
});
