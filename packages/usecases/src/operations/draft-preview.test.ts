import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Beat } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { postDir, updatePost } from "../post-store.ts";
import { beatClip } from "../test/clip-tools.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { fakeLayoutDrawer } from "../test/fonts.ts";
import { withDraft } from "../test/posts.ts";
import { fakeRenderer } from "../test/renderer.ts";
import { seedWithTranscript, steadyWords } from "../test/transcript.ts";
import { seedWorld } from "../test/worlds.ts";
import { draftPreview } from "./draft-preview.ts";

const SLUG = "2026-11-04-preview";
const MODE = { dryRun: false, confirmed: true } as const;

/** Beats of 2 s from 0, each with an image. */
const beats = (count: number): Array<Beat> =>
	Array.from({ length: count }, (_, i) => ({
		index: i,
		start: i * 2,
		end: i * 2 + 2,
		text: `beat ${i}`,
		prompt: `picture ${i}`,
		image: {
			file: `images/beat-${i}.jpg`,
			hash: `i${i}`,
			inputHash: `h${i}`,
			provider: "fake-images",
			model: "fake-fast",
			seed: 1,
			source: "generated" as const,
		},
	}));

/** A post of `count` beats of 2 s, its audio as long, and fakes that record what's drawn. */
const seeded = async (ctx: Context, count = 2) => {
	const base = withDraft();
	await seedWithTranscript(
		ctx,
		SLUG,
		{
			...base,
			audio: { ...(base.audio as NonNullable<typeof base.audio>), durationSec: count * 2 },
			beats: { inputHash: "b", items: beats(count) },
		},
		steadyWords(count * 5),
	);
	const renderer = fakeRenderer();
	const drawer = fakeLayoutDrawer();
	return { renderer, drawer, ports: fakePorts({ renderer, layoutDrawer: drawer }) };
};

/** The post's beats changed as `change` says, after the images were made. */
const changeBeats = (ctx: Context, change: (items: ReadonlyArray<Beat>) => ReadonlyArray<Beat>) =>
	Effect.runPromise(
		updatePost(ctx, SLUG, "test", (post) =>
			Effect.succeed({
				...post,
				beats: { inputHash: "b", ...post.beats, items: change(post.beats?.items ?? []) },
			}),
		),
	);

const preview = (ctx: Context, input: { at?: string; sheet?: boolean; full?: boolean }) =>
	draftPreview.run(
		{ post: SLUG, at: input.at, sheet: input.sheet ?? false, full: input.full ?? false },
		ctx,
		MODE,
	);

