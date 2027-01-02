import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DOWNLOAD_AS_SEEN, downloadAsSeen, pngFile } from "@shorts-studio/domain/test/image-files";
import type { CarouselPlatform, Context, HistoryLine, Post } from "@shorts-studio/manifest";
import { postDir, readPost } from "@shorts-studio/manifest";
import { sharedHistory, testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { readInbox } from "../review-page/inbox.ts";
import { seedWithImages, setSlides, slideInputs } from "../test/carousel.ts";
import { run, runFailure } from "../test/fakes.ts";
import { handEdit, seedPost, withDraft } from "../test/posts.ts";
import { carouselRemove, slideSet } from "./carousel.ts";
import { carouselRender } from "./carousel-render.ts";
import { carouselReview } from "./carousel-review.ts";
import { postArchive } from "./lifecycle.ts";
import { postFinalize, postPublish } from "./post-publish.ts";
import { postReport } from "./post-report.ts";
import { postShow } from "./post-show.ts";
import { postStats } from "./post-stats.ts";

const SLUG = "2026-11-04-walk";
const MODE = { dryRun: false, confirmed: true } as const;
const URL = "https://www.instagram.com/p/x/";

const postNow = (ctx: Context): Promise<Post> => Effect.runPromise(readPost(ctx, SLUG));

/** A picture of the user's own, outside the post. */
const ownPhoto = (ctx: Context): string => inData(ctx, "photo.png", pngFile());

const inData = (ctx: Context, name: string, bytes: Uint8Array): string => {
	mkdirSync(ctx.paths.data, { recursive: true });
	const file = join(ctx.paths.data, name);
	writeFileSync(file, bytes);
	return file;
};

const render = (ctx: Context, platform: CarouselPlatform) =>
	run(
		carouselRender.run(
			{
				post: SLUG,
				platform,
				aspect: platform === "instagram" ? "4:5" : undefined,
				force: false,
			},
			ctx,
			MODE,
		),
	);

const decide = async (
	ctx: Context,
	platform: CarouselPlatform,
	decision: "approve" | "fix" | "reject" = "approve",
	slideNotes?: string,
) =>
	run(
		carouselReview.run(
			{
				post: SLUG,
				platform,
				render: (await render(ctx, platform)).render,
				decision,
				note: undefined,
				slideNotes,
			},
			ctx,
			MODE,
		),
	);

/** A post that's only a carousel, over files given with these fields. */
const carouselOnly = async (ctx: Context, image: Record<string, unknown> = { ai: false }) => {
	await seedPost(ctx, SLUG);
	await setSlides(ctx, SLUG, slideInputs(5, { image: { file: ownPhoto(ctx), ...image } }));
};

const publish = (ctx: Context, fields: Partial<Parameters<typeof postPublish.run>[0]> = {}) =>
	postPublish.run(
		{
			post: SLUG,
			platform: "instagram",
			what: undefined,
			url: URL,
			aiLabel: undefined,
			...fields,
		},
		ctx,
		MODE,
	);

const stats = (ctx: Context, fields: Partial<Parameters<typeof postStats.run>[0]> = {}) =>
	postStats.run(
		{
			post: SLUG,
			platform: "instagram",
			what: undefined,
			readOn: undefined,
			views: undefined,
			likes: undefined,
			comments: undefined,
			shares: undefined,
			saves: undefined,
			follows: undefined,
			avgWatchSec: undefined,
			completedPct: undefined,
			stayedPct: undefined,
			...fields,
		},
		ctx,
		MODE,
	);

const report = (ctx: Context, fields: Partial<Parameters<typeof postReport.run>[0]>) =>
	postReport.run(
		{
			stage: undefined,
			day: undefined,
			since: undefined,
			experiment: undefined,
			world: undefined,
			platform: undefined,
			published: false,
			sort: undefined,
			format: undefined,
			out: undefined,
			force: false,
			...fields,
		},
		ctx,
		MODE,
	);

const show = (ctx: Context) => run(postShow.run({ post: SLUG }, ctx, MODE));

const changeTitle = (ctx: Context) =>
	run(
		slideSet.run(
			{
				post: SLUG,
				slide: 2,
				title: "Another title",
				body: undefined,
				role: undefined,
				layout: undefined,
				focus: undefined,
				image: undefined,
			},
			ctx,
			MODE,
		),
	);

const toolsOf = (steps: ReadonlyArray<{ readonly tool?: string }>) =>
	steps.flatMap((step) => step.tool ?? []);

describe("post publish on a post that's only a carousel", () => {
	it("should record the approved platform, what went up there, and reach posted", async () => {
		// GIVEN Instagram's slides approved, TikTok's only written
		const ctx = testContext();
		await carouselOnly(ctx);
		await decide(ctx, "instagram");

		// WHEN Instagram's address is recorded, without saying what it is
		const result = await run(publish(ctx));

		// THEN the record names the render that went up, and the post is posted
		const post = await postNow(ctx);
		expect(result.what).toBe("carousel");
		expect(post.published).toBeUndefined();
		expect(post.publishedCarousels).toEqual([
			{
				platform: "instagram",
				url: URL,
				at: ctx.now().toISOString(),
				render: post.carousel?.instagram?.render?.id,
				slides: 5,
				hook: "Walk before nine",
			},
		]);
		expect((await show(ctx)).stage).toBe("posted");
		expect(postPublish.render?.(result)).toContain("Carousel published on: instagram.");
	});

	it("should go to who acts next while the platform's slides aren't approved", async () => {
		// GIVEN Instagram approved, and TikTok's slides not rendered yet
		const ctx = testContext();
		await carouselOnly(ctx);
		await decide(ctx, "instagram");
		const tiktok = { platform: "tiktok" } as const;

		// WHEN TikTok is recorded before the render, before the review, after a fix request and a rejection
		const written = await runFailure(publish(ctx, tiktok));
		await render(ctx, "tiktok");
		const rendered = await runFailure(publish(ctx, tiktok));
		await decide(ctx, "tiktok", "fix", "3:too long");
		const toFix = await runFailure(publish(ctx, tiktok));
		await decide(ctx, "tiktok", "reject");
		const rejected = await runFailure(publish(ctx, tiktok));

		// THEN each is refused with that platform's own steps, and nothing is recorded
		expect(written.code).toBe("conflict");
		expect(toolsOf(written.nextSteps ?? [])).toEqual(["carousel_check", "carousel_render"]);
		expect(rendered.code).toBe("needs-approval");
		expect(rendered.fix).toContain("carousel review");
		expect(toFix.code).toBe("conflict");
		expect(toFix.fix).toContain("too long");
		expect(rejected.code).toBe("needs-approval");
		expect(toolsOf(rejected.nextSteps ?? [])).toEqual(["carousel_remove"]);
		expect((await postNow(ctx)).publishedCarousels).toBeUndefined();
	});

	it("should refuse slides changed since the approval", async () => {
		// GIVEN Instagram's slides approved, then a title changed
		const ctx = testContext();
		await carouselOnly(ctx);
		await decide(ctx, "instagram");
		await changeTitle(ctx);

		// WHEN Instagram is recorded
		const error = await runFailure(publish(ctx));

		// THEN the slides are rendered and reviewed first
		expect(error.code).toBe("conflict");
		expect(toolsOf(error.nextSteps ?? [])).toEqual(["carousel_check", "carousel_render"]);
		expect((await postNow(ctx)).publishedCarousels).toBeUndefined();
	});

	it("should correct the address whatever the slides are now, keeping the rest", async () => {
		// GIVEN a recorded carousel with its label and a reading, whose slides changed, then went
		const ctx = testContext();
		await carouselOnly(ctx, { ai: true });
		await decide(ctx, "instagram");
		await run(publish(ctx, { aiLabel: "on" }));
		await run(stats(ctx, { saves: 40 }));
		const [before] = (await postNow(ctx)).publishedCarousels ?? [];
		await changeTitle(ctx);

		// WHEN the address is corrected with no label, before and after the slides are removed
		await run(publish(ctx, { url: "https://www.instagram.com/p/y/" }));
		await run(carouselRemove.run({ post: SLUG, platform: undefined }, ctx, MODE));
		await run(publish(ctx, { url: "https://www.instagram.com/p/z/" }));

		// THEN only the address changed
		expect((await postNow(ctx)).publishedCarousels).toEqual([
			{ ...before, url: "https://www.instagram.com/p/z/" },
		]);
	});

	it("should refuse a video it doesn't have, and a platform carousels aren't for", async () => {
		// GIVEN Instagram's slides approved
		const ctx = testContext();
		await carouselOnly(ctx);
		await decide(ctx, "instagram");

		// WHEN a video, then a carousel on YouTube, is recorded
		const video = await runFailure(publish(ctx, { what: "video" }));
		const youtube = await runFailure(publish(ctx, { platform: "youtube" }));

		// THEN both are usage errors, the first with the call that works
		expect(video.code).toBe("usage");
		expect(video.nextSteps).toMatchObject([
			{ tool: "post_publish", args: { platform: "instagram", what: "carousel", url: URL } },
		]);
		expect(youtube.code).toBe("usage");
		expect(youtube.message).toContain("instagram or tiktok");
	});
});

describe("the AI label on a carousel", () => {
	it("should ask one question when nobody said whether AI made the pictures", async () => {
		// GIVEN approved slides over files nobody spoke for
		const ctx = testContext();
		await carouselOnly(ctx, {});
		await decide(ctx, "instagram");

		// WHEN it's recorded without a label, then with the user's answer
		const error = await runFailure(publish(ctx));
		const shown = await show(ctx);
		await run(publish(ctx, { aiLabel: "off" }));

		// THEN the refusal names the slides and asks once, and the steps said so before
		expect(error.code).toBe("usage");
		expect(error.message).toContain("slides 1, 2, 3, 4, 5");
		expect(error.nextSteps).toMatchObject([
			{ by: "user", note: expect.stringContaining("did AI make any of them") },
			{ tool: "post_publish", args: { what: "carousel", url: URL }, fill: ["aiLabel"] },
		]);
		expect(shown.next).toContain("if AI made any of the pictures");
		expect((await postNow(ctx)).publishedCarousels?.[0]?.aiLabel).toBe("off");
	});

	it("should need the label when the user said AI made a picture, and keep that when slides are set again", async () => {
		// GIVEN slides over a file given as AI's, set again without saying it
		const ctx = testContext();
		await carouselOnly(ctx, { ai: true });
		await setSlides(ctx, SLUG, slideInputs(5, { image: { file: ownPhoto(ctx) }, title: "Again" }));
		await decide(ctx, "instagram");

		// WHEN it's recorded without a label
		const error = await runFailure(publish(ctx));

		// THEN it's still known
		expect(error.message).toContain("AI made the picture on slides 1, 2, 3, 4, 5");
	});

	it("should recognise a Midjourney download, whatever it's given as", async () => {
		// GIVEN a file as Midjourney saves it, given as not AI's
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const file = inData(ctx, `${DOWNLOAD_AS_SEEN.name}.png`, downloadAsSeen());

		// WHEN the slides are set
		await setSlides(ctx, SLUG, slideInputs(5, { image: { file, ai: false } }));

		// THEN their picture counts as AI's
		expect((await postNow(ctx)).carousel?.slides[0]?.photo?.ai).toBe(true);
	});

	it("should refuse ai on a picture the post made itself", async () => {
		// GIVEN a post with beats
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);

		// WHEN a slide shows a beat and says ai
		// THEN it's refused
		await expect(
			setSlides(ctx, SLUG, slideInputs(5, { image: { beat: 0, ai: false } })),
		).rejects.toThrow("ai goes with file");
	});
});

