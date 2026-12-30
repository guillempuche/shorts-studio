import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { join, sep } from "node:path";
import { reportOf, type ShortsError } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { postDir, updatePost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { carouselNow, seedWithImages, setSlides, slideInputs } from "../test/carousel.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { fakeLayoutDrawer } from "../test/fonts.ts";
import { carouselRender } from "./carousel-render.ts";

const SLUG = "2026-11-04-walk";
const MODE = { dryRun: false, confirmed: true } as const;

const renderTiktok = (ctx: Context, force = false, ports = fakePorts()) =>
	run(
		carouselRender.run({ post: SLUG, platform: "tiktok", aspect: undefined, force }, ctx, MODE),
		ports,
	);

const renderFailure = (
	ctx: Context,
	input: { platform: "tiktok" | "instagram"; aspect?: "4:5" | "3:4"; force?: boolean },
	ports = fakePorts(),
) =>
	runFailure(
		carouselRender.run(
			{ post: SLUG, platform: input.platform, aspect: input.aspect, force: input.force ?? false },
			ctx,
			MODE,
		),
		ports,
	) as Promise<ShortsError>;

const tiktokDir = (ctx: Context) => join(postDir(ctx, SLUG), "carousel", "tiktok");

/** The files in `dir` and below, sorted. */
const filesIn = (dir: string): ReadonlyArray<string> =>
	(readdirSync(dir, { recursive: true }) as Array<string>)
		.map((name) => name.split(sep).join("/"))
		.sort();

/** Records the user's decision on the platform's current render, as `carousel review` does. */
const decide = (
	ctx: Context,
	decision: "approve" | "fix" | "reject",
	platform: "tiktok" | "instagram" = "tiktok",
) =>
	Effect.runPromise(
		updatePost(ctx, SLUG, "test", (post) => {
			const carousel = post.carousel;
			const render = carousel?.[platform]?.render;
			if (carousel === undefined || render === undefined) throw new Error("nothing rendered");
			return Effect.succeed({
				...post,
				carousel: {
					...carousel,
					[platform]: {
						render,
						review: { decision, at: "2026-11-04T20:00:00.000Z", render: render.id },
					},
				},
			});
		}),
	);

describe("carousel render", () => {
	it("should write the slides, their clean crops and slides.md, and ask the user to review that render", async () => {
		// GIVEN five slides, the second with a body
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		const given = slideInputs();
		given[1] = { ...given[1], body: "Twenty minutes of daylight." } as never;
		await setSlides(ctx, SLUG, given);

		// WHEN TikTok's slides are rendered
		const result = await renderTiktok(ctx);

		// THEN carousel/tiktok/ holds five slides, five clean crops and the text
		expect(filesIn(tiktokDir(ctx))).toEqual([
			"clean",
			...["01", "02", "03", "04", "05"].map((n) => `clean/slide-${n}.png`),
			"slide-01.png",
			"slide-02.png",
			"slide-03.png",
			"slide-04.png",
			"slide-05.png",
			"slides.md",
		]);
		expect(readFileSync(join(tiktokDir(ctx), "slides.md"), "utf8")).toContain(
			"## Slide 2 (point)\n\nWalk before nine\n\nTwenty minutes of daylight.",
		);
		// AND the render is recorded, and the user's review step names it
		expect(result).toMatchObject({ size: "1080×1920", status: "rendered", skipped: false });
		const review = result.nextSteps.find((step) => step.by === "user");
		expect(review?.cli).toBe(
			`shorts-studio carousel review --post ${SLUG} --platform tiktok --render ${result.render} --decision <decision>`,
		);
	});

	it("should leave exactly 6 slides after cutting 10 to 6", async () => {
		// GIVEN ten slides rendered for TikTok
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs(10));
		await renderTiktok(ctx);

		// WHEN the carousel is cut to six and rendered again
		await setSlides(ctx, SLUG, slideInputs(6, { title: "Light before coffee" }));
		await renderTiktok(ctx);

		// THEN the folder holds exactly six slides and six clean crops, and no temporary folder is left
		const files = filesIn(tiktokDir(ctx));
		expect(files.filter((f) => /^slide-\d+\.png$/u.test(f))).toHaveLength(6);
		expect(files.filter((f) => f.startsWith("clean/"))).toHaveLength(6);
		expect(readdirSync(join(postDir(ctx, SLUG), "carousel"))).toEqual(["tiktok"]);
	});

	it("should find slides with a link up to date right after rendering them", async () => {
		// GIVEN TikTok's slides rendered, each title a link wider than its box
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs(5, { title: "https://example.com/morning-walks" }));
		await renderTiktok(ctx);

		// WHEN they're rendered again
		const again = await renderTiktok(ctx);

		// THEN the look the render recorded is the one the slides have now
		expect(again.skipped).toBe(true);
	});

	it("should skip slides already up to date", async () => {
		// GIVEN TikTok's slides rendered
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		const first = await renderTiktok(ctx);

		// WHEN they're rendered again with nothing changed
		const second = await renderTiktok(ctx);

		// THEN nothing is drawn and the render is the same
		expect(second).toMatchObject({ skipped: true, lookChanged: false, render: first.render });
	});

	it("should draw again a slide edited on disk, which carousel review would refuse", async () => {
		// GIVEN TikTok's slides rendered, then slide 2 saved over in an editor
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		const first = await renderTiktok(ctx);
		writeFileSync(join(tiktokDir(ctx), "slide-02.png"), "edited in another app");

		// WHEN they're rendered again with nothing else changed
		const second = await renderTiktok(ctx);

		// THEN they're drawn again, so the picture on disk is the one the render records
		expect(second.skipped).toBe(false);
		expect(second.render).toBe(first.render);
		expect(readFileSync(join(tiktokDir(ctx), "slide-02.png"), "utf8")).not.toBe(
			"edited in another app",
		);
	});

	it("should refuse to render over a file the user put in the folder, and a folder that's a link", async () => {
		// GIVEN TikTok's slides rendered, then the user's edited slide saved beside them
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		await renderTiktok(ctx);
		writeFileSync(join(tiktokDir(ctx), "slide-02-edited.png"), "mine");
		await setSlides(ctx, SLUG, slideInputs(5, { title: "Light before coffee" }));

		// WHEN they're rendered again
		const stray = await renderFailure(ctx, { platform: "tiktok" });

		// THEN nothing is rendered and the user's file is still there
		expect(stray.code).toBe("conflict");
		expect(stray.message).toContain("slide-02-edited.png");
		expect(existsSync(join(tiktokDir(ctx), "slide-02-edited.png"))).toBe(true);

		// GIVEN instead the Instagram folder is a link to elsewhere
		const elsewhere = join(ctx.paths.data, "elsewhere");
		mkdirSync(elsewhere, { recursive: true });
		symlinkSync(elsewhere, join(postDir(ctx, SLUG), "carousel", "instagram"));

		// WHEN Instagram's slides are rendered
		const linked = await renderFailure(ctx, { platform: "instagram", aspect: "4:5" });

		// THEN nothing is rendered there
		expect(linked.code).toBe("conflict");
		expect(linked.message).toContain("is a link to somewhere else");
	});

	it("should finish a swap a crash cut short, before rendering", async () => {
		// GIVEN the last render set aside and no tiktok/ folder, as a crash between the two renames leaves it
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		const aside = join(postDir(ctx, SLUG), "carousel", ".tiktok-old-999");
		mkdirSync(aside, { recursive: true });
		writeFileSync(join(aside, "slide-01.png"), "old");
		mkdirSync(join(postDir(ctx, SLUG), "carousel", ".tiktok-new-998"));

		// WHEN TikTok's slides are rendered
		await renderTiktok(ctx);

		// THEN the new slides are in place and no leftover folder remains
		expect(readdirSync(join(postDir(ctx, SLUG), "carousel"))).toEqual(["tiktok"]);
		expect(filesIn(tiktokDir(ctx))).toContain("slide-05.png");
	});

	it("should keep the last slides when drawing fails, and leave no temporary folder", async () => {
		// GIVEN TikTok's slides rendered, then changed
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		await renderTiktok(ctx);
		const before = readFileSync(join(tiktokDir(ctx), "slide-01.png"));
		await setSlides(ctx, SLUG, slideInputs(5, { title: "Light before coffee" }));

		// WHEN rendering again on a machine where the drawer fails
		const error = await renderFailure(
			ctx,
			{ platform: "tiktok" },
			fakePorts({ layoutDrawer: fakeLayoutDrawer({ unavailable: true }) }),
		);

		// THEN the old slides are untouched and nothing else is left
		expect(error.code).toBe("missing-tool");
		expect(readFileSync(join(tiktokDir(ctx), "slide-01.png"))).toEqual(before);
		expect(readdirSync(join(postDir(ctx, SLUG), "carousel"))).toEqual(["tiktok"]);
	});

	it("should refuse slides with problems, naming them", async () => {
		// GIVEN slides whose picture was deleted
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		rmSync(join(postDir(ctx, SLUG), "images", "slide-i0.jpg"));

		// WHEN they're rendered
		const error = await renderFailure(ctx, { platform: "tiktok" });

		// THEN nothing is drawn and every slide's picture is named
		expect(error.code).toBe("problems");
		expect(error.message).toContain("slide 5, image: images/slide-i0.jpg is missing");
		expect(existsSync(tiktokDir(ctx))).toBe(false);
	});

	it("should keep approved slides when only the look changed, unless forced", async () => {
		// GIVEN TikTok's slides approved
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		const first = await renderTiktok(ctx);
		await decide(ctx, "approve");

		// WHEN the brand's accent changes and they're rendered, then forced
		const newLook = { ...ctx, brand: { look: { colours: { text: "#ff0000" } } } };
		const kept = await renderTiktok(newLook);
		const forced = await renderTiktok(newLook, true);

		// THEN the approval stands until forced, which draws a render that needs a new review
		expect(kept).toMatchObject({
			skipped: true,
			lookChanged: true,
			status: "approved",
			render: first.render,
		});
		expect(forced).toMatchObject({ skipped: false, status: "rendered" });
	});

	it("should keep approved slides whose link would now take too many lines", async () => {
		// GIVEN TikTok's slides approved, one title a link, drawn when nothing counted its lines
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		const given = slideInputs(5, { title: "https://example.com/morning-walks" });
		// AND one title a word that has to be cut
		given[1] = { ...given[1], title: "w".repeat(30) } as never;
		await setSlides(ctx, SLUG, given);
		const first = await renderTiktok(ctx);
		await decide(ctx, "approve");

		// WHEN they're rendered with a look in which the link no longer fits
		const newLook = { ...ctx, brand: { look: { textSize: 160 } } };
		const kept = await renderTiktok(newLook);
		const forced = await renderFailure(newLook, { platform: "tiktok", force: true });

		// THEN they're kept, with no advice that would undo the approval, and only a forced render refuses
		expect(first.warnings.some(({ what }) => what.includes("cut"))).toBe(true);
		expect(kept).toMatchObject({
			skipped: true,
			status: "approved",
			render: first.render,
			warnings: [],
		});
		expect(forced.code).toBe("problems");
		// AND the first render, not reviewed yet, starts with its cut word, and the kept one doesn't
		expect(first.nextSteps[0]).toMatchObject({ tool: "slide_set", args: { slide: 2 } });
		expect(kept.nextSteps.some(({ tool }) => tool === "slide_set")).toBe(false);
		// AND the refusal ends with the render it refused
		expect(reportOf(forced).nextSteps?.at(-1)).toMatchObject({
			tool: "carousel_render",
			args: { platform: "tiktok", force: true },
		});
	});

	it("should render again for a new look before the review and after a fix request", async () => {
		// GIVEN TikTok's slides with a fix requested
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		await renderTiktok(ctx);
		await decide(ctx, "fix");

		// WHEN only the look changed
		const result = await renderTiktok({ ...ctx, brand: { look: { textSize: 90 } } });

		// THEN they're drawn again: the look may be the fix
		expect(result.skipped).toBe(false);
	});

	it("should need force to replace approved 4:5 Instagram slides with 3:4", async () => {
		// GIVEN Instagram's slides approved at 4:5
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		await run(
			carouselRender.run(
				{ post: SLUG, platform: "instagram", aspect: "4:5", force: false },
				ctx,
				MODE,
			),
		);
		await decide(ctx, "approve", "instagram");

		// WHEN they're rendered at 3:4
		const error = await renderFailure(ctx, { platform: "instagram", aspect: "3:4" });

		// THEN nothing is rendered without force
		expect(error.code).toBe("conflict");
		expect((await carouselNow(ctx, SLUG))?.instagram?.render?.height).toBe(1350);
	});

	it("should refuse a platform the carousel isn't for", async () => {
		// GIVEN a carousel for Instagram only
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs(), fakePorts(), "instagram");

		// WHEN TikTok's slides are rendered
		const error = await renderFailure(ctx, { platform: "tiktok" });

		// THEN it says which platforms it's for
		expect(error.code).toBe("usage");
		expect(error.message).toContain("isn't for tiktok: it's for instagram");
	});
});
