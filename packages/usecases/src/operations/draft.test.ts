import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DEFAULT_CAPTION_STYLE } from "@shorts-studio/domain/captions";
import { fail, hashBytes, takeLock } from "@shorts-studio/kernel";
import { failurePastLockWait } from "@shorts-studio/kernel/test";
import type { Beat, Context } from "@shorts-studio/manifest";
import { mapBeats, postDir, updatePost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { beatClip } from "../test/clip-tools.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { addBrandFont, fakeLayoutDrawer } from "../test/fonts.ts";
import { approvedAsIs, lastingAudio, seedUpToDate, withDraft } from "../test/posts.ts";
import { fakeRenderer } from "../test/renderer.ts";
import { seedWithTranscript, steadyWords } from "../test/transcript.ts";
import { seedWorld } from "../test/worlds.ts";
import { draftRender } from "./draft.ts";
import { postReview } from "./post-review.ts";
import { sourceImport } from "./source.ts";

const SLUG = "2026-11-04-render";
const MODE = { dryRun: false, confirmed: true } as const;

/** A post with up-to-date images and no draft yet, and a renderer that records each render. */
const ready = async (ctx: Context) => {
	const { draft: _, ...noDraft } = withDraft();
	await seedUpToDate(ctx, SLUG, noDraft);
	const renderer = fakeRenderer();
	return { renderer, ports: fakePorts({ renderer }) };
};

/** A post with a draft rendered from its parts as they are, reviewed with `decision` if given. */
const renderedDraft = async (ctx: Context, decision?: "approve" | "fix") => {
	await seedUpToDate(ctx, SLUG, withDraft());
	if (decision !== undefined) {
		await run(
			postReview.run(
				{
					post: SLUG,
					decision,
					note: "tighter",
					beatNotes: undefined,
					animate: undefined,
					noteAt: undefined,
				},
				ctx,
				MODE,
			),
		);
	}
	const renderer = fakeRenderer();
	return { renderer, ports: fakePorts({ renderer }) };
};

/** Changes beat `index` as `change` says, after its image was made. */
const changeBeat = (ctx: Context, index: number, change: (beat: Beat) => Beat) =>
	Effect.runPromise(
		updatePost(ctx, SLUG, "test", (post) =>
			Effect.succeed(mapBeats(post, (b) => (b.index === index ? change(b) : b))),
		),
	);

/** The beats `post.json`'s draft recorded. */
const readDraftBeats = (ctx: Context) =>
	JSON.parse(readFileSync(join(postDir(ctx, SLUG), "post.json"), "utf8")).draft?.beats;

/** Resolves once `ready` holds, checking every few milliseconds. */
const waitFor = async (ready: () => boolean) => {
	while (!ready()) await new Promise((done) => setTimeout(done, 5));
};

const render = (ctx: Context, force = false) => draftRender.run({ post: SLUG, force }, ctx, MODE);

/** The same settings with word highlighting on: a new caption look. */
const highlighted = (ctx: Context): Context => ({
	...ctx,
	config: { ...ctx.config, captions: { highlight: true } },
});

describe("draft render", () => {
	it("should render a post whose parts are up to date", async () => {
		// GIVEN a post whose images match their prompts
		const ctx = testContext();
		const { renderer, ports } = await ready(ctx);

		// WHEN its draft is rendered
		const result = await run(render(ctx), ports);

		// THEN it renders
		expect(result.skipped).toBe(false);
		expect(renderer.renders).toHaveLength(1);
	});

	it("should record each beat's frames as rendered, covering every frame of the draft", async () => {
		// GIVEN a post of two beats over 0–2 s and 2–4 s
		const ctx = testContext();
		const { ports } = await ready(ctx);

		// WHEN its draft is rendered
		await run(render(ctx), ports);

		// THEN the draft lists both beats' frames, back to back from frame 0 to frame 119
		expect(readDraftBeats(ctx)).toEqual([
			{ beat: 0, firstFrame: 0, lastFrame: 59, text: "one" },
			{ beat: 1, firstFrame: 60, lastFrame: 119, text: "two" },
		]);
	});

	it("should record the beats it rendered, even when they're cut again during the render", async () => {
		// GIVEN a render that waits, and the beats cut again while it runs
		const ctx = testContext();
		const { draft: _, ...noDraft } = withDraft();
		await seedUpToDate(ctx, SLUG, noDraft);
		let finish = () => {};
		const renderer = fakeRenderer({ until: new Promise<void>((done) => (finish = done)) });
		const rendering = run(render(ctx), fakePorts({ renderer }));
		await waitFor(() => renderer.renders.length === 1);
		await changeBeat(ctx, 0, (beat) => ({ ...beat, end: 1.5 }));

		// WHEN the render finishes
		finish();
		await rendering;

		// THEN the draft records the beat as it was rendered, ending at frame 59
		expect(readDraftBeats(ctx)?.[0]).toMatchObject({ beat: 0, lastFrame: 59 });
	});

	it("should refuse a beat whose prompt changed after its image, naming it", async () => {
		// GIVEN beat 1's prompt changed after its image was made
		const ctx = testContext();
		const { renderer, ports } = await ready(ctx);
		await changeBeat(ctx, 1, (b) => ({ ...b, prompt: "a green field" }));

		// WHEN its draft is rendered
		const error = await runFailure(render(ctx), ports);

		// THEN nothing is rendered, and it fails with stale, naming beat 1
		expect(error.code).toBe("stale");
		expect(error.message).toContain("beat 1");
		expect(renderer.renders).toHaveLength(0);
	});

	it("should refuse an image whose file is gone, naming how to make it again", async () => {
		// GIVEN beat 1's generated image file deleted
		const ctx = testContext();
		const { renderer, ports } = await ready(ctx);
		rmSync(join(postDir(ctx, SLUG), "images", "beat-01.jpg"));

		// WHEN its draft is rendered
		const error = await runFailure(render(ctx), ports);

		// THEN nothing is rendered, and it fails with not-found, naming the dry run for beat 1
		expect(error.code).toBe("not-found");
		expect(error.fix).toContain(`image generate --post ${SLUG} --beat 1 --dry-run`);
		expect(renderer.renders).toHaveLength(0);
	});

	it("should refuse a beat with an image request in flight, naming image generate", async () => {
		// GIVEN beat 0 with a request sent and not yet saved
		const ctx = testContext();
		const { renderer, ports } = await ready(ctx);
		await changeBeat(ctx, 0, (b) => ({
			...b,
			pending: {
				provider: "fake-images",
				model: "fake-fast",
				requestId: "req-1",
				statusUrl: "memory://req-1/status",
				responseUrl: "memory://req-1",
				inputHash: "h",
				seed: 1,
				ledgerId: "l1",
			},
		}));

		// WHEN its draft is rendered
		const error = await runFailure(render(ctx), ports);

		// THEN nothing is rendered, and it fails with stale, its fix naming image generate
		expect(error.code).toBe("stale");
		expect(error.message).toContain("without paying again");
		expect(error.fix).toContain("image generate");
		expect(renderer.renders).toHaveLength(0);
	});

	it("should render with the images it has after config.json names another image model", async () => {
		// GIVEN images made with fake-fast, and config.json now naming fake-fine
		const ctx = testContext({ config: { image: { model: "fake-fine" } } });
		const { renderer, ports } = await ready(ctx);

		// WHEN its draft is rendered
		await run(render(ctx), ports);

		// THEN it renders with them
		expect(renderer.renders).toHaveLength(1);
	});

	it("should hand the renderer the captions, their style and the hook, and write captions.srt", async () => {
		// GIVEN a post ready to render
		const ctx = testContext();
		const { renderer, ports } = await ready(ctx);

		// WHEN its draft is rendered
		await run(render(ctx), ports);

		// THEN the renderer gets the caption groups, the style and the hook to draw
		const job = renderer.renders[0];
		expect(job?.text?.style).toEqual(DEFAULT_CAPTION_STYLE);
		expect(job?.text?.groups).toBeDefined();
		// AND captions.srt is written for CapCut
		expect(readFileSync(join(postDir(ctx, SLUG), "captions.srt"), "utf8")).toBeDefined();
	});

	it("should render a draft again for a new look while it waits for the user's review", async () => {
		// GIVEN a draft not yet reviewed, and word highlighting turned on since
		const ctx = testContext();
		const { renderer, ports } = await renderedDraft(ctx);

		// WHEN draft render runs
		const result = await run(render(highlighted(ctx)), ports);

		// THEN it renders with the new look
		expect(result.skipped).toBe(false);
		expect(renderer.renders).toHaveLength(1);
	});

	it("should keep an approved draft whose look alone changed, unless forced", async () => {
		// GIVEN an approved draft, with highlighting turned on since
		const ctx = testContext();
		const { renderer, ports } = await renderedDraft(ctx, "approve");

		// WHEN draft render runs
		const kept = await run(render(highlighted(ctx)), ports);

		// THEN it keeps the draft, so the approval stands, and says why
		expect(kept).toMatchObject({ skipped: true, lookChanged: true });
		expect(renderer.renders).toHaveLength(0);
		// AND with --force it renders the draft with the new look
		await run(render(highlighted(ctx), true), ports);
		expect(renderer.renders).toHaveLength(1);
	});

	it("should render a draft the user asked to fix once its look changed, as the look may be the fix", async () => {
		// GIVEN a draft the user asked to fix, with highlighting turned on since
		const ctx = testContext();
		const { renderer, ports } = await renderedDraft(ctx, "fix");

		// WHEN draft render runs
		const result = await run(render(highlighted(ctx)), ports);

		// THEN it renders with the new look, for the user to review again
		expect(result.skipped).toBe(false);
		expect(renderer.renders).toHaveLength(1);
	});

	it("should fail with the fix when Takumi is chosen but can't draw text", async () => {
		// GIVEN a post with a hook to draw, and render.text set to takumi on a machine without it
		const ctx = testContext({ config: { render: { text: "takumi" } } });
		await ready(ctx);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					script: { file: "script.md", hash: "s", ...post.script, hook: "Wake up before the sun" },
				}),
			),
		);
		const renderer = fakeRenderer({ text: "takumi" });

		// WHEN the draft is rendered
		const error = await runFailure(render(ctx), fakePorts({ renderer }));

		// THEN it fails as a missing tool, saying to use ass
		expect(error.code).toBe("missing-tool");
		expect(error.fix).toContain('"ass"');
	});

	it("should record Takumi and its version in the look when Takumi draws the text", async () => {
		// GIVEN render.text set to takumi on a machine with it
		const ctx = testContext({ config: { render: { text: "takumi" } } });
		await ready(ctx);
		const renderer = fakeRenderer({ text: "takumi", takumiLoads: true });

		// WHEN the draft is rendered
		await run(render(ctx), fakePorts({ renderer }));

		// THEN the renderer got the text, the SRT is written, and the look names Takumi
		expect(renderer.renders[0]?.text).toBeDefined();
		expect(readFileSync(join(postDir(ctx, SLUG), "captions.srt"), "utf8")).toBeDefined();
		const post = JSON.parse(readFileSync(join(postDir(ctx, SLUG), "post.json"), "utf8"));
		expect(post.draft.look).toMatchObject({ text: "takumi", textVersion: "fake-takumi-1" });
	});

	it("should count a draft with an Arabic hook as up to date right after Takumi drew it", async () => {
		// GIVEN a post whose hook is in Arabic, drawn by Takumi
		const ctx = testContext({ config: { render: { text: "takumi" } } });
		await ready(ctx);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					script: { file: "script.md", hash: "s", ...post.script, hook: "أحب New York كثيرا" },
				}),
			),
		);
		const renderer = fakeRenderer({ text: "takumi", takumiLoads: true });
		const ports = fakePorts({ renderer });
		await run(render(ctx), ports);

		// WHEN the draft is rendered again with nothing changed
		const again = await run(render(ctx), ports);

		// THEN the look recorded is the look worked out now, so nothing is rendered
		expect(again.skipped).toBe(true);
		expect(renderer.renders).toHaveLength(1);
	});

	it("should render a draft with a link libass can't fit, and list it", async () => {
		// GIVEN captions with a link wider than their box, drawn by libass
		const ctx = testContext();
		const { draft: _, ...noDraft } = withDraft();
		const link = "https://www.example.com/morning-walks-guide";
		const words = ["Read", "more", "at", link];
		await seedWithTranscript(
			ctx,
			SLUG,
			noDraft,
			steadyWords(words.length, (i) => words[i] ?? ""),
		);

		// WHEN the draft is rendered, with Takumi there to measure and without it
		const measured = await run(render(ctx));
		const unmeasured = await run(
			render(ctx, true),
			fakePorts({ layoutDrawer: fakeLayoutDrawer({ unavailable: true }) }),
		);

		// THEN both render, and the first names the link and what to do
		expect([measured.skipped, unmeasured.skipped]).toEqual([false, false]);
		const aboutLink = ({ problems }: typeof measured) =>
			(problems ?? []).filter(({ what }) => what.includes("https://www.example.com"));
		expect(aboutLink(measured)).toEqual([
			expect.objectContaining({ what: expect.stringContaining("shorter link") }),
		]);
		expect(aboutLink(unmeasured)).toEqual([]);
	});

	it("should find a draft with a link up to date right after rendering it", async () => {
		// GIVEN a draft Takumi drew, with a link wider than its box in its captions
		const ctx = testContext({ config: { render: { text: "takumi" } } });
		const { draft: _, ...noDraft } = withDraft();
		const words = ["Read", "more", "at", "https://www.example.com/morning-walks-guide"];
		await seedWithTranscript(
			ctx,
			SLUG,
			noDraft,
			steadyWords(words.length, (i) => words[i] ?? ""),
		);
		const renderer = fakeRenderer({ text: "takumi", takumiLoads: true });
		await run(render(ctx), fakePorts({ renderer }));

		// WHEN it's rendered again
		const again = await run(render(ctx), fakePorts({ renderer }));

		// THEN the look the render recorded is the one the post has now
		expect(again.skipped).toBe(true);
		expect(renderer.renders).toHaveLength(1);
	});

	for (const { name, breakIt } of [
		{ name: "is gone", breakIt: (file: string) => rmSync(file) },
		{ name: "can't be read", breakIt: (file: string) => writeFileSync(file, "{") },
	]) {
		it(`should keep a draft with Arabic captions and a link when its transcript ${name}`, async () => {
			// GIVEN a draft Takumi drew, its captions ordered and a link in them made to fit, then the
			// transcript broken
			const ctx = testContext({ config: { render: { text: "takumi" } } });
			const { draft: _, ...noDraft } = withDraft();
			const words = ["أحب", "New", "https://www.example.com/morning-walks-guide", "كثيرا"];
			await seedWithTranscript(
				ctx,
				SLUG,
				noDraft,
				steadyWords(words.length, (i) => words[i] ?? ""),
			);
			const renderer = fakeRenderer({ text: "takumi", takumiLoads: true });
			const ports = fakePorts({ renderer });
			await run(render(ctx), ports);
			breakIt(join(postDir(ctx, SLUG), "transcript.json"));

			// WHEN the draft is rendered again
			const again = await run(render(ctx), ports);

			// THEN nothing says its look changed, so it isn't drawn again without its captions
			expect(again.skipped).toBe(true);
			expect(again.lookChanged).toBeUndefined();
			expect(renderer.renders).toHaveLength(1);
		});
	}

	it("should render a draft awaiting review again when a Takumi font file changed", async () => {
		// GIVEN a draft Takumi drew, not reviewed yet
		const ctx = testContext({ config: { render: { text: "takumi" } } });
		await ready(ctx);
		await run(
			render(ctx),
			fakePorts({ renderer: fakeRenderer({ text: "takumi", takumiLoads: true }) }),
		);

		// WHEN the brand adds its own Inter, which replaces the shipped one, and it's rendered again
		addBrandFont(ctx, "Inter-Bold.ttf");
		const renderer = fakeRenderer({ text: "takumi", takumiLoads: true });
		const result = await run(render(ctx), fakePorts({ renderer }));

		// THEN it renders with the new font, for the user to review
		expect(result.skipped).toBe(false);
		expect(renderer.renders).toHaveLength(1);
	});
	describe("with clips", () => {
		/** A post with no draft whose beats show only clips: no images or prompts at all. */
		const footageOnly = async (ctx: Context) => {
			const { draft: _, ...noDraft } = withDraft();
			const items = (noDraft.beats?.items ?? []).map(
				({ image: _image, prompt: _prompt, ...b }): Beat => ({
					...b,
					clip: beatClip({
						file: `clips/beat-${b.index}.mp4`,
						sound: b.index === 1 ? "under" : "mute",
					}),
				}),
			);
			await seedUpToDate(ctx, SLUG, { ...noDraft, beats: { inputHash: "b", items } });
			const renderer = fakeRenderer();
			return { renderer, ports: fakePorts({ renderer }) };
		};

		it("should render a post of clips alone, each cropped as set and without motion", async () => {
			// GIVEN two beats with clips and no images, the second with its sound under
			const ctx = testContext();
			const { renderer, ports } = await footageOnly(ctx);

			// WHEN the draft is rendered
			await run(render(ctx), ports);

			// THEN each beat shows its clip, its sound as set
			expect(renderer.renders[0]?.beats).toEqual([
				{
					start: 0,
					end: 2,
					clip: { file: "clips/beat-0.mp4", focus: { x: 0.5, y: 0.5 }, sound: "mute", hold: false },
				},
				{
					start: 2,
					end: 4,
					clip: {
						file: "clips/beat-1.mp4",
						focus: { x: 0.5, y: 0.5 },
						sound: "under",
						hold: false,
					},
				},
			]);
		});

		it("should show a clip in place of the beat's image, and its own sound only if it's the user's", async () => {
			// GIVEN beat 1 with an image and someone else's clip set to play its sound
			const ctx = testContext();
			const { renderer, ports } = await ready(ctx);
			mkdirSync(join(postDir(ctx, SLUG), "clips"), { recursive: true });
			writeFileSync(join(postDir(ctx, SLUG), beatClip().file), "footage");
			await changeBeat(ctx, 1, (b) => ({
				...b,
				clip: beatClip({ sound: "under", origin: "others" }),
			}));

			// WHEN the draft is rendered
			await run(render(ctx), ports);

			// THEN beat 0 shows its image, beat 1 its clip, muted
			const [first, second] = renderer.renders[0]?.beats ?? [];
			expect(first).toHaveProperty("image");
			expect(second).toMatchObject({ clip: { sound: "mute" } });
		});

		it("should refuse a clip whose working copy is gone, naming clip import", async () => {
			// GIVEN a post of clips whose beat 0 copy was deleted
			const ctx = testContext();
			const { renderer, ports } = await footageOnly(ctx);
			rmSync(join(postDir(ctx, SLUG), "clips", "beat-0.mp4"));

			// WHEN the draft is rendered
			const error = await runFailure(render(ctx), ports);

			// THEN nothing is rendered, and the fix imports it again
			expect(error.code).toBe("not-found");
			expect(error.fix).toContain(`clip import --post ${SLUG} --beat 0`);
			expect(renderer.renders).toHaveLength(0);
		});

		it("should refuse a beat that grew past its clip, naming the fixes", async () => {
			// GIVEN beat 1's 90-frame clip, and beat 1 cut again to last 4 s
			const ctx = testContext();
			const { renderer, ports } = await footageOnly(ctx);
			await changeBeat(ctx, 1, (b) => ({ ...b, end: 6 }));

			// WHEN the draft is rendered
			const error = await runFailure(render(ctx), ports);

			// THEN it exits 1 (conflict), naming an earlier start, --hold and a shorter beat
			expect(error.code).toBe("conflict");
			expect(error.message).toContain("beat 1 is now longer than its clip");
			expect(error.fix).toContain("--from");
			expect(error.fix).toContain("--hold");
			expect(error.fix).toContain("beat plan");
			expect(renderer.renders).toHaveLength(0);
		});
	});
});