describe("a post with a video and a carousel", () => {
	/** A draft the user approved, and Instagram's slides over its generated images approved too. */
	const withBoth = async (ctx: Context, { draftApproved = true } = {}) => {
		const draft = withDraft();
		await seedWithImages(ctx, SLUG, {
			...(draftApproved
				? { review: { decision: "approve", at: "2026-11-04T09:00:00.000Z", draftHash: "d1" } }
				: {}),
			...(draft.audio === undefined ? {} : { audio: draft.audio }),
		});
		await setSlides(ctx, SLUG, slideInputs());
		await decide(ctx, "instagram");
	};

	it("should ask which one went up, with only the calls the post takes", async () => {
		// GIVEN both approved, then a post whose draft still waits
		const both = testContext();
		await withBoth(both);
		const waiting = testContext();
		await withBoth(waiting, { draftApproved: false });

		// WHEN an Instagram address is recorded without saying which
		const either = await runFailure(publish(both, { aiLabel: "on" }));
		const onlySlides = await runFailure(publish(waiting, { aiLabel: "on" }));

		// THEN the user is asked, and each call given is complete
		const args = { post: SLUG, platform: "instagram", url: URL, aiLabel: "on" };
		expect(either.code).toBe("usage");
		expect(either.nextSteps).toMatchObject([
			{ by: "user" },
			{ tool: "post_publish", args: { ...args, what: "carousel" } },
			{ tool: "post_publish", args: { ...args, what: "video" }, or: true },
		]);
		expect(onlySlides.nextSteps?.map((step) => step.args?.["what"])).toEqual([
			undefined,
			"carousel",
		]);
		expect((await postNow(both)).published).toBeUndefined();
	});

	it("should ask for the label with the question, so the user is asked once", async () => {
		// GIVEN both approved, over generated images
		const ctx = testContext();
		await withBoth(ctx);

		// WHEN an address is recorded with neither answer
		const error = await runFailure(publish(ctx));

		// THEN each call says the label is still to fill in
		expect(error.nextSteps?.slice(1).map((step) => step.fill)).toEqual([["aiLabel"], ["aiLabel"]]);
	});

	it("should take watch numbers for the video's, never saving its views as the carousel's", async () => {
		// GIVEN only the carousel up on Instagram
		const ctx = testContext();
		await withBoth(ctx);
		await run(publish(ctx, { what: "carousel", aiLabel: "on" }));

		// WHEN a reel's numbers come without saying whose
		const error = await runFailure(stats(ctx, { views: 900, avgWatchSec: 4 }));

		// THEN the video is to be recorded first
		expect(error.code).toBe("conflict");
		expect(error.nextSteps).toMatchObject([{ tool: "post_publish", args: { what: "video" } }]);
		expect((await postNow(ctx)).publishedCarousels?.[0]?.stats).toBeUndefined();
	});

	it("should keep whether AI made a picture of the post's own", async () => {
		// GIVEN a beat with a generated image and its attempt in the history
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		const line: HistoryLine = {
			type: "attempt",
			id: "a1b2c3d4e5f6",
			at: "2026-11-04T09:00:00.000Z",
			job: "image",
			beat: 1,
			source: "generated",
			provider: "fake",
			model: "fake",
			file: "images/beat-01.jpg",
			hash: "h",
			inputHash: "i",
		};
		sharedHistory.lines.set(postDir(ctx, SLUG), [
			line,
			{ ...line, id: "b1b2c3d4e5f6", source: "imported" },
		]);

		// WHEN slides show the beat, the attempt and an import of the user's own
		const slides = slideInputs().map((slide, i) => ({
			...slide,
			image: [{ beat: 0 }, { attempt: "a1b2c3d4e5f6" }, { attempt: "b1b2c3d4e5f6" }][i % 3],
		}));
		await setSlides(ctx, SLUG, slides);

		// THEN each says what the post knows
		const ai = (await postNow(ctx)).carousel?.slides.map((slide) => slide.photo?.ai);
		expect(ai?.slice(0, 3)).toEqual([true, true, false]);
	});

	it("should report a posted carousel without its unposted video, with the post's spend", async () => {
		// GIVEN only the carousel up
		const ctx = testContext();
		await withBoth(ctx);
		await run(publish(ctx, { what: "carousel", aiLabel: "on" }));

		// WHEN what's published is reported
		const { rows } = await run(report(ctx, { published: true }));

		// THEN the carousel's row is alone and carries the spend
		expect(rows).toMatchObject([{ what: "carousel", attempts: 0, spentUsd: 0 }]);
	});

	it("should still ask when a slide changed between the upload and the record", async () => {
		// GIVEN both approved, then a slide changed
		const ctx = testContext();
		await withBoth(ctx);
		await changeTitle(ctx);

		// WHEN an Instagram address is recorded without saying which
		const error = await runFailure(publish(ctx, { aiLabel: "on" }));

		// THEN it isn't taken for the video's, and the carousel's way is to have it approved again
		expect(error.code).toBe("usage");
		expect(error.nextSteps?.[1]).toMatchObject({
			tool: "post_show",
			note: expect.stringContaining("its slides changed"),
		});
		expect((await postNow(ctx)).published).toBeUndefined();
	});

	it("should take the video where the slides can't be meant", async () => {
		// GIVEN both approved for Instagram, and TikTok's slides never reviewed
		const ctx = testContext();
		await withBoth(ctx);

		// WHEN YouTube and TikTok are recorded without saying which
		await run(publish(ctx, { platform: "youtube", aiLabel: "on" }));
		await run(publish(ctx, { platform: "tiktok", aiLabel: "on" }));

		// THEN both are the video's
		const post = await postNow(ctx);
		expect(post.published?.map((entry) => entry.platform)).toEqual(["youtube", "tiktok"]);
		expect(post.publishedCarousels).toBeUndefined();
	});

	it("should leave the video as it was when the carousel goes up first", async () => {
		// GIVEN both approved
		const ctx = testContext();
		await withBoth(ctx);

		// WHEN the carousel is recorded, then the video is finalized
		await run(publish(ctx, { what: "carousel", aiLabel: "on" }));
		const { stage } = await show(ctx);
		const video = inData(ctx, "final.mp4", new Uint8Array(4));
		await run(postFinalize.run({ post: SLUG, file: video }, ctx, MODE));

		// THEN the stage stayed the video's, and it went on to its end
		const post = await postNow(ctx);
		expect(post.published).toBeUndefined();
		expect(post.final).toBeDefined();
		expect(stage).toBe("approved");
	});

	it("should keep both on one platform, each with its own numbers and its own report row", async () => {
		// GIVEN both recorded on Instagram
		const ctx = testContext();
		await withBoth(ctx);
		await run(publish(ctx, { what: "video", url: `${URL}reel`, aiLabel: "on" }));
		await run(publish(ctx, { what: "carousel", aiLabel: "off" }));

		// WHEN numbers come without saying whose, then for each
		const asked = await runFailure(stats(ctx, { views: 900 }));
		const watched = await runFailure(stats(ctx, { avgWatchSec: 4 }));
		await run(stats(ctx, { what: "video", views: 900 }));
		await run(stats(ctx, { what: "carousel", views: 300 }));
		const listed = await run(
			report(ctx, { platform: "instagram", published: true, sort: "views" }),
		);

		// THEN it asked first, offering a watch number only to the video, and nothing is added up
		expect(asked.code).toBe("usage");
		expect(asked.nextSteps?.map((step) => step.args?.["what"])).toEqual([
			undefined,
			"video",
			"carousel",
		]);
		expect(watched.nextSteps?.map((step) => step.args?.["what"])).toEqual([undefined, "video"]);
		expect(listed.rows).toMatchObject([
			{ what: "video", stats: { instagram: { views: 900 } }, aiLabels: { instagram: "on" } },
			{ what: "carousel", stats: { instagram: { views: 300 } }, aiLabels: { instagram: "off" } },
		]);
		expect(listed.rows[1]?.spentUsd).toBeUndefined();
	});

	it("should hold archiving back until approved slides are recorded, and name the video in its steps", async () => {
		// GIVEN the video up, and Instagram's slides approved for Instagram alone
		const ctx = testContext();
		await withBoth(ctx);
		await run(publish(ctx, { what: "video", aiLabel: "on" }));
		await run(carouselRemove.run({ post: SLUG, platform: "tiktok" }, ctx, MODE));

		// WHEN the steps are read, before and after the carousel is recorded
		const before = await show(ctx);
		await run(publish(ctx, { what: "carousel", aiLabel: "on" }));
		const after = await show(ctx);

		// THEN archiving comes only after, and the video's steps say they're its
		const whatOf = (steps: typeof before.nextSteps, tool: string) =>
			steps.filter((step) => step.tool === tool).map((step) => step.args?.["what"]);
		expect(toolsOf(before.nextSteps)).not.toContain("post_archive");
		expect(whatOf(before.nextSteps, "post_publish")).toEqual(["video", "carousel"]);
		expect(toolsOf(after.nextSteps)).toContain("post_archive");
		expect(whatOf(after.nextSteps, "post_stats")).toEqual(["video", "carousel"]);
	});
});