describe("draft preview --at", () => {
	it("should draw the frame at that time, 540 px wide, without rendering the draft", async () => {
		// GIVEN a post of two beats
		const ctx = testContext();
		const { renderer, ports } = await seeded(ctx);

		// WHEN the frame at 2.5 s is previewed
		const result = await run(preview(ctx, { at: "2.5" }), ports);

		// THEN beat 1's image is drawn at frame 75, 540 px wide, with the draft's text
		expect(result.at).toEqual({ frame: 75, time: "0:02.5", beat: 1, picture: "image" });
		const [still] = renderer.stills;
		expect(still?.frame).toBe(75);
		expect(still?.width).toBe(540);
		expect(still?.picture).toMatchObject({
			kind: "image",
			file: join(postDir(ctx, SLUG), "images/beat-1.jpg"),
		});
		expect(still?.text?.groups.length).toBeGreaterThan(0);
		// AND it's written as previews/frame.jpg, which MCP sends with the result
		expect(result.files).toEqual([join(postDir(ctx, SLUG), "previews", "frame.jpg")]);
		expect(draftPreview.pictures?.(result)).toEqual(result.files.map((file) => ({ file })));
		// AND no draft was rendered
		expect(renderer.renders).toEqual([]);
	});

	it("should draw full size as a PNG, sent over MCP as its path only", async () => {
		// GIVEN a post of two beats
		const ctx = testContext();
		const { renderer, ports } = await seeded(ctx);

		// WHEN the frame at 1 s is previewed at full size
		const result = await run(preview(ctx, { at: "0:01", full: true }), ports);

		// THEN it's 1080 wide, a PNG, and not attached
		expect(renderer.stills[0]?.width).toBe(1080);
		expect(result.files[0]).toMatch(/previews[\\/]frame\.png$/);
		expect(draftPreview.pictures?.(result)).toEqual([]);
	});

	it("should refuse a time past the end, naming the last moment shown", async () => {
		// GIVEN a 4 s post
		const ctx = testContext();
		const { ports } = await seeded(ctx);

		// WHEN 90 s is asked for
		const error = await runFailure(preview(ctx, { at: "90" }), ports);

		// THEN it's a usage error naming 0 to 3.96 s
		expect(error.code).toBe("usage");
		expect(error.message).toContain("from 0 to 3.96 s");
	});

	it("should show a beat whose image file is gone as nothing, not fail", async () => {
		// GIVEN beat 0's image file deleted
		const ctx = testContext();
		const { renderer, ports } = await seeded(ctx);
		rmSync(join(postDir(ctx, SLUG), "images/beat-0.jpg"));

		// WHEN its frame is previewed
		const result = await run(preview(ctx, { at: "1" }), ports);

		// THEN a grey frame is drawn, and the result says there's no picture
		expect(renderer.stills[0]?.picture).toEqual({ kind: "none" });
		expect(result.at?.picture).toBe("none");
	});

	it("should leave a whole picture when two previews of the post run at once", async () => {
		// GIVEN a post of two beats
		const ctx = testContext();
		const { ports } = await seeded(ctx);

		// WHEN two frames are previewed at once
		await Promise.all([
			run(preview(ctx, { at: "1" }), ports),
			run(preview(ctx, { at: "3" }), ports),
		]);

		// THEN frame.jpg holds one of them whole, and no drawing is left behind
		const dir = join(postDir(ctx, SLUG), "previews");
		expect(JSON.parse(readFileSync(join(dir, "frame.jpg"), "utf8")).frame).toBeOneOf([30, 90]);
		expect(readdirSync(dir).filter((name) => name.startsWith("."))).toEqual([]);
	});

	it("should show a clip's last frame where its beat outgrew it, saying it's too short", async () => {
		// GIVEN beat 1 with a clip of 30 frames, for a beat of 60
		const ctx = testContext();
		const { renderer, ports } = await seeded(ctx);
		const clip = beatClip({ frames: 30 });
		mkdirSync(join(postDir(ctx, SLUG), "clips"), { recursive: true });
		writeFileSync(join(postDir(ctx, SLUG), clip.file), "");
		await changeBeats(ctx, (items) =>
			items.map((beat) => (beat.index === 1 ? { ...beat, clip } : beat)),
		);

		// WHEN a frame 45 frames into the beat is previewed
		const result = await run(preview(ctx, { at: "3.5" }), ports);

		// THEN the clip's last frame is drawn, and the result says the clip is too short
		expect(renderer.stills[0]?.picture).toMatchObject({ kind: "clip", second: 29 / 30 });
		expect(result.stale).toContain("beat 1's clip is shorter than the beat");
	});

	it("should take exactly one of --at and --sheet, and --full only with --at", async () => {
		// GIVEN a post
		const ctx = testContext();
		const { ports } = await seeded(ctx);

		// WHEN asked for neither, both, or a full-size sheet
		const errors = await Promise.all([
			runFailure(preview(ctx, {}), ports),
			runFailure(preview(ctx, { at: "1", sheet: true }), ports),
			runFailure(preview(ctx, { sheet: true, full: true }), ports),
		]);

		// THEN each is a usage error
		expect(errors.map((error) => error.code)).toEqual(["usage", "usage", "usage"]);
	});
});