describe("draft render in worlds with draft hints", () => {
	/** Beat 1 moved to dream, with its image made there, as image generate leaves it. */
	const intoDream = (ctx: Context) =>
		changeBeat(ctx, 1, (b) => ({
			...b,
			world: "dream",
			...(b.image === undefined ? {} : { image: { ...b.image, world: "dream" } }),
		}));

	it("should move, finish and cut a beat as its world says, and record that it did", async () => {
		// GIVEN beat 1 in dream, which moves at half speed, looks faded and crossfades in
		const ctx = testContext();
		seedWorld(ctx, "dream", {
			style: "pastel haze",
			draft: { motionSpeed: 0.5, grade: "faded", cut: "crossfade" },
		});
		const { renderer, ports } = await ready(ctx);
		await intoDream(ctx);

		// WHEN its draft is rendered
		await run(render(ctx), ports);

		// THEN beat 1 reaches the renderer with its speed, finish and cut, and beat 0 without any
		const [zero, one] = renderer.renders[0]?.beats ?? [];
		expect(one).toMatchObject({
			motion: { speed: 0.5 },
			finish: { grade: "faded" },
			cut: "crossfade",
		});
		expect(zero).not.toHaveProperty("finish");
		expect(zero).not.toHaveProperty("cut");
		// AND the draft records that it was rendered with hints
		const saved = JSON.parse(readFileSync(join(postDir(ctx, SLUG), "post.json"), "utf8"));
		expect(saved.draft.hinted).toBe(true);
	});

	it("should render an approved draft again when its world's grade changes", async () => {
		// GIVEN an approved draft whose beat 1 is in a faded dream
		const ctx = testContext();
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "faded" } });
		const { renderer, ports } = await ready(ctx);
		await intoDream(ctx);
		await run(render(ctx), ports);
		await run(
			postReview.run(
				{
					post: SLUG,
					decision: "approve",
					note: undefined,
					beatNotes: undefined,
					animate: undefined,
					noteAt: undefined,
				},
				ctx,
				MODE,
			),
		);

		// WHEN dream turns mono and draft render runs
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "mono" } });
		const result = await run(render(ctx), ports);

		// THEN the approval doesn't keep it: the draft is rendered again, in mono
		expect(result.skipped).toBe(false);
		expect(renderer.renders.at(-1)?.beats[1]).toMatchObject({ finish: { grade: "mono" } });
	});

	it("should stop with the world's fix when its file is broken", async () => {
		// GIVEN beat 1 in a world whose grade was mistyped by hand
		const ctx = testContext();
		seedWorld(ctx, "dream", { style: "pastel haze", draft: { grade: "sepia" } });
		const { ports } = await ready(ctx);
		await intoDream(ctx);

		// WHEN its draft is rendered
		const error = await runFailure(render(ctx), ports);

		// THEN nothing renders, and the error says to fix the world
		expect(error.code).toBe("usage");
		expect(error.message).toContain("dream");
		expect(error.fix).toContain("world check");
		// AND it starts with the repair, for the user to say yes to, and ends each sentence once
		expect(error.nextSteps?.map((step) => step.tool ?? step.by)).toEqual(["world_add"]);
		expect(error.nextSteps?.[0]?.args).toEqual({ name: "dream", repair: "show" });
		expect(error.nextSteps?.[0]?.note).toContain("dream.json");
		expect(error.message).not.toContain("..");
	});
});

