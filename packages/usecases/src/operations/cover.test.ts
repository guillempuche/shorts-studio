import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Layout } from "@shorts-studio/domain/layouts";
import type { Beat, Post } from "@shorts-studio/domain/post";
import { CENTRE } from "@shorts-studio/domain/render/numbers";
import { reportOf } from "@shorts-studio/kernel";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { layoutsFolder } from "../layouts.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { beatClip } from "../test/clip-tools.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { fakeLayoutDrawer } from "../test/fonts.ts";
import { withDraft } from "../test/posts.ts";
import { fakeRenderer } from "../test/renderer.ts";
import { seedWithTranscript, steadyWords } from "../test/transcript.ts";
import { seedWorld } from "../test/worlds.ts";
import { coverRender } from "./cover.ts";
import { postShow } from "./post-show.ts";

const SLUG = "2026-12-06-cover";
const MODE = { dryRun: false, confirmed: true } as const;

const image = (i: number) => ({
	file: `images/beat-${i}.jpg`,
	hash: `i${i}`,
	inputHash: `h${i}`,
	provider: "fake-images",
	model: "fake-fast",
	seed: 1,
	source: "generated" as const,
});

/**
 * Three beats of 2 s: 0 an image that pushes in, 1 a clip animated from its image, 2 a clip of
 * someone else's video with no image.
 */
const BEATS: ReadonlyArray<Beat> = [
	{ index: 0, start: 0, end: 2, text: "beat 0", moment: "hook", image: image(0) },
	{
		index: 1,
		start: 2,
		end: 4,
		text: "beat 1",
		image: image(1),
		clip: beatClip({ file: "clips/one.mp4", hash: "c1" }),
	},
	{
		index: 2,
		start: 4,
		end: 6,
		text: "beat 2",
		clip: beatClip({ file: "clips/two.mp4", hash: "c2", origin: "others" }),
	},
];

/** The post, its beats' files on disk, and fakes that record what's drawn. */
const seeded = async (ctx: Context, fields: Partial<Post> = {}) => {
	const base = withDraft();
	await seedWithTranscript(
		ctx,
		SLUG,
		{
			...base,
			audio: { ...(base.audio as NonNullable<typeof base.audio>), durationSec: 6 },
			beats: { inputHash: "b", items: BEATS },
			copy: { instagram: { hook: "The copy's cover hook" } },
			...fields,
		},
		steadyWords(15),
	);
	for (const file of ["images/beat-0.jpg", "images/beat-1.jpg", "clips/one.mp4", "clips/two.mp4"]) {
		const path = join(postDir(ctx, SLUG), file);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, file);
	}
	const renderer = fakeRenderer();
	const drawer = fakeLayoutDrawer();
	return { renderer, drawer, ports: fakePorts({ renderer, layoutDrawer: drawer }) };
};

const cover = (
	ctx: Context,
	input: {
		platform?: "instagram" | "tiktok" | "youtube";
		at?: string;
		beat?: number;
		text?: string;
		layout?: string;
		force?: boolean;
	},
) =>
	coverRender.run(
		{
			post: SLUG,
			platform: input.platform ?? "instagram",
			at: input.at,
			beat: input.beat,
			text: input.text,
			layout: input.layout,
			force: input.force ?? false,
		},
		ctx,
		MODE,
	);

const coverPath = (ctx: Context, platform = "instagram") =>
	join(postDir(ctx, SLUG), "covers", `${platform}.png`);

/** A fork's cover layout whose title hangs `edge` px from the top; 120 px is above the 3:4 grid. */
const writeHighLayout = (ctx: Context, edge = 120) => {
	const layout: Layout = {
		name: "high-hook",
		kind: "cover",
		description: "A title near the very top.",
		photo: "full",
		scrim: "top",
		stacks: [
			{
				anchor: "top",
				edge,
				left: 80,
				right: 80,
				boxes: [{ role: "title", font: "titles", size: 1, style: "plain", maxLines: 3 }],
			},
		],
	};
	mkdirSync(layoutsFolder(ctx), { recursive: true });
	writeFileSync(join(layoutsFolder(ctx), "high-hook.json"), JSON.stringify(layout));
};

