import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ShortsError } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { mapBeats, postDir, readPost, updatePost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { addSlideNote } from "../review-page/notes.ts";
import { carouselNow, seedWithImages, setSlides, slideInputs } from "../test/carousel.ts";
import { run, runFailure } from "../test/fakes.ts";
import { whileAsked, withDraft } from "../test/posts.ts";
import { slideSet } from "./carousel.ts";
import { carouselRender } from "./carousel-render.ts";
import { carouselReview } from "./carousel-review.ts";
import { postArchive } from "./lifecycle.ts";
import { postReview } from "./post-review.ts";
import { postList, postShow } from "./post-show.ts";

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
	it("should ask the user about a rejected carousel, and drop it only if they chose that", async () => {
		// GIVEN TikTok's slides rendered
		const ctx = testContext();
		const render = await renderedTiktok(ctx);

		// WHEN the user rejects them
		const result = await run(review(ctx, render, "reject"));

		// THEN the user is asked first, with nothing to type, and dropping it is the agent's to run
		const asked = result.nextSteps.findIndex((step) => step.note?.includes("rework it"));
		expect(result.nextSteps[asked]).toEqual({ by: "user", note: expect.any(String) });
		expect(result.nextSteps[asked + 1]).toMatchObject({
			by: "agent",
			tool: "carousel_remove",
			args: { post: SLUG, platform: "tiktok" },
			note: expect.stringContaining("only if the user chose"),
		});
	});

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

	it("should record nothing when the slides were rendered again while the user was asked", async () => {
		// GIVEN slides the agent changes and renders again while the user is asked
		const ctx = testContext();
		const seen = await renderedTiktok(ctx);
		let now = "";
		const asking = whileAsked(ctx, async () => {
			await setSlides(ctx, SLUG, slideInputs(5, { title: "Light before coffee" }));
			const again = await run(
				carouselRender.run(
					{ post: SLUG, platform: "tiktok", aspect: undefined, force: false },
					ctx,
					MODE,
				),
			);
			now = again.render;
		});

		// WHEN they ask for a fix on the render they saw, with a note, and say yes
		const error = (await runFailure(
			review(asking, seen, "fix", { note: "too long" }),
		)) as ShortsError;

		// THEN nothing is recorded, and the user's next step names the new render
		expect(error.code).toBe("stale");
		expect(error.nextSteps).toEqual([
			expect.objectContaining({
				by: "user",
				cli: `shorts-studio carousel review --post ${SLUG} --platform tiktok --render ${now} --decision <decision>`,
			}),
		]);
		// AND it says the note has to be typed again
		expect(error.fix).toContain("the notes you typed weren't kept");
		expect((await carouselNow(ctx, SLUG))?.tiktok?.review).toBeUndefined();
	});

	it("should record nothing when a slide's picture changed while the user was asked", async () => {
		// GIVEN slide 2's picture written over while the user is asked
		const ctx = testContext();
		const render = await renderedTiktok(ctx);
		const asking = whileAsked(ctx, async () =>
			writeFileSync(join(postDir(ctx, SLUG), "carousel", "tiktok", "slide-02.png"), "edited"),
		);

		// WHEN they ask for a fix on slide 3 and say yes
		const error = (await runFailure(
			review(asking, render, "fix", { slideNotes: "3:too long" }),
		)) as ShortsError;

		// THEN nothing is recorded, and it names the picture and says the note wasn't kept
		expect(error.code).toBe("stale");
		expect(error.fix).toContain("the notes you typed weren't kept");
		expect(error.message).toContain("slide-02.png");
		expect((await carouselNow(ctx, SLUG))?.tiktok?.review).toBeUndefined();
		// AND the agent renders them again before the user decides
		expect(error.nextSteps).toEqual([
			expect.objectContaining({
				by: "agent",
				tool: "carousel_render",
				args: { post: SLUG, platform: "tiktok" },
			}),
			expect.objectContaining({
				by: "user",
				cli: `shorts-studio carousel review --post ${SLUG} --platform tiktok --render <render> --decision <decision>`,
			}),
		]);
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
		// AND the agent renders them again before the user decides, who had typed no notes to lose
		expect(error.nextSteps).toEqual([
			expect.objectContaining({
				by: "agent",
				tool: "carousel_render",
				args: { post: SLUG, platform: "tiktok" },
			}),
			expect.objectContaining({
				by: "user",
				cli: `shorts-studio carousel review --post ${SLUG} --platform tiktok --render <render> --decision <decision>`,
			}),
		]);
		expect(error.fix).not.toContain("weren't kept");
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

describe("carousel review, with notes from the review page", () => {
	it("should list and take in its platform's slide notes, leaving the other platform's waiting", async () => {
		// GIVEN TikTok's slides rendered, a note on slide 2 from the page, and one on Instagram's
		const lines: Array<string> = [];
		const ctx = testContext({ log: (line) => lines.push(line) });
		const render = await renderedTiktok(ctx);
		await Effect.runPromise(
			addSlideNote(ctx, SLUG, { platform: "tiktok", slide: 2, render, text: "shorter title" }),
		);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					waitingNotes: {
						slides: [
							...(post.waitingNotes?.slides ?? []),
							{
								id: "ig",
								at: "x",
								platform: "instagram" as const,
								slide: 1,
								render: "r",
								title: "Any title",
								text: "crop",
							},
						],
					},
				}),
			),
		);

		// WHEN the user asks for a fix of TikTok's slides
		await run(review(ctx, render, "fix"));

		// THEN the TikTok note was listed first, and the review keeps it with the slide's title
		expect(lines[0]).toBe("Taking in 1 note on the tiktok slides from the review page:");
		const tiktok = (await carouselNow(ctx, SLUG))?.tiktok?.review;
		expect(tiktok?.slideNotes).toEqual([
			{ slide: 2, title: slideInputs()[1]?.title, note: "shorter title" },
		]);
		// AND only Instagram's note still waits
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect(post.waitingNotes?.slides?.map((note) => note.id)).toEqual(["ig"]);
	});

	it("should refuse a slide note on a render the agent replaced", async () => {
		// GIVEN TikTok's slides rendered
		const ctx = testContext();
		await renderedTiktok(ctx);

		// WHEN the page saves a note on an older render
		const error = (await runFailure(
			addSlideNote(ctx, SLUG, { platform: "tiktok", slide: 1, render: "old", text: "crop" }),
		)) as ShortsError;

		// THEN it's refused as stale
		expect(error.code).toBe("stale");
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
		expect(shown.nextSteps.map((s) => s.tool ?? s.cli?.split(" --")[0])).toEqual([
			"post_publish",
			"post_stats",
			"shorts-studio carousel review",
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

describe("carousel review, with a page note from an earlier render", () => {
	it("should keep the note's render and the title its slide had, and tell the agent so", async () => {
		// GIVEN a note on slide 3 of an earlier TikTok render, whose slide then had another title
		const ctx = testContext();
		const render = await renderedTiktok(ctx);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					waitingNotes: {
						slides: [
							{
								id: "old",
								at: "x",
								platform: "tiktok" as const,
								slide: 3,
								render: "r-old",
								title: "The old third slide",
								text: "darker",
							},
						],
					},
				}),
			),
		);

		// WHEN the user asks for a fix of the current render
		await run(review(ctx, render, "fix"));

		// THEN the review keeps the old title and render, not today's third slide
		const tiktok = (await carouselNow(ctx, SLUG))?.tiktok?.review;
		expect(tiktok?.slideNotes).toEqual([
			{ slide: 3, title: "The old third slide", note: "darker", render: "r-old" },
		]);
		// AND post show tells the agent to find that slide by its title
		const { nextSteps } = await run(postShow.run({ post: SLUG }, ctx, MODE));
		expect(nextSteps.map((step) => step.note).join("\n")).toContain(
			'tiktok slide "The old third slide", slide 3 of an earlier render (r-old)',
		);
	});
});
