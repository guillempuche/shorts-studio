import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	type Context,
	characterFolder,
	pictureFileName,
	postDir,
	updatePost,
} from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect, Fiber, Stream } from "effect";
import { describe, expect, it } from "vitest";
import { brandFile } from "../brand-files.ts";
import { fakeJpeg, seedCharacter } from "../test/characters.ts";
import { run } from "../test/fakes.ts";
import { seedPost, withDraft } from "../test/posts.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { changesBetween, type PostSnapshot, snapshotOf, watchChanges } from "./changes.ts";

const SLUG = "2026-12-06-watch";

const snapshot = (fields: Partial<PostSnapshot> = {}): PostSnapshot => ({
	revision: 1,
	draft: "d1",
	slides: ",",
	covers: ",,",
	sheets: "none",
	exported: "none",
	approvedWith: "none",
	unreadable: undefined,
	...fields,
});

describe("changesBetween", () => {
	it("should name the draft only when its hash moved", () => {
		// GIVEN a post looked at twice
		const before = new Map([[SLUG, snapshot()]]);
		// WHEN the agent rendered a new draft (a new revision and a new hash)
		const rendered = new Map([[SLUG, snapshot({ revision: 2, draft: "d2" })]]);
		// THEN the change names the post and its draft
		expect(changesBetween(before, rendered)).toEqual([{ slug: SLUG, parts: ["post", "draft"] }]);
	});

	it("should not name the draft when only a note or the slides changed", () => {
		// GIVEN a post looked at twice
		const before = new Map([[SLUG, snapshot()]]);
		// WHEN a note bumped the revision, then new slides were rendered
		const noted = new Map([[SLUG, snapshot({ revision: 2 })]]);
		const slides = new Map([[SLUG, snapshot({ revision: 3, slides: "r2," })]]);
		// THEN the draft isn't named in either
		expect(changesBetween(before, noted)).toEqual([{ slug: SLUG, parts: ["post"] }]);
		expect(changesBetween(noted, slides)).toEqual([{ slug: SLUG, parts: ["post", "slides"] }]);
	});

	it("should name a post that came into the selection whole, and one that left it as gone", () => {
		// GIVEN one post watched
		const before = new Map([["a", snapshot()]]);
		// WHEN the selection now holds another instead
		const after = new Map([["b", snapshot()]]);
		// THEN the new one is named in every part, and the old one as gone
		expect(changesBetween(before, after)).toEqual([
			{ slug: "b", parts: ["post", "draft", "slides", "covers", "sheets"] },
			{ slug: "a", parts: ["gone"] },
		]);
	});

	it("should report nothing when nothing changed", () => {
		// GIVEN the same look twice
		// WHEN compared
		// THEN nothing changed
		expect(changesBetween(new Map([[SLUG, snapshot()]]), new Map([[SLUG, snapshot()]]))).toEqual(
			[],
		);
	});
});

describe("snapshotOf", () => {
	it("should tell a post exported for Midjourney, which changes nothing in post.json", async () => {
		// GIVEN a look at a post
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		const look = async () => new Map([[SLUG, await run(snapshotOf(ctx, SLUG))]]);
		const before = await look();

		// WHEN image export writes its record
		const folder = join(postDir(ctx, SLUG), "midjourney");
		mkdirSync(folder);
		writeFileSync(join(folder, "export.json"), "{}");

		// THEN the page reloads the post's details, where its copy buttons are
		expect(changesBetween(before, await look())).toEqual([{ slug: SLUG, parts: ["post"] }]);
	});
});

describe("what a script was approved with", () => {
	/** A post in daylight whose beat 0 shows maria, made for north. */
	const seeded = async () => {
		const ctx = testContext();
		seedWorld(ctx, "daylight", { style: "soft daylight" });
		const [front] = seedCharacter(ctx, "maria", "front");
		const { beats, ...fields } = withDraft();
		await seedPost(ctx, SLUG, {
			...fields,
			world: "daylight",
			brand: "north",
			...(beats === undefined
				? {}
				: {
						beats: { ...beats, items: beats.items.map((b) => ({ ...b, characters: ["maria"] })) },
					}),
		});
		return { ctx, front: join(characterFolder(ctx, "maria"), pictureFileName(front as string)) };
	};

	it.each<readonly [string, (ctx: Context, front: string) => void]>([
		["a picture is added to its world", (ctx) => void seedWorldPictures(ctx, "daylight", "window")],
		["its world is edited", (ctx) => seedWorld(ctx, "daylight", { style: "harsh noon light" })],
		["a character's picture is removed", (_, front) => rmSync(front)],
		[
			"a character's picture is edited in place",
			(_, front) => writeFileSync(front, fakeJpeg("me")),
		],
		[
			"its brand file is written",
			(ctx) => {
				mkdirSync(join(ctx.paths.data, "brands", "north"), { recursive: true });
				writeFileSync(brandFile(ctx.paths.data, "north"), "{}");
			},
		],
	])("should have the page read the post again when %s", async (_, change) => {
		// GIVEN a look at the post
		const { ctx, front } = await seeded();
		const look = async () => new Map([[SLUG, await run(snapshotOf(ctx, SLUG))]]);
		const before = await look();
		expect(changesBetween(before, await look())).toEqual([]);

		// WHEN that changes, and post.json doesn't
		change(ctx, front);

		// THEN the post is read again
		expect(changesBetween(before, await look())).toEqual([{ slug: SLUG, parts: ["post"] }]);
	});
});

describe("a post with no brand of its own", () => {
	it("should have the page read the post again when brand.json is written", async () => {
		// GIVEN a look at a post that uses brand.json
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		const look = async () => new Map([[SLUG, await run(snapshotOf(ctx, SLUG))]]);
		const before = await look();

		// WHEN brand.json is written
		mkdirSync(ctx.paths.data, { recursive: true });
		writeFileSync(join(ctx.paths.data, "brand.json"), "{}");

		// THEN the post is read again
		expect(changesBetween(before, await look())).toEqual([{ slug: SLUG, parts: ["post"] }]);
	});
});

describe("watchChanges", () => {
	it("should emit a new draft once, and keep going past a post.json that can't be read", async () => {
		// GIVEN a watched post with a draft
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		const fiber = Effect.runFork(
			watchChanges(ctx, Effect.succeed([SLUG]), "10 millis").pipe(
				Stream.take(2),
				Stream.runCollect,
			),
		);
		await new Promise((done) => setTimeout(done, 40));

		// WHEN the draft is rendered again, then post.json is broken by hand
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					draft: { ...(post.draft as NonNullable<typeof post.draft>), hash: "d2" },
				}),
			),
		);
		await new Promise((done) => setTimeout(done, 40));
		writeFileSync(join(postDir(ctx, SLUG), "post.json"), "{ not json");

		// THEN the stream emits the new draft, then the broken post, without failing
		const batches = await Effect.runPromise(Fiber.join(fiber));
		expect(batches).toEqual([
			[{ slug: SLUG, parts: ["post", "draft"] }],
			[{ slug: SLUG, parts: ["post"] }],
		]);
	});
});