describe("draft render with the brand's look", () => {
	it("should fail missing-tool before drawing when the look names a caption family with no file", async () => {
		// GIVEN a post ready to render, and brand.json naming Lora for captions
		const ctx = { ...testContext(), brand: { look: { fonts: { captions: "Lora" } } } };
		const { renderer, ports } = await ready(ctx);

		// WHEN the draft is rendered
		const error = await runFailure(render(ctx), ports);

		// THEN nothing is drawn in another font
		expect(error.code).toBe("missing-tool");
		expect(error.fix).toContain("font add");
		expect(renderer.renders).toHaveLength(0);
	});

	it("should hand the renderer the look, the caption layout and the fonts' bytes", async () => {
		// GIVEN a post ready to render with the default look
		const ctx = testContext();
		const { renderer, ports } = await ready(ctx);

		// WHEN the draft is rendered
		await run(render(ctx), ports);

		// THEN the job carries bold-outline and Inter, bytes and all
		const text = renderer.renders[0]?.text;
		expect(text?.layout.name).toBe("bold-outline");
		expect(text?.fonts.chains.captions[0]).toBe("Inter");
		expect(text?.fonts.files.every((font) => font.bytes.length > 0)).toBe(true);
	});

	it("should say which letters no font file has", async () => {
		// GIVEN a hook in Japanese, which no shipped test font has
		const ctx = testContext();
		const { draft: _, ...noDraft } = withDraft();
		await seedUpToDate(ctx, SLUG, {
			...noDraft,
			...(noDraft.script === undefined ? {} : { script: { ...noDraft.script, hook: "朝の散歩" } }),
		});

		// WHEN the draft is rendered
		const result = await run(render(ctx), fakePorts({ renderer: fakeRenderer() }));

		// THEN the result names them
		expect(result.missingLetters).toEqual(["朝", "の", "散", "歩"]);
	});
});