describe("draft preview --sheet", () => {
	it("should draw every beat's middle frame in labelled sheets of 12", async () => {
		// GIVEN a post of 30 beats
		const ctx = testContext();
		const { renderer, drawer, ports } = await seeded(ctx, 30);

		// WHEN a sheet is asked for
		const result = await run(preview(ctx, { sheet: true }), ports);

		// THEN three sheets hold 12, 12 and 6 cells, each a beat's middle frame
		expect(result.sheets?.map((sheet) => sheet.cells.length)).toEqual([12, 12, 6]);
		expect(result.sheets?.[0]?.cells[1]).toMatchObject({ beat: 1, frame: 89 });
		expect(renderer.stills).toHaveLength(30);
		// AND each cell is labelled with its beat and start
		expect(drawer.sheets[2]?.cells[0]?.label).toBe("beat 24 (0:48.0)");
		// AND the sheets are in previews/sheets, all sent over MCP
		expect(readdirSync(join(postDir(ctx, SLUG), "previews", "sheets")).sort()).toEqual([
			"sheet-1.jpg",
			"sheet-2.jpg",
			"sheet-3.jpg",
		]);
		expect(draftPreview.pictures?.(result)).toHaveLength(3);
	});

	it("should leave no sheet of an earlier run behind, and no drawing folder", async () => {
		// GIVEN sheets drawn for 30 beats
		const ctx = testContext();
		const { ports } = await seeded(ctx, 30);
		await run(preview(ctx, { sheet: true }), ports);

		// WHEN the post is cut to 5 beats and its sheet is drawn again
		await changeBeats(ctx, (items) => items.slice(0, 5));
		await run(preview(ctx, { sheet: true }), ports);

		// THEN only sheet-1 is left, and nothing else in previews/
		expect(readdirSync(join(postDir(ctx, SLUG), "previews", "sheets"))).toEqual(["sheet-1.jpg"]);
		expect(
			readdirSync(join(postDir(ctx, SLUG), "previews")).filter((name) => name.startsWith(".")),
		).toEqual([]);
	});

	it("should label a beat with nothing to show", async () => {
		// GIVEN beat 1 with no image file
		const ctx = testContext();
		const { drawer, ports } = await seeded(ctx, 2);
		rmSync(join(postDir(ctx, SLUG), "images/beat-1.jpg"));

		// WHEN a sheet is drawn
		await run(preview(ctx, { sheet: true }), ports);

		// THEN its cell says so
		expect(drawer.sheets[0]?.cells[1]?.label).toBe("beat 1 (0:02.0) · no image");
	});

	it("should label a clip beat whose file is gone as having no clip file", async () => {
		// GIVEN beat 1 with a clip whose working copy isn't there
		const ctx = testContext();
		const { drawer, ports } = await seeded(ctx, 2);
		await changeBeats(ctx, (items) =>
			items.map((beat) => (beat.index === 1 ? { ...beat, clip: beatClip() } : beat)),
		);

		// WHEN a sheet is drawn
		await run(preview(ctx, { sheet: true }), ports);

		// THEN its cell says the clip's file is missing, not an image
		expect(drawer.sheets[0]?.cells[1]?.label).toBe("beat 1 (0:02.0) · no clip file");
	});

	it("should say what a render would refuse that the sheet still drew", async () => {
		// GIVEN beat 0 whose prompt changed since its image was made
		const ctx = testContext();
		const { ports } = await seeded(ctx, 2);
		await changeBeats(ctx, (items) =>
			items.map((beat) => (beat.index === 0 ? { ...beat, prompt: "new" } : beat)),
		);

		// WHEN a sheet is drawn
		const result = await run(preview(ctx, { sheet: true }), ports);

		// THEN it warns about beat 0's image
		expect(result.stale).toContain("beat 0's image no longer matches its prompt and seed");
		expect(existsSync(result.files[0] as string)).toBe(true);
	});
});

describe("draft preview's input hash", () => {
	it("should be of the worlds as they were drawn, not as edited meanwhile", async () => {
		// GIVEN two beats in a faded world, and the hash a preview gives
		const ctx = testContext();
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "faded" } });
		const { renderer, ports } = await seeded(ctx, 2);
		await changeBeats(ctx, (items) => items.map((beat) => ({ ...beat, world: "dream" })));
		const { inputHash: faded } = await run(preview(ctx, { sheet: true }), ports);

		// WHEN the world turns mono while the next sheet is drawn
		const editing = {
			...renderer,
			still: (...args: Parameters<typeof renderer.still>) => {
				seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "mono" } });
				return renderer.still(...args);
			},
		};
		const during = await run(
			preview(ctx, { sheet: true }),
			fakePorts({ renderer: editing, layoutDrawer: fakeLayoutDrawer() }),
		);

		// THEN its hash is still the faded one the sheet shows
		expect(faded).toBeDefined();
		expect(during.inputHash).toBe(faded);
	});
});

describe("draft preview while a world can't be read", () => {
	/** Two beats: 0 in a faded world, 1 in a world whose file is broken. */
	const withBrokenWorld = async (ctx: Context) => {
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "faded" } });
		seedWorld(ctx, "neon", { stile: "neon signs" });
		const fakes = await seeded(ctx, 2);
		await changeBeats(ctx, (items) =>
			items.map((beat) => ({ ...beat, world: beat.index === 0 ? "dream" : "neon" })),
		);
		return fakes;
	};

	it("should draw a frame of a beat in another world, naming the broken one", async () => {
		// GIVEN beat 1's world broken
		const ctx = testContext();
		const { renderer, ports } = await withBrokenWorld(ctx);

		// WHEN a frame of beat 0 is previewed
		const result = await run(preview(ctx, { at: "0" }), ports);

		// THEN it's drawn with beat 0's look
		expect(renderer.stills[0]?.picture).toMatchObject({ finish: { grade: "faded" } });
		// AND it says what a render would refuse, with no hash of a draft nobody can work out
		expect(result.stale.join()).toContain("the world neon, used by beat 1, can't be read");
		expect(result).not.toHaveProperty("inputHash");
	});

	it.each([
		["a frame of its own beat", { at: "2.5" }],
		["a sheet of every beat", { sheet: true }],
	])("should stop at the broken world for %s, drawing nothing", async (_what, input) => {
		// GIVEN beat 1's world broken
		const ctx = testContext();
		const { renderer, ports } = await withBrokenWorld(ctx);

		// WHEN the preview needs that world
		const error = await runFailure(preview(ctx, input), ports);

		// THEN nothing is drawn, and the error names the world's file
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("neon.json");
		expect(renderer.stills).toEqual([]);
	});
});
