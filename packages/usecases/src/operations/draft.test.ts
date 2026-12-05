import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Beat } from "@shorts-studio/domain/post";
import { mapBeats } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { postDir, updatePost } from "../post-store.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { seedUpToDate, withDraft } from "../test/posts.ts";
import { fakeRenderer } from "../test/renderer.ts";
import { draftRender } from "./draft.ts";
import { postReview } from "./lifecycle.ts";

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
	touchDraft(ctx);
	if (decision !== undefined) {
		await run(
			postReview.run(
				{ post: SLUG, decision, note: "tighter", beatNotes: undefined, animate: undefined },
				ctx,
				MODE,
			),
		);
	}
	const renderer = fakeRenderer();
	return { renderer, ports: fakePorts({ renderer }) };
};

const touchDraft = (ctx: Context) => {
	mkdirSync(postDir(ctx, SLUG), { recursive: true });
	writeFileSync(join(postDir(ctx, SLUG), "draft.mp4"), "draft");
};

/** Changes beat `index` as `change` says, after its image was made. */
const changeBeat = (ctx: Context, index: number, change: (beat: Beat) => Beat) =>
	Effect.runPromise(
		updatePost(ctx, SLUG, "test", (post) =>
			Effect.succeed(mapBeats(post, (b) => (b.index === index ? change(b) : b))),
		),
	);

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
		expect(job?.text?.style).toEqual({ font: "Arial", fontSize: 80, highlight: false });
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

	it("should render a draft awaiting review again when a Takumi font file changed", async () => {
		// GIVEN a draft Takumi drew, not reviewed yet
		const ctx = testContext({ config: { render: { text: "takumi" } } });
		await ready(ctx);
		await run(
			render(ctx),
			fakePorts({ renderer: fakeRenderer({ text: "takumi", takumiLoads: true }) }),
		);

		// WHEN a font file changes and it's rendered again
		const renderer = fakeRenderer({ text: "takumi", takumiLoads: true, fontsHash: "replaced" });
		const result = await run(render(ctx), fakePorts({ renderer }));

		// THEN it renders with the new font, for the user to review
		expect(result.skipped).toBe(false);
		expect(renderer.renders).toHaveLength(1);
	});
});