describe("draft render's missing letters, by renderer", () => {
	it("should name an emoji only libass can't draw: it gets the caption family's files alone", async () => {
		// GIVEN a hook with an emoji, which only the shipped emoji font has
		const seed = async (ctx: Context) => {
			const { draft: _, ...noDraft } = withDraft();
			await seedUpToDate(ctx, SLUG, {
				...noDraft,
				...(noDraft.script === undefined
					? {}
					: { script: { ...noDraft.script, hook: "Up early 🔥" } }),
			});
		};
		const assCtx = testContext();
		const takumiCtx = testContext({ config: { render: { text: "takumi" } } });
		await seed(assCtx);
		await seed(takumiCtx);

		// WHEN each renderer renders the draft
		const ass = await run(render(assCtx), fakePorts({ renderer: fakeRenderer() }));
		const takumi = await run(
			render(takumiCtx),
			fakePorts({ renderer: fakeRenderer({ text: "takumi", takumiLoads: true }) }),
		);

		// THEN only the ASS draft names the emoji
		expect(ass.missingLetters).toEqual(["🔥"]);
		expect(takumi.missingLetters).toBeUndefined();
	});
});

describe("draft render, against the platforms' limits", () => {
	it("should warn when it renders a 200-second post", async () => {
		// GIVEN a post ready to render, over 200 s of audio
		const ctx = testContext();
		const { draft: _, ...noDraft } = withDraft();
		await seedUpToDate(ctx, SLUG, lastingAudio(noDraft, 200));

		// WHEN its draft is rendered
		const result = await run(render(ctx), fakePorts({ renderer: fakeRenderer() }));

		// THEN it renders, warning for YouTube and Instagram
		expect(result.skipped).toBe(false);
		expect(result.lengthWarnings?.map((warning) => warning.platform)).toEqual([
			"instagram",
			"youtube",
		]);
	});

	it("should still warn when the draft is up to date and nothing is rendered", async () => {
		// GIVEN an up-to-date draft over 200 s of audio
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, lastingAudio(withDraft(), 200));
		const renderer = fakeRenderer();

		// WHEN its draft is rendered
		const result = await run(render(ctx), fakePorts({ renderer }));

		// THEN it skips the work but still warns, in its data and its text
		expect(result.skipped).toBe(true);
		expect(renderer.renders).toHaveLength(0);
		expect(result.lengthWarnings).toHaveLength(2);
		expect(draftRender.render?.(result)).toContain("Warning: YouTube");
	});
});

