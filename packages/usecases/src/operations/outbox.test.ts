import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@shorts-studio/manifest";
import { postDir, readPost, updatePost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { carouselInputHash } from "../carousel-checks.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { type FakeOutbox, fakeOutbox } from "../test/outbox.ts";
import { seedUpToDate, withDraft } from "../test/posts.ts";
import { carouselRemove } from "./carousel.ts";
import { copySet } from "./copy.ts";
import { draftRender } from "./draft.ts";
import { postArchive } from "./lifecycle.ts";
import { outboxSync } from "./outbox.ts";
import { postFinalize } from "./post-publish.ts";
import { postReview } from "./post-review.ts";

const SLUG = "2026-12-06-walk";
const MODE = { dryRun: false, confirmed: true } as const;
const ROOT = "/synced/outbox";
const REVIEW = `review/${SLUG}`;
const READY = `ready/${SLUG}`;

/** A context whose outbox folder is set and exists, and ports with that outbox. */
const withOutbox = (): {
	ctx: Context;
	outbox: FakeOutbox;
	ports: ReturnType<typeof fakePorts>;
} => {
	const ctx = testContext({ config: { outbox: { dir: ROOT } } });
	const outbox = fakeOutbox();
	outbox.addRoot(ROOT);
	return { ctx, outbox, ports: fakePorts({ outbox }) };
};

/** A post whose draft is rendered from its parts as they are, its file holding `content`. */
const renderedDraft = async (ctx: Context, content = "draft v1") => {
	await seedUpToDate(ctx, SLUG, withDraft());
	writeFileSync(join(postDir(ctx, SLUG), "draft.mp4"), content);
};

const review = (ctx: Context, decision: "approve" | "fix" | "reject") =>
	postReview.run(
		{
			post: SLUG,
			decision,
			note: undefined,
			beatNotes: undefined,
			animate: undefined,
			noteAt: undefined,
		},
		ctx,
		MODE,
	);

const setCopy = (ctx: Context, description: string) =>
	copySet.run(
		{
			post: SLUG,
			copy: undefined,
			from: undefined,
			platform: "tiktok",
			hook: undefined,
			title: undefined,
			description,
			hashtags: undefined,
			cta: undefined,
		},
		ctx,
		MODE,
	);

/** A carousel-only post whose TikTok slides are approved, its slide file there, and Instagram's not. */
const seedApprovedCarousel = async (ctx: Context) => {
	const slides = [{ role: "hook" as const, title: "Walk before nine", layout: "text-only" }];
	const size = { width: 1080, height: 1920 };
	const render = (platform: string) => ({
		id: `r-${platform}`,
		...size,
		inputHash: carouselInputHash(slides, size),
		look: "l",
		slides: [{ file: `carousel/${platform}/slide-01.png`, hash: `s-${platform}` }],
		at: "2026-12-06T10:00:00.000Z",
	});
	await seedUpToDate(ctx, SLUG, {
		carousel: {
			platforms: ["tiktok", "instagram"],
			slides,
			tiktok: {
				render: render("tiktok"),
				review: { decision: "approve", at: "2026-12-06T20:00:00.000Z", render: "r-tiktok" },
			},
			instagram: { render: render("instagram") },
		},
	});
	mkdirSync(join(postDir(ctx, SLUG), "carousel/tiktok"), { recursive: true });
	writeFileSync(join(postDir(ctx, SLUG), "carousel/tiktok/slide-01.png"), "slide");
};

const names = (outbox: FakeOutbox, folder: string) => [...outbox.filesIn(ROOT, folder).keys()];

describe("the outbox, as commands change a post", () => {
	it("should copy nothing anywhere while no outbox folder is set", async () => {
		// GIVEN a post with a draft, and no outbox.dir
		const ctx = testContext();
		const outbox = fakeOutbox();
		outbox.addRoot(ROOT);
		await renderedDraft(ctx);

		// WHEN the draft is rendered
		const result = await run(
			draftRender.run({ post: SLUG, force: false }, ctx, MODE),
			fakePorts({ outbox }),
		);

		// THEN nothing is copied, and there's nothing to warn about
		expect(names(outbox, REVIEW)).toEqual([]);
		expect(result.outboxWarning).toBeUndefined();
	});

	it("should put a draft waiting for review in review/, also when the render is skipped", async () => {
		// GIVEN a post whose draft is up to date and not reviewed
		const { ctx, outbox, ports } = withOutbox();
		await renderedDraft(ctx);

		// WHEN draft render finds nothing to do
		const result = await run(draftRender.run({ post: SLUG, force: false }, ctx, MODE), ports);

		// THEN the draft is in review/ all the same
		expect(result.skipped).toBe(true);
		expect(outbox.filesIn(ROOT, REVIEW)).toEqual(new Map([["draft.mp4", "draft v1"]]));
	});

	it("should move an approved draft from review/ to ready/, with its copy", async () => {
		// GIVEN a draft in review/, and the post's copy
		const { ctx, outbox, ports } = withOutbox();
		await renderedDraft(ctx);
		await run(setCopy(ctx, "Walk before nine"), ports);
		await run(draftRender.run({ post: SLUG, force: false }, ctx, MODE), ports);

		// WHEN the user approves it
		await run(review(ctx, "approve"), ports);

		// THEN review/ is gone, and ready/ holds the video and the copy
		expect(names(outbox, REVIEW)).toEqual([]);
		expect(outbox.filesIn(ROOT, READY).get("video.mp4")).toBe("draft v1");
		expect(outbox.filesIn(ROOT, READY).get("copy.md")).toContain("Walk before nine");
	});

	it("should take the draft out of review/ when the user asks for fixes, with nothing ready", async () => {
		// GIVEN a draft in review/
		const { ctx, outbox, ports } = withOutbox();
		await renderedDraft(ctx);
		await run(draftRender.run({ post: SLUG, force: false }, ctx, MODE), ports);

		// WHEN the user asks for fixes
		await run(review(ctx, "fix"), ports);

		// THEN both folders are gone
		expect(names(outbox, REVIEW)).toEqual([]);
		expect(names(outbox, READY)).toEqual([]);
	});

	it("should refresh ready/'s copy when copy set changes it", async () => {
		// GIVEN an approved post in ready/ with its copy
		const { ctx, outbox, ports } = withOutbox();
		await renderedDraft(ctx);
		await run(setCopy(ctx, "First words"), ports);
		await run(review(ctx, "approve"), ports);

		// WHEN its copy changes
		await run(setCopy(ctx, "Better words"), ports);

		// THEN ready/ has the new copy
		expect(outbox.filesIn(ROOT, READY).get("copy.md")).toContain("Better words");
	});

	it("should put the final video in ready/ in place of the draft", async () => {
		// GIVEN an approved post in ready/, and a video exported from CapCut
		const { ctx, outbox, ports } = withOutbox();
		await renderedDraft(ctx);
		await run(review(ctx, "approve"), ports);
		mkdirSync(ctx.paths.data, { recursive: true });
		const exported = join(ctx.paths.data, "export.mov");
		writeFileSync(exported, "final cut");

		// WHEN it's recorded as the final video
		await run(postFinalize.run({ post: SLUG, file: exported }, ctx, MODE), ports);

		// THEN ready/ holds it as video.mov, and the draft's copy is gone
		expect(outbox.filesIn(ROOT, READY)).toEqual(new Map([["video.mov", "final cut"]]));
	});

	it("should empty the post's folders when it's archived", async () => {
		// GIVEN an approved post in ready/
		const { ctx, outbox, ports } = withOutbox();
		await renderedDraft(ctx);
		await run(review(ctx, "approve"), ports);

		// WHEN it's archived
		await run(postArchive.run({ post: SLUG }, ctx, MODE), ports);

		// THEN ready/ is gone
		expect(names(outbox, READY)).toEqual([]);
	});

	it("should still record the review when the copy fails, and say how to try again", async () => {
		// GIVEN an outbox folder that isn't there
		const ctx = testContext({ config: { outbox: { dir: ROOT } } });
		await renderedDraft(ctx);

		// WHEN the user approves the draft
		const result = await run(review(ctx, "approve"), fakePorts({ outbox: fakeOutbox() }));

		// THEN the review is recorded
		expect(result.stage).toBe("approved");
		// AND the result warns, naming the folder and the command that copies again
		expect(result.outboxWarning).toContain(ROOT);
		expect(result.outboxWarning).toContain(`outbox sync --post ${SLUG}`);
	});

	it("should warn, copying nothing, when the outbox folder isn't an absolute path", async () => {
		// GIVEN outbox.dir written with a ~
		const ctx = testContext({ config: { outbox: { dir: "~/Dropbox/outbox" } } });
		await renderedDraft(ctx);

		// WHEN the draft is rendered
		const result = await run(draftRender.run({ post: SLUG, force: false }, ctx, MODE));

		// THEN the command works, and warns about the setting
		expect(result.skipped).toBe(true);
		expect(result.outboxWarning).toContain("isn't an absolute path");
	});
});

describe("outbox sync", () => {
	it("should fail when no outbox folder is set, saying how to set one", async () => {
		// GIVEN a post, and no outbox.dir
		const ctx = testContext();
		await renderedDraft(ctx);

		// WHEN its outbox is synced
		const error = await runFailure(outboxSync.run({ post: SLUG }, ctx, MODE));

		// THEN it fails, naming the setting and its variable
		expect(error.code).toBe("failed");
		expect(error.fix).toContain("outbox.dir");
		expect(error.fix).toContain("SHORTS_OUTBOX_DIR");
	});

	it("should fill the outbox for a post made before the setting, listing what each folder holds", async () => {
		// GIVEN an approved post that has never been copied
		const { ctx, outbox, ports } = withOutbox();
		await renderedDraft(ctx);
		await run(review(ctx, "approve"));

		// WHEN its outbox is synced
		const result = await run(outboxSync.run({ post: SLUG }, ctx, MODE), ports);

		// THEN ready/ holds its video, and the result lists it
		expect(names(outbox, READY)).toEqual(["video.mp4"]);
		expect(result.folders).toEqual([{ dir: join(ROOT, READY), files: ["video.mp4"] }]);
	});

	it("should put an approved carousel's slides in ready/, and none that wait for review", async () => {
		// GIVEN a carousel-only post whose TikTok slides are approved and Instagram's aren't
		const { ctx, outbox, ports } = withOutbox();
		await seedApprovedCarousel(ctx);

		// WHEN its outbox is synced
		await run(outboxSync.run({ post: SLUG }, ctx, MODE), ports);

		// THEN ready/ holds the approved platform's slide only
		expect(names(outbox, READY)).toEqual(["carousel-tiktok/slide-01.png"]);
	});

	it("should take a removed carousel's slides out of ready/", async () => {
		// GIVEN approved TikTok slides in ready/
		const { ctx, outbox, ports } = withOutbox();
		await seedApprovedCarousel(ctx);
		await run(outboxSync.run({ post: SLUG }, ctx, MODE), ports);

		// WHEN the carousel is removed
		await run(carouselRemove.run({ post: SLUG, platform: "tiktok" }, ctx, MODE), ports);

		// THEN ready/ is gone
		expect(names(outbox, READY)).toEqual([]);
	});

	it("should copy only once the render lock is released, so a long copy holds up no render", async () => {
		// GIVEN an outbox that notes whether the post's render lock is held while it copies
		const { ctx } = withOutbox();
		const outbox = fakeOutbox();
		outbox.addRoot(ROOT);
		const heldWhileCopying: Array<boolean> = [];
		const watching = {
			...outbox,
			mirror: (...args: Parameters<typeof outbox.mirror>) => {
				heldWhileCopying.push(existsSync(join(postDir(ctx, SLUG), "render.lock")));
				return outbox.mirror(...args);
			},
		};
		await renderedDraft(ctx);

		// WHEN the draft is rendered
		await run(
			draftRender.run({ post: SLUG, force: true }, ctx, MODE),
			fakePorts({ outbox: watching }),
		);

		// THEN it copied, and never under the render lock
		expect(heldWhileCopying.length).toBeGreaterThan(0);
		expect(heldWhileCopying).not.toContain(true);
	});

	it("should remove an archived post's copies", async () => {
		// GIVEN an approved post in ready/, archived since without the outbox in step
		const { ctx, outbox, ports } = withOutbox();
		await renderedDraft(ctx);
		await run(review(ctx, "approve"), ports);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({ ...post, archivedAt: "2026-12-08T09:00:00.000Z" }),
			),
		);

		// WHEN its outbox is synced
		const result = await run(outboxSync.run({ post: SLUG }, ctx, MODE), ports);

		// THEN nothing is left, and the post is still archived
		expect(names(outbox, READY)).toEqual([]);
		expect(result.folders).toEqual([]);
		expect((await Effect.runPromise(readPost(ctx, SLUG))).archivedAt).toBeDefined();
	});
});