describe("cover render", () => {
	it("should draw the hook over the video's frame without its text, and record it", async () => {
		// GIVEN a post whose Instagram copy has a hook, and a draft with captions
		const ctx = testContext();
		const { renderer, drawer, ports } = await seeded(ctx);

		// WHEN an Instagram cover is drawn at 0:00.5
		const result = await run(cover(ctx, { at: "0:00.5" }), ports);

		// THEN beat 0's image is drawn as the draft shows it at frame 15, zoomed, with no text
		const [still] = renderer.stills;
		expect(still?.text).toBeUndefined();
		expect(still?.frame).toBe(15);
		expect(still?.width).toBe(1080);
		expect(still?.picture).toMatchObject({
			kind: "image",
			file: join(postDir(ctx, SLUG), "images/beat-0.jpg"),
		});
		expect(still?.picture.kind === "image" && still.picture.view.zoom).toBeGreaterThan(1);
		// AND no draft was rendered or read
		expect(renderer.renders).toEqual([]);
		// AND the hook is drawn over that frame in the brand's cover layout at 1080×1920
		const [drawn] = drawer.drawn;
		expect(drawn?.layout.name).toBe("cover-hook");
		expect(drawn?.text).toEqual({ title: "The copy's cover hook" });
		expect(drawn?.size).toEqual({ width: 1080, height: 1920 });
		expect(drawn?.photo?.position).toEqual(CENTRE);
		expect(new TextDecoder().decode(drawn?.photo?.bytes)).toContain('"frame":15');
		// AND it's saved, with the part the profile grid shows
		expect(result.file).toBe(coverPath(ctx));
		expect(existsSync(result.file)).toBe(true);
		expect(result.grid).toEqual({ x: 0, y: 240, width: 1080, height: 1440 });
		// AND recorded in post.json
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect(post.covers?.instagram).toMatchObject({
			file: "covers/instagram.png",
			hook: "The copy's cover hook",
			hookFrom: "copy",
			picture: { beat: 0, frame: 15, kind: "image", sourceHash: "i0" },
			layout: "cover-hook",
		});
	});

	it("should take --text first, then the platform's copy hook, then the script's", async () => {
		// GIVEN Instagram copy with a hook, and a script hook
		const ctx = testContext();
		const base = withDraft();
		const { ports } = await seeded(ctx, {
			script: { ...(base.script as NonNullable<Post["script"]>), hook: "The script's hook" },
		});

		// WHEN covers are drawn with --text, for Instagram, and for TikTok
		const typed = await run(cover(ctx, { beat: 0, text: "Typed  just\nnow" }), ports);
		const fromCopy = await run(cover(ctx, { beat: 0, force: true }), ports);
		const fromScript = await run(cover(ctx, { beat: 0, platform: "tiktok" }), ports);

		// THEN each takes its hook from where it should, on one line
		expect([typed.hook, typed.hookFrom]).toEqual(["Typed just now", "text"]);
		expect([fromCopy.hook, fromCopy.hookFrom]).toEqual(["The copy's cover hook", "copy"]);
		expect([fromScript.hook, fromScript.hookFrom]).toEqual(["The script's hook", "script"]);
	});

	it("should refuse a post with no hook anywhere, naming all three places", async () => {
		// GIVEN a post with no copy hook and no script hook
		const ctx = testContext();
		const { ports } = await seeded(ctx, { copy: {} });

		// WHEN a YouTube cover is drawn without --text
		const error = await runFailure(cover(ctx, { beat: 0, platform: "youtube" }), ports);

		// THEN it's a usage error whose fix names --text, copy set and script set --hook
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--text");
		expect(error.fix).toContain(`copy set --post ${SLUG} --platform youtube --hook`);
		expect(error.fix).toContain(`script set --post ${SLUG} --hook`);
	});

	it("should draw a beat's picture as it is: its image unzoomed, else its clip's middle", async () => {
		// GIVEN beats with an image, a clip made from an image, and a clip alone
		const ctx = testContext();
		const { renderer, ports } = await seeded(ctx);

		// WHEN covers are drawn from beats 0, 1 and 2
		const zero = await run(cover(ctx, { beat: 0 }), ports);
		await run(cover(ctx, { beat: 1, platform: "tiktok", text: "A hook" }), ports);
		const two = await run(cover(ctx, { beat: 2, platform: "youtube", text: "A hook" }), ports);

		// THEN beat 0's and beat 1's images are drawn unzoomed and centred
		const [first, second, third] = renderer.stills.map((still) => still.picture);
		expect(first).toMatchObject({ kind: "image", view: { zoom: 1, x: 0.5, y: 0.5 } });
		expect(second).toMatchObject({ kind: "image", file: expect.stringContaining("beat-1.jpg") });
		expect(zero.picture).toEqual({ beat: 0, kind: "image", sourceHash: "i0" });
		// AND beat 2's clip at its middle frame, recorded as the beat's picture, not a moment
		expect(third).toMatchObject({ kind: "clip", file: expect.stringContaining("two.mp4") });
		expect(two.picture).toEqual({ beat: 2, kind: "clip", sourceHash: "c2" });
		// AND that clip being someone else's video is said
		expect(two.warnings.map((warning) => warning.what)).toContain(
			"is someone else's video: publishing it is the user's responsibility",
		);
		// AND YouTube has no grid
		expect(two.grid).toBeUndefined();
	});

	it("should take the last cover's picture when neither --at nor --beat is given", async () => {
		// GIVEN a post with no Instagram cover yet
		const ctx = testContext();
		const { renderer, ports } = await seeded(ctx);

		// WHEN a cover is drawn without --at or --beat
		const first = await runFailure(cover(ctx, {}), ports);
		// THEN it asks which picture
		expect(first.code).toBe("usage");
		expect(first.fix).toContain("--at <time>");
		expect(first.fix).toContain("--beat <n>");

		// WHEN one is drawn at 0:03, then again with a new hook and no picture named
		await run(cover(ctx, { at: "0:03" }), ports);
		const again = await run(cover(ctx, { text: "A better hook" }), ports);

		// THEN the second takes the same moment
		expect(again.picture).toEqual({ beat: 1, frame: 90, kind: "clip", sourceHash: "c1" });
		expect(renderer.stills[1]?.picture).toEqual(renderer.stills[0]?.picture);
	});

	it("should ask again when the last cover's moment is past a shorter video's end", async () => {
		// GIVEN an Instagram cover drawn at 0:05, then the audio cut to 4 s
		const ctx = testContext();
		const { ports } = await seeded(ctx);
		await run(cover(ctx, { at: "0:05" }), ports);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					audio: { ...(post.audio as NonNullable<Post["audio"]>), durationSec: 4 },
				}),
			),
		);

		// WHEN a cover is drawn again without --at or --beat
		const error = await runFailure(cover(ctx, { text: "A better hook" }), ports);

		// THEN it's a usage error asking which picture, not a frame past the end
		expect(error.code).toBe("usage");
		expect(error.message).toContain("moment is gone");
		expect(error.fix).toContain("--at <time>");
	});

	it("should refuse --at with --beat", async () => {
		// GIVEN a post
		const ctx = testContext();
		const { ports } = await seeded(ctx);
		// WHEN both are given
		const error = await runFailure(cover(ctx, { at: "1", beat: 0 }), ports);
		// THEN it's a usage error
		expect(error.code).toBe("usage");
	});

	it("should refuse a beat with nothing to show, and one whose file is gone", async () => {
		// GIVEN a fourth beat with no image or clip, and beat 0's image deleted
		const ctx = testContext();
		const { ports } = await seeded(ctx, {
			audio: { ...(withDraft().audio as NonNullable<Post["audio"]>), durationSec: 8 },
			beats: {
				inputHash: "b",
				items: [...BEATS, { index: 3, start: 6, end: 8, text: "beat 3" }],
			},
		});
		rmSync(join(postDir(ctx, SLUG), "images/beat-0.jpg"));

		// WHEN covers are asked from each
		const empty = await runFailure(cover(ctx, { beat: 3 }), ports);
		const missing = await runFailure(cover(ctx, { at: "0:01" }), ports);
		const unknown = await runFailure(cover(ctx, { beat: 9 }), ports);

		// THEN nothing grey is drawn: each is refused with what to do
		expect(empty.code).toBe("usage");
		expect(empty.fix).toContain("image generate");
		expect(missing.code).toBe("not-found");
		expect(unknown.code).toBe("usage");
		expect(existsSync(coverPath(ctx))).toBe(false);
	});

	it("should keep a cover it didn't draw unless --force", async () => {
		// GIVEN a covers/instagram.png made by hand
		const ctx = testContext();
		const { ports } = await seeded(ctx);
		mkdirSync(dirname(coverPath(ctx)), { recursive: true });
		writeFileSync(coverPath(ctx), "made in another app");

		// WHEN a cover is drawn
		const error = await runFailure(cover(ctx, { beat: 0 }), ports);

		// THEN it's refused and the file is kept
		expect(error.code).toBe("conflict");
		expect(readFileSync(coverPath(ctx), "utf8")).toBe("made in another app");

		// WHEN it's drawn with --force
		await run(cover(ctx, { beat: 0, force: true }), ports);
		// THEN it's replaced, and the next run replaces its own cover without asking
		expect(readFileSync(coverPath(ctx), "utf8")).not.toBe("made in another app");
		await run(cover(ctx, { beat: 1 }), ports);
	});

	it("should refuse text outside Instagram's grid, warn for TikTok, and not check YouTube", async () => {
		// GIVEN a fork's cover layout whose title starts 120 px from the top, the brand's choice
		const ctx = testContext({ brand: { look: { coverLayout: "high-hook" } } });
		const { drawer, ports } = await seeded(ctx);
		writeHighLayout(ctx);

		// WHEN covers are drawn for each platform
		const instagram = await runFailure(cover(ctx, { beat: 0 }), ports);
		const tiktok = await run(cover(ctx, { beat: 0, platform: "tiktok", text: "A hook" }), ports);
		const youtube = await run(cover(ctx, { beat: 0, platform: "youtube", text: "A hook" }), ports);

		// THEN Instagram's is refused, by how much
		expect(instagram.code).toBe("problems");
		expect(instagram.message).toContain("reaches past the top of the 3:4 part");
		// AND TikTok's is drawn with a warning, YouTube's without
		expect(tiktok.layout).toBe("high-hook");
		expect(tiktok.warnings.map((w) => w.what).join()).toContain("TikTok's profile grid");
		expect(youtube.warnings.filter((w) => w.what.includes("grid"))).toEqual([]);
		expect(drawer.drawn.map((job) => job.layout.name)).toEqual(["high-hook", "high-hook"]);
	});

	it("should draw in --layout over the brand's, and refuse a slide layout", async () => {
		// GIVEN a fork's cover layout
		const ctx = testContext();
		const { ports } = await seeded(ctx);
		writeHighLayout(ctx);

		// WHEN a TikTok cover is drawn in it, then one in a slide layout
		const drawn = await run(
			cover(ctx, { beat: 0, platform: "tiktok", layout: "high-hook", text: "A hook" }),
			ports,
		);
		const slide = await runFailure(cover(ctx, { beat: 0, layout: "photo-bottom" }), ports);

		// THEN the first is in it; the second names the cover layouts
		expect(drawn.layout).toBe("high-hook");
		expect(slide.code).toBe("usage");
		expect(slide.fix).toContain("cover-hook");
	});

	it("should refuse a hook over the title's limits, and warn about letters no font has", async () => {
		// GIVEN a post
		const ctx = testContext();
		const { ports } = await seeded(ctx);

		// WHEN the hook is 12 words, then Japanese the fonts lack
		const long = await runFailure(
			cover(ctx, {
				beat: 0,
				text: "one two three four five six seven eight nine ten eleven twelve",
			}),
			ports,
		);
		const japanese = await run(cover(ctx, { beat: 0, text: "東京の朝" }), ports);

		// THEN the long one is refused by how many words
		expect(long.code).toBe("problems");
		expect(long.message).toContain("has 12 words, more than 8");
		// AND the Japanese one is drawn, warning about its letters, and not about its word count
		const warnings = japanese.warnings.map((w) => w.what);
		expect(warnings.join()).toContain("lacks");
		expect(warnings.join()).not.toContain("words");
	});

	it("should judge the grid by the size the hook is drawn at", async () => {
		// GIVEN a layout whose title starts 80 px above the grid's lower end, where a line at its full
		// size (96 px) doesn't fit, and one drawn at 75% does
		const ctx = testContext({ brand: { look: { coverLayout: "high-hook" } } });
		const { ports } = await seeded(ctx);
		writeHighLayout(ctx, 1600);
		const pastGrid = async (text: string) => {
			const { warnings } = await run(cover(ctx, { platform: "tiktok", beat: 0, text }), ports);
			return warnings.some(({ what }) => what.includes("profile grid"));
		};

		// WHEN covers hold an ordinary word, and one too wide for its box
		// THEN only the ordinary one, at its full size, reaches past the grid
		expect(await pastGrid("Morning")).toBe(true);
		expect(await pastGrid("w".repeat(22))).toBe(false);
	});

	it("should draw a word it had to cut with a warning, and name one that takes too many lines", async () => {
		// GIVEN a hook with a word that has nowhere to break
		const ctx = testContext();
		const { ports } = await seeded(ctx);
		const text = (letters: number) => `Read ${"w".repeat(letters)} now`;

		// WHEN a cover holds it on its lines, and when a larger look doesn't
		const drawn = await run(cover(ctx, { platform: "tiktok", beat: 0, text: text(30) }), ports);
		const refused = await runFailure(
			cover(
				{ ...ctx, brand: { look: { textSize: 160 } } },
				{ platform: "tiktok", beat: 0, text: text(50) },
			),
			ports,
		);

		// THEN it's a warning on the first, and among the reasons for refusing the second
		expect(drawn.warnings).toContainEqual(
			expect.objectContaining({ what: expect.stringMatching(/"w+…?".*so it's cut/u) }),
		);
		const { problems, nextSteps, message } = reportOf(refused);
		expect(problems?.map(({ what }) => what)).toContainEqual(
			expect.stringMatching(/"w+…?" is wider than its box/u),
		);
		// AND the refusal, which drew nothing, doesn't say it was cut, but why it isn't drawn now
		expect(message).not.toContain("cut");
		expect(message).toContain("Earlier versions let a word this wide run off the cover's edges");
		// AND both start with the same cover's hook
		for (const steps of [drawn.nextSteps, nextSteps]) {
			expect(steps?.[0]).toMatchObject({
				tool: "cover_render",
				args: { platform: "tiktok", beat: 0, text: "<hook>" },
			});
		}
	});

	it("should draw a cover for an archived post", async () => {
		// GIVEN a post archived after posting
		const ctx = testContext();
		const { ports } = await seeded(ctx, { archivedAt: "2026-12-05T10:00:00.000Z" });
		// WHEN a cover is drawn
		const result = await run(cover(ctx, { beat: 0 }), ports);
		// THEN it's there
		expect(existsSync(result.file)).toBe(true);
	});
});

describe("cover render in a world with a finish", () => {
	it("should grade a graded beat's cover, and call it out of date when the grade changes", async () => {
		// GIVEN beat 0 in a faded world with grain
		const ctx = testContext();
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "faded", grain: "fine" } });
		const { renderer, ports } = await seeded(ctx, { world: "dream" });

		// WHEN its cover is drawn
		const drawn = await run(cover(ctx, { beat: 0 }), ports);

		// THEN the picture is drawn and recorded with the world's finish
		const finish = { grade: "faded", grain: "fine" };
		expect(renderer.stills[0]?.picture).toMatchObject({ kind: "image", finish });
		expect(drawn.picture).toEqual({ beat: 0, kind: "image", sourceHash: "i0", finish });

		// WHEN the world turns mono
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "mono" } });
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);

		// THEN the cover's picture is out of date
		expect(shown.covers?.instagram?.stale).toEqual(["picture"]);
	});

	it("should need only the world of the beat it shows", async () => {
		// GIVEN beat 0 in a faded world, and beat 1 in one whose file is broken
		const ctx = testContext();
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "faded" } });
		seedWorld(ctx, "neon", { stile: "neon signs" });
		const items = BEATS.map((beat) => (beat.index === 1 ? { ...beat, world: "neon" } : beat));
		const { renderer, ports } = await seeded(ctx, {
			world: "dream",
			beats: { inputHash: "b", items },
		});

		// WHEN a cover of each is drawn
		const drawn = await run(cover(ctx, { beat: 0 }), ports);
		const error = await runFailure(cover(ctx, { beat: 1 }), ports);

		// THEN beat 0's is drawn with its finish, and beat 1's stops at its world's file
		expect(drawn.picture).toMatchObject({ beat: 0, finish: { grade: "faded" } });
		expect(error.fix).toContain("neon.json");
		expect(renderer.stills).toHaveLength(1);

		// WHEN beat 0's world turns mono, then can't be read either
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "mono" } });
		const mono = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);
		seedWorld(ctx, "dream", { stile: "pastel haze" });
		const unreadable = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);

		// THEN the cover is out of date by its own world, and an unreadable one blames nothing
		expect(mono.covers?.instagram?.stale).toEqual(["picture"]);
		expect(unreadable.covers?.instagram?.stale).toEqual([]);
	});
});

describe("post show with covers", () => {
	it("should list each cover, and say what changed since it was drawn", async () => {
		// GIVEN an Instagram cover drawn from the copy's hook
		const ctx = testContext();
		const { ports } = await seeded(ctx);
		await run(cover(ctx, { beat: 0 }), ports);
		const show = () => postShow.run({ post: SLUG }, ctx, MODE);
		expect((await run(show(), ports)).covers?.instagram?.stale).toEqual([]);

		// WHEN the copy's hook changes
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({ ...post, copy: { instagram: { hook: "A new hook" } } }),
			),
		);
		const shown = await run(show(), ports);

		// THEN the cover is out of date for its hook, and the text says how to draw it again
		expect(shown.covers?.instagram).toEqual({
			file: coverPath(ctx),
			hook: "The copy's cover hook",
			stale: ["hook"],
		});
		expect(postShow.render?.(shown)).toContain(
			'instagram cover: "The copy\'s cover hook" (out of date: hook; cover render --platform instagram)',
		);
	});
});