describe("draft render, over someone else's sound", () => {
	/** A post ready to render over audio with this origin. */
	const readyOver = async (ctx: Context, origin: "mine" | "others") => {
		const { draft: _, audio, ...rest } = withDraft();
		if (audio === undefined) throw new Error("withDraft has audio");
		await seedUpToDate(ctx, SLUG, { ...rest, audio: { ...audio, origin } });
	};
	const draftOf = (ctx: Context) =>
		JSON.parse(readFileSync(join(postDir(ctx, SLUG), "post.json"), "utf8")).draft;
	const relabel = (ctx: Context, origin: "mine" | "others") =>
		Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					post.audio === undefined ? post : { ...post, audio: { ...post.audio, origin } },
				),
			),
		);

	it("should record whose sound it plays, and warn in its data and its text", async () => {
		// GIVEN a post over a saved reel's sound
		const ctx = testContext();
		await readyOver(ctx, "others");

		// WHEN its draft is rendered
		const result = await run(render(ctx), fakePorts({ renderer: fakeRenderer() }));

		// THEN the draft keeps the sound's hash and origin, and the result warns
		expect(draftOf(ctx).sound).toEqual({ hash: "a", origin: "others" });
		expect(result.soundWarning).toContain("someone else's sound");
		expect(draftRender.render?.(result)).toContain("Warning: This video plays someone else");
	});

	it("should record the sound it rendered, even when other audio comes in during the render", async () => {
		// GIVEN a render over a saved reel's sound that waits, and the user's own audio imported meanwhile
		const ctx = testContext();
		await readyOver(ctx, "others");
		let finish = () => {};
		const renderer = fakeRenderer({ until: new Promise<void>((done) => (finish = done)) });
		const rendering = run(render(ctx), fakePorts({ renderer }));
		await waitFor(() => renderer.renders.length === 1);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					post.audio === undefined
						? post
						: { ...post, audio: { ...post.audio, hash: "own", origin: "mine" as const } },
				),
			),
		);

		// WHEN the render finishes
		finish();
		const result = await rendering;

		// THEN the draft records the reel's sound, and the result still warns
		expect(draftOf(ctx).sound).toEqual({ hash: "a", origin: "others" });
		expect(result.soundWarning).toContain("someone else's sound");
	});

	it("should follow the user's correction of whose sound it is, with no new render", async () => {
		// GIVEN a draft rendered over sound said to be someone else's
		const ctx = testContext();
		await readyOver(ctx, "others");
		const renderer = fakeRenderer();
		await run(render(ctx), fakePorts({ renderer }));

		// WHEN the user says it's theirs, and the draft is asked for again
		await relabel(ctx, "mine");
		const mine = await run(render(ctx), fakePorts({ renderer }));
		await relabel(ctx, "others");
		const others = await run(render(ctx), fakePorts({ renderer }));

		// THEN nothing renders again, and the warning goes, then comes back when they take it back
		expect(renderer.renders).toHaveLength(1);
		expect([mine.skipped, mine.soundWarning]).toEqual([true, undefined]);
		expect([others.skipped, others.soundWarning !== undefined]).toEqual([true, true]);
	});
});

