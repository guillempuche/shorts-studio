import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ShortsError } from "@shorts-studio/domain/errors";
import { mapBeats } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { postDir, updatePost } from "../post-store.ts";
import { carouselNow, seedWithImages, setSlides, slideInputs } from "../test/carousel.ts";
import { testContext } from "../test/context.ts";
import { run, runFailure } from "../test/fakes.ts";
import { withDraft } from "../test/posts.ts";
import { slideSet } from "./carousel.ts";
import { carouselRender } from "./carousel-render.ts";
import { carouselReview } from "./carousel-review.ts";
import { postArchive, postReview } from "./lifecycle.ts";
import { postList, postShow } from "./post.ts";

const SLUG = "2026-11-04-walk";
const MODE = { dryRun: false, confirmed: true } as const;

/** Five slides rendered for TikTok; returns the render's id. */
const renderedTiktok = async (ctx: Context): Promise<string> => {
	await seedWithImages(ctx, SLUG);
	await setSlides(ctx, SLUG, slideInputs());
	const result = await run(
		carouselRender.run(
			{ post: SLUG, platform: "tiktok", aspect: undefined, force: false },
			ctx,
			MODE,
		),
	);
	return result.render;
};

const review = (
	ctx: Context,
	render: string,
	decision: "approve" | "fix" | "reject",
	extra: { note?: string; slideNotes?: string } = {},
) =>
	carouselReview.run(
		{
			post: SLUG,
			platform: "tiktok",
			render,
			decision,
			note: extra.note,
			slideNotes: extra.slideNotes,
		},
		ctx,
		MODE,
	);

describe("carousel review", () => {
	it("should refuse an agent's shell and a missing terminal, recording nothing", async () => {
		// GIVEN TikTok's slides rendered
		const ctx = testContext();
		const render = await renderedTiktok(ctx);

		// WHEN an agent, then a run with no terminal, tries to approve them
		const agent = (await runFailure(
			review({ ...ctx, agentShell: "CLAUDECODE" }, render, "approve"),
		)) as ShortsError;
		const noTerminal = (await runFailure(
			review({ ...ctx, interactive: false }, render, "approve"),
		)) as ShortsError;

		// THEN both need the user's approval (exit 3), and the carousel isn't approved
		expect(agent.code).toBe("needs-approval");
		expect(noTerminal.code).toBe("needs-approval");
		expect((await carouselNow(ctx, SLUG))?.tiktok?.review).toBeUndefined();
	});

	it("should name carousel render when nothing is rendered yet", async () => {
		// GIVEN slides set but not rendered
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());

		// WHEN the user reviews TikTok's
		const error = (await runFailure(review(ctx, "r1", "approve"))) as ShortsError;

		// THEN it names the render to run first
		expect(error.code).toBe("not-found");
		expect(error.fix).toBe(`Render them first: carousel render --post ${SLUG} --platform tiktok`);
	});

	it("should refuse a review of an older render, and of pictures changed on disk", async () => {
		// GIVEN slides rendered, then rendered again with a new title after the user looked
		const ctx = testContext();
		const seen = await renderedTiktok(ctx);
		await setSlides(ctx, SLUG, slideInputs(5, { title: "Light before coffee" }));
		const now = (
			await run(
				carouselRender.run(
					{ post: SLUG, platform: "tiktok", aspect: undefined, force: false },
					ctx,
					MODE,
				),
			)
		).render;

		// WHEN the user approves the render they saw, then the current one after a slide is edited on disk
		const older = (await runFailure(review(ctx, seen, "approve"))) as ShortsError;
		writeFileSync(join(postDir(ctx, SLUG), "carousel", "tiktok", "slide-02.png"), "edited");
		const edited = (await runFailure(review(ctx, now, "approve"))) as ShortsError;

		// THEN both are stale and nothing is recorded
		expect(older.code).toBe("stale");
		expect(older.message).toContain(`rendered again (render ${now}) since render ${seen}`);
		expect(edited.code).toBe("stale");
		expect((await carouselNow(ctx, SLUG))?.tiktok?.review).toBeUndefined();
	});

	it("should refuse a render whose slides changed since it was drawn", async () => {
		// GIVEN slides rendered, then slide 2 changed without rendering again
		const ctx = testContext();
		const render = await renderedTiktok(ctx);
		await run(
			slideSet.run({ post: SLUG, slide: 2, title: "Light before coffee" } as never, ctx, MODE),
		);

		// WHEN the user approves the render
		const error = (await runFailure(review(ctx, render, "approve"))) as ShortsError;

		// THEN its pictures aren't the carousel any more
		expect(error.code).toBe("stale");
	});

	it("should give the agent slide 3's note, and keep it while the agent fixes other slides", async () => {
		// GIVEN TikTok's slides rendered
		const ctx = testContext();
		const render = await renderedTiktok(ctx);

		// WHEN the user asks for fixes with a note on slide 3, and the agent then changes slide 4
		const result = await run(review(ctx, render, "fix", { slideNotes: "3:too long" }));
		await run(
			slideSet.run({ post: SLUG, slide: 4, title: "Light before coffee" } as never, ctx, MODE),
		);
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN the carousel needs fixes, and post show still gives slide 3's note with its title
		expect(result.status).toBe("needs-fix");
		expect(shown.carousel?.tiktok).toBe("needs-fix");
		expect(shown.next).toContain(`tiktok slide 3 ("Walk before nine"): "too long"`);
		expect(shown.next).toContain("carousel render --post");
	});

	it("should refuse notes on a slide that doesn't exist", async () => {
		// GIVEN five slides rendered
		const ctx = testContext();
		const render = await renderedTiktok(ctx);

		// WHEN notes name slides 0 and 6
		const error = (await runFailure(
			review(ctx, render, "fix", { slideNotes: "0:x;6:y" }),
		)) as ShortsError;

		// THEN it's a usage error naming both
		expect(error.code).toBe("usage");
		expect(error.message).toContain("No slide 0, 6");
	});

	it("should approve those pictures, and go back to written when a title changes", async () => {
		// GIVEN TikTok's slides approved
		const ctx = testContext();
		const render = await renderedTiktok(ctx);
		const approved = await run(review(ctx, render, "approve"));

		// WHEN slide 2's title changes
		await run(
			slideSet.run({ post: SLUG, slide: 2, title: "Light before coffee" } as never, ctx, MODE),
		);
		const listed = await run(postList.run({ stage: undefined }, ctx, MODE));

		// THEN it was approved, and is written again
		expect(approved.status).toBe("approved");
		expect(listed.posts[0]?.carousel?.tiktok).toBe("written");
	});
});