describe("where a carousel ends", () => {
	it("should lead from the approval to the record, the numbers and the archive", async () => {
		// GIVEN a carousel for Instagram alone, approved
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const slides = slideInputs(5, { image: { file: ownPhoto(ctx), ai: false } });
		await setSlides(ctx, SLUG, slides, undefined, "instagram");
		const approved = await decide(ctx, "instagram");

		// WHEN each step is taken
		const recorded = await run(publish(ctx));
		await run(postArchive.run({ post: SLUG }, ctx, MODE));
		const read = await run(stats(ctx, { saves: 40, shares: 12 }));

		// THEN each answer names the next, and numbers still come once archived
		expect(approved.nextSteps).toMatchObject([
			{ by: "user", note: expect.stringContaining("post them from carousel/instagram/") },
			{ tool: "post_publish", args: { platform: "instagram", what: "carousel" } },
			{ tool: "carousel_remove", or: true },
		]);
		expect(JSON.stringify(approved.nextSteps)).not.toContain("AI label");
		expect(toolsOf(recorded.nextSteps)).toEqual(["post_stats", "post_archive"]);
		expect(read).toMatchObject({ what: "carousel", reading: { saves: 40, shares: 12 } });
	});

	/** The steps once the carousel is up on Instagram alone, in a post with audio and beats. */
	const withVideoSide = async (fields: Parameters<typeof seedPost>[2]) => {
		const ctx = testContext();
		await seedPost(ctx, SLUG, fields);
		const slides = slideInputs(5, { image: { file: ownPhoto(ctx), ai: false } });
		await setSlides(ctx, SLUG, slides, undefined, "instagram");
		await decide(ctx, "instagram");
		const before = await show(ctx);
		await run(publish(ctx, { what: "carousel" }));
		return { ctx, before, after: await show(ctx) };
	};

	it("should ask whether a video is wanted too, in a post with a script and beats but no draft", async () => {
		// GIVEN a carousel in a post with the script and beats its pictures needed, and no draft
		const { draft: _, ...noDraft } = withDraft();

		// WHEN the steps are read, before and after the carousel is recorded
		const { ctx, before, after } = await withVideoSide(noDraft);

		// THEN once it's up, the user is asked before any step towards a video, and it can end there
		expect(before.nextSteps.some((step) => step.note?.includes("a video of it too"))).toBe(false);
		expect(after.nextSteps[0]).toMatchObject({
			by: "user",
			note: expect.stringContaining("whether they want a video of it too"),
		});
		expect(toolsOf(after.nextSteps).at(-1)).toBe("post_archive");
		expect(toolsOf(after.nextSteps)).toContain("post_stats");
		// AND archiving it works
		await run(postArchive.run({ post: SLUG }, ctx, MODE));
		expect((await show(ctx)).stage).toBe("archived");
	});

	it("should go on with the video, without asking, once it has a draft", async () => {
		// GIVEN the same post with a draft
		// WHEN its carousel is recorded
		const { after } = await withVideoSide(withDraft());

		// THEN nobody is asked whether they want the video, and archiving isn't offered yet
		expect(after.nextSteps.some((step) => step.note?.includes("a video of it too"))).toBe(false);
		expect(toolsOf(after.nextSteps)).not.toContain("post_archive");
	});

	it("should offer to drop a platform nobody posts on, then end", async () => {
		// GIVEN a carousel for both platforms, up on Instagram, TikTok's never rendered
		const ctx = testContext();
		await carouselOnly(ctx);
		await decide(ctx, "instagram");
		const recorded = await run(publish(ctx));

		// WHEN TikTok is dropped
		const dropped = await run(carouselRemove.run({ post: SLUG, platform: "tiktok" }, ctx, MODE));

		// THEN dropping it was a step, and now only the end is left
		expect(recorded.nextSteps).toContainEqual(
			expect.objectContaining({
				tool: "carousel_remove",
				args: { post: SLUG, platform: "tiktok" },
			}),
		);
		expect(toolsOf(recorded.nextSteps)).not.toContain("post_archive");
		expect(toolsOf(dropped.nextSteps)).toEqual(["post_stats", "post_archive"]);
	});

	it("should let it end with the other platform's slides rejected", async () => {
		// GIVEN Instagram up, and TikTok's slides rejected
		const ctx = testContext();
		await carouselOnly(ctx);
		await decide(ctx, "instagram");
		await run(publish(ctx));

		// WHEN the user rejects TikTok's
		const result = await decide(ctx, "tiktok", "reject");

		// THEN they're asked about it, and archiving is there
		expect(result.nextSteps[0]?.note).toContain("rework it");
		expect(toolsOf(result.nextSteps)).toEqual(["carousel_remove", "post_stats", "post_archive"]);
	});

	it("should stay posted with its numbers once the slides are removed", async () => {
		// GIVEN a recorded carousel
		const ctx = testContext();
		await carouselOnly(ctx);
		await decide(ctx, "instagram");
		await run(publish(ctx));

		// WHEN all its slides are removed
		await run(carouselRemove.run({ post: SLUG, platform: undefined }, ctx, MODE));
		const shown = await show(ctx);

		// THEN nothing leads back to a video
		expect(shown.stage).toBe("posted");
		expect(toolsOf(shown.nextSteps)).toEqual(["post_stats", "post_archive"]);
		expect(postShow.render?.(shown)).toContain("the slides were removed since");
	});

	it("should say the slides changed since, and not ask for another review of them", async () => {
		// GIVEN a carousel up on Instagram, then a slide changed and both platforms rendered
		const ctx = testContext();
		await carouselOnly(ctx);
		await decide(ctx, "instagram");
		await run(publish(ctx));
		const before = postShow.render?.(await show(ctx));
		await changeTitle(ctx);
		await render(ctx, "instagram");
		await render(ctx, "tiktok");

		// WHEN the post is shown, and the page lists what waits
		const shown = await show(ctx);
		const inbox = await run(readInbox(ctx, [SLUG]));

		// THEN only TikTok's slides wait
		expect(before).toContain(`carousel published on instagram: ${URL}\n`);
		expect(postShow.render?.(shown)).toContain("the slides changed since");
		expect(inbox.entries).toMatchObject([{ kind: "carousel", platform: "tiktok" }]);
	});

	it("should lead numbers said to be a video's to the carousel, when that's all there is", async () => {
		// GIVEN a carousel up on Instagram
		const ctx = testContext();
		await carouselOnly(ctx);
		await decide(ctx, "instagram");
		await run(publish(ctx));

		// WHEN numbers come for a video there, then on TikTok
		const up = await runFailure(stats(ctx, { what: "video", views: 9 }));
		const notUp = await runFailure(stats(ctx, { what: "video", platform: "tiktok", views: 9 }));

		// THEN neither sends the agent to record a video
		expect(up.nextSteps).toMatchObject([
			{ tool: "post_stats", args: { what: "carousel", views: 9 } },
		]);
		expect(notUp.nextSteps).toMatchObject([{ tool: "post_show" }]);
	});

	it("should refuse watch numbers, which no platform shows for a carousel", async () => {
		// GIVEN a recorded carousel
		const ctx = testContext();
		await carouselOnly(ctx);
		await decide(ctx, "instagram");
		await run(publish(ctx));

		// WHEN a watch number comes with a count
		const error = await runFailure(stats(ctx, { views: 10, completedPct: 60 }));

		// THEN nothing is recorded, and it names what a carousel takes
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("saves");
		expect((await postNow(ctx)).publishedCarousels?.[0]?.stats).toBeUndefined();
	});

	it("should record nothing when a slide changes while it's being recorded", async () => {
		// GIVEN approved slides, one of which changes as the post's lock is taken
		const ctx = testContext();
		await carouselOnly(ctx);
		await decide(ctx, "instagram");
		let changed = false;
		const racing: Context = {
			...ctx,
			machineId: () => {
				if (!changed) {
					changed = true;
					handEdit(ctx, SLUG, (json) =>
						JSON.parse(JSON.stringify(json).replaceAll("Walk before nine", "Walk at ten")),
					);
				}
				return ctx.machineId();
			},
		};

		// WHEN it's recorded
		const error = await runFailure(publish(racing));

		// THEN the change is seen under the lock
		expect(error.message).toContain("changed while post publish ran");
		expect((await postNow(ctx)).publishedCarousels).toBeUndefined();
	});
});