describe("draft render, matching its record", () => {
	const FIRST = "the first sound";
	const hashOfText = (text: string) => hashBytes(new TextEncoder().encode(text));
	const inPost = (ctx: Context, file: string) => join(postDir(ctx, SLUG), file);
	const manifestOf = (ctx: Context) => JSON.parse(readFileSync(inPost(ctx, "post.json"), "utf8"));

	/** Fields with no draft, over audio whose recorded hash is that of its bytes. */
	const overFirstSound = () => {
		const { draft: _, audio, ...rest } = withDraft();
		if (audio === undefined) throw new Error("withDraft has audio");
		return approvedAsIs({ ...rest, audio: { ...audio, hash: hashOfText(FIRST) } });
	};

	const writeFirstSound = (ctx: Context) => {
		mkdirSync(inPost(ctx, "audio"), { recursive: true });
		writeFileSync(inPost(ctx, "audio/audio.m4a"), FIRST);
	};

	/** A post ready to render over audio that is really there. */
	const readyOverFirstSound = async (ctx: Context) => {
		await seedUpToDate(ctx, SLUG, overFirstSound());
		writeFirstSound(ctx);
	};

	/** The user's own new recording, imported as the command does it. */
	const importNewSound = (ctx: Context) => {
		mkdirSync(ctx.paths.data, { recursive: true });
		const file = join(ctx.paths.data, "new.m4a");
		writeFileSync(file, "a new sound");
		return run(sourceImport.run({ post: SLUG, file, origin: "others", kind: "speech" }, ctx, MODE));
	};

	/** A render held after it was asked for, and what lets it finish. */
	const heldRenderer = () => {
		let finish = () => {};
		const renderer = fakeRenderer({ until: new Promise<void>((done) => (finish = done)) });
		return { renderer, finish: () => finish() };
	};

	/** A post with an approved draft over its first sound, and captions written with it. */
	const approvedDraft = async (ctx: Context) => {
		await readyOverFirstSound(ctx);
		await run(render(ctx), fakePorts({ renderer: fakeRenderer() }));
		await run(
			postReview.run(
				{
					post: SLUG,
					decision: "approve",
					note: undefined,
					beatNotes: undefined,
					animate: undefined,
					noteAt: undefined,
				},
				ctx,
				MODE,
			),
		);
		writeFileSync(inPost(ctx, "captions.srt"), "the approved draft's captions");
	};

	/** What the user approved: the video, its captions, and post.json's draft and review. */
	const approvedParts = (ctx: Context) => ({
		video: readFileSync(inPost(ctx, "draft.mp4"), "utf8"),
		captions: readFileSync(inPost(ctx, "captions.srt"), "utf8"),
		draft: manifestOf(ctx).draft,
		review: manifestOf(ctx).review,
	});

	/** Makes writing post.json fail: a folder is where its new version is written before the rename. */
	const blockManifest = (ctx: Context) => {
		const blocked = inPost(ctx, `post.json.${process.pid}.tmp`);
		mkdirSync(blocked);
		return () => rmdirSync(blocked);
	};

	/** The post folder's files a render made and left unfinished. */
	const leftovers = (ctx: Context) =>
		readdirSync(postDir(ctx, SLUG)).filter((name) => /tmp|rendering/u.test(name));

	it("should play the audio it records when new audio is imported while it waits for a slot", async () => {
		// GIVEN one render slot, held by another post's render, and this post's render waiting for it
		const lines: Array<string> = [];
		const ctx = testContext({
			config: { render: { slots: 1 } },
			log: (line) => lines.push(line),
		});
		const OTHER = "2026-11-04-other";
		await readyOverFirstSound(ctx);
		const { draft: _, ...noDraft } = withDraft();
		await seedUpToDate(ctx, OTHER, noDraft);
		const other = heldRenderer();
		const otherRender = run(
			draftRender.run({ post: OTHER, force: false }, ctx, MODE),
			fakePorts({ renderer: other.renderer }),
		);
		await waitFor(() => other.renderer.renders.length === 1);
		const renderer = fakeRenderer();
		const rendering = run(render(ctx), fakePorts({ renderer }));
		await waitFor(() => lines.some((line) => line.startsWith("Waiting for a render slot")));

		// WHEN new audio is imported, and then the slot frees
		await importNewSound(ctx);
		other.finish();
		await otherRender;
		const result = await rendering;

		// THEN the draft plays the earlier audio, and records that audio and whose it is
		expect(renderer.heard).toEqual([FIRST]);
		expect(manifestOf(ctx).draft.sound).toEqual({ hash: hashOfText(FIRST), origin: "mine" });
		// AND the answer says so, and goes on with the new audio
		expect(result.earlierAudio).toContain("earlier audio");
		expect(draftRender.render?.(result)).toContain("earlier audio");
		expect(result.nextSteps[0]).toMatchObject({ tool: "audio_transcribe" });
	});

	it("should play the audio it records when new audio is imported while the video is made", async () => {
		// GIVEN a render under way
		const ctx = testContext();
		await readyOverFirstSound(ctx);
		const { renderer, finish } = heldRenderer();
		const rendering = run(render(ctx), fakePorts({ renderer }));
		await waitFor(() => renderer.renders.length === 1);

		// WHEN new audio is imported before it reads the sound to its end
		await importNewSound(ctx);
		finish();
		await rendering;

		// THEN what it played is what it records
		expect(renderer.heard.map(hashOfText)).toEqual([manifestOf(ctx).draft.sound.hash]);
	});

	it("should leave draft check out of the next steps once the audio changed", async () => {
		// GIVEN a draft with a link libass can't fit, its render under way
		const ctx = testContext();
		const words = ["Read", "more", "at", "https://www.example.com/morning-walks-guide"];
		await seedWithTranscript(
			ctx,
			SLUG,
			overFirstSound(),
			steadyWords(words.length, (i) => words[i] ?? ""),
		);
		writeFirstSound(ctx);
		const { renderer, finish } = heldRenderer();
		const rendering = run(render(ctx), fakePorts({ renderer }));
		await waitFor(() => renderer.renders.length === 1);

		// WHEN new audio is imported meanwhile
		await importNewSound(ctx);
		finish();
		const result = await rendering;

		// THEN the problems are listed, and no step ends in a render that would be refused
		expect(result.problems?.length).toBeGreaterThan(0);
		expect(result.nextSteps.map((step) => step.tool)).not.toContain("draft_check");
		expect(result.nextSteps[0]).toMatchObject({ tool: "audio_transcribe" });
	});

	it("should say it plays the earlier music when a new bed is made meanwhile", async () => {
		// GIVEN a post with a bed under its voice, its render under way
		const ctx = testContext();
		const bed = (hash: string) => ({
			file: `audio/music-${hash}.m4a`,
			hash,
			origin: "ai" as const,
			durationSec: 5,
			source: "audio music",
		});
		await seedUpToDate(ctx, SLUG, { ...overFirstSound(), music: bed("first") });
		writeFirstSound(ctx);
		const { renderer, finish } = heldRenderer();
		const rendering = run(render(ctx), fakePorts({ renderer }));
		await waitFor(() => renderer.renders.length === 1);

		// WHEN another bed takes its place before the render ends
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) => Effect.succeed({ ...post, music: bed("second") })),
		);
		finish();
		const result = await rendering;

		// THEN the answer says so, and rendering again comes next
		expect(result.earlierAudio).toContain("earlier audio");
		expect(result.nextSteps[0]).toMatchObject({ tool: "draft_render" });
	});

	it("should say nothing of earlier audio when the same audio is there", async () => {
		// GIVEN a post ready to render
		const ctx = testContext();
		await readyOverFirstSound(ctx);

		// WHEN its draft is rendered
		const result = await run(render(ctx), fakePorts({ renderer: fakeRenderer() }));

		// THEN the answer says nothing of earlier audio
		expect(result.earlierAudio).toBeUndefined();
	});

	it("should keep the approved draft and its captions when the new render fails", async () => {
		// GIVEN an approved draft
		const ctx = testContext();
		await approvedDraft(ctx);
		const before = approvedParts(ctx);

		// WHEN it's rendered again, and the renderer fails
		const failing = {
			...fakeRenderer(),
			render: () => Effect.fail(fail("failed", "ffmpeg stopped.", "Run it again.")),
		};
		const error = await runFailure(render(ctx, true), fakePorts({ renderer: failing }));

		// THEN the video, its captions, its record and the review are as they were
		expect(error.message).toBe("ffmpeg stopped.");
		expect(approvedParts(ctx)).toEqual(before);
		expect(leftovers(ctx)).toEqual([]);
	});

	it("should keep the approved draft and its captions when no render slot frees", async () => {
		// GIVEN an approved draft, and the only render slot held by another command
		const ctx = testContext({ config: { render: { slots: 1 } } });
		await approvedDraft(ctx);
		const before = approvedParts(ctx);
		const held = await Effect.runPromise(
			takeLock(join(ctx.paths.cache, "slots", "render-0.lock"), "draft render"),
		);

		// WHEN it's rendered again, and the slot stays busy past the wait
		const renderer = fakeRenderer();
		const error = await failurePastLockWait(
			// Over MCP, whose wait is a minute: the CLI's half hour is thousands of tries on real files.
			draftRender
				.run({ post: SLUG, force: true }, ctx, { ...MODE, via: "mcp" })
				.pipe(Effect.provide(fakePorts({ renderer }))),
		);
		held.release();

		// THEN nothing rendered, and the video, its captions, its record and the review are as they were
		expect(error.code).toBe("conflict");
		expect(renderer.renders).toEqual([]);
		expect(approvedParts(ctx)).toEqual(before);
		expect(leftovers(ctx)).toEqual([]);
	});

	it("should keep the approved draft and its captions when post.json can't be written", async () => {
		// GIVEN an approved draft, and a new look for the next render to draw
		const ctx = testContext();
		await approvedDraft(ctx);
		await changeBeat(ctx, 0, (beat) => ({ ...beat, motion: "pull-back" }));
		const before = approvedParts(ctx);
		const unblock = blockManifest(ctx);

		// WHEN it's rendered again
		const renderer = fakeRenderer();
		await expect(run(render(ctx, true), fakePorts({ renderer }))).rejects.toThrow();
		unblock();

		// THEN it rendered, and yet the video, its captions, its record and the review are as they were
		expect(renderer.renders).toHaveLength(1);
		expect(approvedParts(ctx)).toEqual(before);
		expect(leftovers(ctx)).toEqual([]);
	});

	it("should leave no draft behind when the first one can't be recorded", async () => {
		// GIVEN a post with no draft yet, whose post.json can't be written
		const ctx = testContext();
		await readyOverFirstSound(ctx);
		blockManifest(ctx);

		// WHEN its draft is rendered
		await expect(run(render(ctx), fakePorts({ renderer: fakeRenderer() }))).rejects.toThrow();

		// THEN there's no video nor captions that post.json doesn't know of
		expect(["draft.mp4", "captions.srt"].filter((file) => existsSync(inPost(ctx, file)))).toEqual(
			[],
		);
	});
});