describe("the AI label on an approved carousel", () => {
	it("should remind the user about the label when the slides show the post's generated images", async () => {
		// GIVEN TikTok's slides over beat 0's generated image, approved
		const ctx = testContext();
		const render = await renderedTiktok(ctx);
		await run(review(ctx, render, "approve"));

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN the user's step to post the slides names the platform's AI label
		const post = shown.nextSteps.find((step) => step.note?.includes("tiktok slides are approved"));
		expect(post?.note).toContain("AI label");
	});

	it("should leave the label out when the post's pictures are the user's own", async () => {
		// GIVEN slides over beat 0's image, imported, approved
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					mapBeats(post, (beat) =>
						beat.image === undefined
							? beat
							: { ...beat, image: { ...beat.image, source: "imported" as const } },
					),
				),
			),
		);
		await setSlides(ctx, SLUG, slideInputs());
		const { render } = await run(
			carouselRender.run(
				{ post: SLUG, platform: "tiktok", aspect: undefined, force: false },
				ctx,
				MODE,
			),
		);
		await run(review(ctx, render, "approve"));

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN no step mentions the label
		expect(JSON.stringify(shown.nextSteps)).not.toContain("AI label");
	});
});

describe("a post with a video and a carousel", () => {
	it("should keep the video's stage apart from each platform's status", async () => {
		// GIVEN an approved draft and TikTok's slides only rendered
		const ctx = testContext();
		await renderedTiktok(ctx);
		await run(
			postReview.run(
				{
					post: SLUG,
					decision: "approve",
					note: undefined,
					beatNotes: undefined,
					animate: undefined,
				} as never,
				ctx,
				MODE,
			),
		);

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN its stage is approved, TikTok's carousel rendered and Instagram's written
		expect(shown.stage).toBe("approved");
		expect(shown.carousel).toEqual({ instagram: "written", tiktok: "rendered" });
	});

	it("should not offer archiving a posted video while its carousel waits for review", async () => {
		// GIVEN a published video, and TikTok's slides waiting for the user
		const ctx = testContext();
		await renderedTiktok(ctx);
		await setSlides(ctx, SLUG, slideInputs(), undefined, "tiktok");
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					published: [
						{
							platform: "tiktok" as const,
							url: "https://x.test/1",
							at: "2026-11-05T09:00:00.000Z",
						},
					],
				}),
			),
		);

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN publishing elsewhere, its numbers and the carousel review are offered, archiving isn't
		expect(shown.nextSteps.map((s) => s.tool ?? s.cli?.split(" ").slice(0, 2).join(" "))).toEqual([
			"post_publish",
			"post_stats",
			"carousel review",
		]);
	});
});

describe("post archive with a carousel", () => {
	it("should keep the pictures slides show and remove the copies no slide shows", async () => {
		// GIVEN slides over beat 0, then set again over beat 1, so beat 0's copy is unused
		const ctx = testContext();
		await seedWithImages(ctx, SLUG, withDraft());
		await setSlides(ctx, SLUG, slideInputs());
		await setSlides(ctx, SLUG, slideInputs(5, { image: { beat: 1 } }));

		// WHEN the post is archived
		await run(postArchive.run({ post: SLUG }, ctx, MODE));

		// THEN beat 1's copy stays and beat 0's is gone
		expect(existsSync(join(postDir(ctx, SLUG), "images", "slide-i1.jpg"))).toBe(true);
		expect(existsSync(join(postDir(ctx, SLUG), "images", "slide-i0.jpg"))).toBe(false);
	});
});
