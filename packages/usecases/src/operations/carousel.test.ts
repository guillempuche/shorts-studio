import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mapBeats } from "@shorts-studio/domain/post";
import { fail, reportOf, type ShortsError } from "@shorts-studio/kernel";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import {
	carouselNow,
	placeInPost,
	seedWithImages,
	setSlides,
	slideInputs,
} from "../test/carousel.ts";
import { beatClip, fakeClipTools, fakeFrame } from "../test/clip-tools.ts";
import { testContext } from "../test/context.ts";
import { fakePng, fakePorts, run, runFailure } from "../test/fakes.ts";
import { fakeLayoutDrawer } from "../test/fonts.ts";
import { seedPost } from "../test/posts.ts";
import { carouselCheck, carouselRemove, carouselSet, slideSet } from "./carousel.ts";

const SLUG = "2026-11-04-walk";
const MODE = { dryRun: false, confirmed: true } as const;

const setSlidesFailure = (ctx: Context, given: ReadonlyArray<Record<string, unknown>>) =>
	runFailure(
		carouselSet.run(
			{ post: SLUG, slides: given as never, from: undefined, platforms: undefined },
			ctx,
			MODE,
		),
	) as Promise<ShortsError>;

describe("carousel set", () => {
	it("should save five slides with their own copy of beat 0's image, for both platforms", async () => {
		// GIVEN a post whose beat 0 has an image
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);

		// WHEN the agent sets five slides over it
		const result = await setSlides(ctx, SLUG, slideInputs());

		// THEN they're saved for both platforms, each with an upright copy named by its source
		expect(result).toMatchObject({ slides: 5, platforms: ["instagram", "tiktok"] });
		const carousel = await carouselNow(ctx, SLUG);
		const photo = carousel?.slides[0]?.photo;
		expect(photo).toMatchObject({
			source: "beat",
			beat: 0,
			sourceHash: "i0",
			width: 1344,
			height: 2400,
		});
		expect(photo?.file).toBe("images/slide-i0.jpg");
		expect(readFileSync(join(postDir(ctx, SLUG), photo?.file ?? ""), "utf8")).toBe(
			"beat 0's image",
		);
		// AND the next step checks the carousel
		expect(result.nextSteps.map((s) => s.tool)).toContain("carousel_check");
	});

	it("should copy a picture once however many slides use it", async () => {
		// GIVEN a post with an image
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		const clipTools = fakeClipTools();

		// WHEN five slides use it, and the slides are set twice
		await setSlides(ctx, SLUG, slideInputs(), fakePorts({ clipTools }));
		await setSlides(ctx, SLUG, slideInputs(), fakePorts({ clipTools }));

		// THEN it was copied once
		expect(clipTools.photos).toHaveLength(1);
		expect(clipTools.photos[0]).toMatch(/^slide-i0\.[0-9a-f]{8}\.tmp\.jpg$/u);
	});

	it("should name every slide that breaks a rule, and save nothing", async () => {
		// GIVEN four slides, the third with a twelve-word title and the second with an image on text-only
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		const four = slideInputs(4);
		four[2] = {
			...four[2],
			title: "one two three four five six seven eight nine ten eleven twelve",
		} as never;
		four[1] = { ...four[1], layout: "text-only" } as never;

		// WHEN they're set
		const error = await setSlidesFailure(ctx, four);

		// THEN it's a usage error naming each one, and the post has no carousel
		expect(error.code).toBe("usage");
		expect(error.message).toContain("carousel: has 4 slides; a carousel has 5 to 10");
		expect(error.message).toContain("slide 2, image");
		expect(error.message).toContain("slide 3, title: has 12 words, more than 8");
		expect(await carouselNow(ctx, SLUG)).toBeUndefined();
	});

	it("should refuse an unknown beat, two sources at once, and an unknown attempt, naming each slide", async () => {
		// GIVEN slides asking for beat 7 of two, beat 0 and a file at once, and an attempt not in the history
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		const given = slideInputs();
		given[1] = { ...given[1], image: { beat: 7 } } as never;
		given[2] = { ...given[2], image: { beat: 0, file: "x.jpg" } } as never;
		given[3] = { ...given[3], image: { attempt: "0123456789ab" } } as never;

		// WHEN they're set
		const error = await setSlidesFailure(ctx, given);

		// THEN every bad image is named by its slide, and nothing is saved
		expect(error.code).toBe("usage");
		expect(error.message).toContain("slide 2, image: there's no beat 7");
		expect(error.message).toContain(
			"slide 3, image: an image needs exactly one of beat, attempt or file",
		);
		expect(error.message).toContain("slide 4, image: there's no image attempt 0123456789ab");
		expect(await carouselNow(ctx, SLUG)).toBeUndefined();
	});

	it("should take a clip beat's middle frame with the clip's focus, and keep at for its moment", async () => {
		// GIVEN beat 0 from 0 to 2 s showing a clip of 90 frames focused on the left
		const ctx = testContext();
		const clip = beatClip({ focus: { x: 0.2, y: 0.5 } });
		await seedWithImages(ctx, SLUG, {
			beats: {
				inputHash: "b",
				items: [
					{ index: 0, start: 0, end: 2, text: "one", clip },
					{ index: 1, start: 2, end: 4, text: "two" },
				],
			},
		});
		placeInPost(ctx, SLUG, clip.file, "the clip");
		const given = slideInputs(5, { image: { beat: 0 } });
		given[1] = { ...given[1], image: { beat: 0, at: 1.5 } } as never;

		// WHEN the slides are set
		await setSlides(ctx, SLUG, given);

		// THEN slide 1 shows frame 30 (the middle) and slide 2 frame 45 (1.5 s), cropped where the clip is
		const carousel = await carouselNow(ctx, SLUG);
		expect(carousel?.slides[0]?.photo).toMatchObject({ source: "clip", beat: 0, frame: 30 });
		expect(carousel?.slides[0]?.focus).toEqual({ x: 0.2, y: 0.5 });
		expect(carousel?.slides[1]?.photo?.frame).toBe(45);
		const frameFile = join(postDir(ctx, SLUG), carousel?.slides[1]?.photo?.file ?? "");
		expect(readFileSync(frameFile, "utf8")).toBe(
			fakeFrame(join(postDir(ctx, SLUG), clip.file), 45),
		);
	});

	it("should copy a file of the user's own in, and refuse one that isn't a picture", async () => {
		// GIVEN a carousel-only post, a PNG of the user's and a text file named .jpg
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const own = join(ctx.paths.data, "own.png");
		const fake = join(ctx.paths.data, "fake.jpg");
		mkdirSync(ctx.paths.data, { recursive: true });
		writeFileSync(own, fakePng("mine"));
		writeFileSync(fake, "not a picture");

		// WHEN slides use each
		const good = await setSlides(ctx, SLUG, slideInputs(5, { image: { file: own } }));
		const bad = await setSlidesFailure(ctx, slideInputs(5, { image: { file: fake } }));

		// THEN the PNG is copied in as a PNG and the post gets only carousel steps; the text file is refused
		const photo = (await carouselNow(ctx, SLUG))?.slides[0]?.photo;
		expect(photo).toMatchObject({ source: "file" });
		expect(photo?.file).toMatch(/^images\/slide-[0-9a-f]{12}\.png$/u);
		expect(
			good.nextSteps.every((s) => s.tool === undefined || s.tool.startsWith("carousel_")),
		).toBe(true);
		expect(bad.code).toBe("usage");
		expect(bad.message).toContain("isn't a JPEG, PNG or WebP picture");
	});

	it("should keep only the platforms given", async () => {
		// GIVEN a post with images
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);

		// WHEN the carousel is set for TikTok only
		const result = await run(
			carouselSet.run(
				{ post: SLUG, slides: slideInputs() as never, from: undefined, platforms: "TikTok" },
				ctx,
				MODE,
			),
		);

		// THEN only TikTok gets a status and steps
		expect(result.platforms).toEqual(["tiktok"]);
		expect(result.nextSteps.some((s) => s.args?.["platform"] === "instagram")).toBe(false);
	});
});

describe("slide set", () => {
	it("should change slide 3's title and check the carousel again", async () => {
		// GIVEN a carousel of five slides
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());

		// WHEN slide 3's title changes, then gets thirteen words
		await run(
			slideSet.run({ post: SLUG, slide: 3, title: "Light before coffee" } as never, ctx, MODE),
		);
		const error = (await runFailure(
			slideSet.run(
				{
					post: SLUG,
					slide: 3,
					title: "one two three four five six seven eight nine ten eleven twelve thirteen",
				} as never,
				ctx,
				MODE,
			),
		)) as ShortsError;

		// THEN the first is saved and the second refused under the same rules
		expect((await carouselNow(ctx, SLUG))?.slides[2]?.title).toBe("Light before coffee");
		expect(error.code).toBe("usage");
		expect(error.message).toContain("slide 3, title: has 13 words, more than 8");
	});

	it("should remove the body with an empty one, and refuse a slide past the last", async () => {
		// GIVEN slides with bodies
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs(5, { body: "Twenty minutes of daylight." }));

		// WHEN slide 1's body is emptied, and slide 6 is changed
		await run(slideSet.run({ post: SLUG, slide: 1, body: "" } as never, ctx, MODE));
		const error = (await runFailure(
			slideSet.run({ post: SLUG, slide: 6, title: "x" } as never, ctx, MODE),
		)) as ShortsError;

		// THEN slide 1 has no body, and slide 6 doesn't exist
		expect((await carouselNow(ctx, SLUG))?.slides[0]?.body).toBeUndefined();
		expect(error.code).toBe("usage");
		expect(error.message).toContain("There's no slide 6: the carousel has 5, numbered from 1.");
	});
});

describe("slide set's edge cases", () => {
	it("should refuse a call that changes nothing", async () => {
		// GIVEN a carousel
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());

		// WHEN slide set names a slide and nothing to change
		const error = (await runFailure(
			slideSet.run({ post: SLUG, slide: 2 } as never, ctx, MODE),
		)) as ShortsError;

		// THEN it's a usage error
		expect(error.code).toBe("usage");
		expect(error.message).toBe("Nothing to change on slide 2.");
	});

	it("should drop a slide's picture when its new layout shows none", async () => {
		// GIVEN a photo slide
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());

		// WHEN slide 3 moves to text-only
		await run(slideSet.run({ post: SLUG, slide: 3, layout: "text-only" } as never, ctx, MODE));

		// THEN it has no picture and no crop
		const slide = (await carouselNow(ctx, SLUG))?.slides[2];
		expect(slide).toMatchObject({ layout: "text-only" });
		expect(slide?.photo).toBeUndefined();
		expect(slide?.focus).toBeUndefined();
	});

	it("should make a copy edited by hand again, so setting the image again fixes it", async () => {
		// GIVEN a carousel whose picture was then edited by hand
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		placeInPost(ctx, SLUG, "images/slide-i0.jpg", "edited by hand");

		// WHEN slide 1's image is set again
		await run(slideSet.run({ post: SLUG, slide: 1, image: { beat: 0 } } as never, ctx, MODE));

		// THEN the copy is the beat's image again
		expect(readFileSync(join(postDir(ctx, SLUG), "images", "slide-i0.jpg"), "utf8")).toBe(
			"beat 0's image",
		);
	});
});

describe("carousel check", () => {
	it("should warn when a slide's beat shows a clip since", async () => {
		// GIVEN slides over beat 0's image, then a clip put on beat 0
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		const clip = beatClip();
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(mapBeats(post, (beat) => (beat.index === 0 ? { ...beat, clip } : beat))),
			),
		);

		// WHEN TikTok's slides are checked
		const result = await run(
			carouselCheck.run({ post: SLUG, platform: "tiktok", aspect: undefined }, ctx, MODE),
		);

		// THEN each slide says its beat shows another picture now
		expect(
			result.warnings.filter((w) => w.what.startsWith("beat 0 shows another picture")),
		).toHaveLength(5);
	});

	it("should report slides 2 and 5 overflowing, with pixels, and fail", async () => {
		// GIVEN the brand's largest text, and slides 2 and 5 with titles longer than their boxes (but within the limits)
		const ctx = testContext({ brand: { look: { textSize: 160 } } });
		await seedWithImages(ctx, SLUG);
		const long = "Twenty minutes of morning light, every single day";
		const given = slideInputs();
		given[1] = { ...given[1], title: long } as never;
		given[4] = { ...given[4], title: long } as never;
		await setSlides(ctx, SLUG, given);

		// WHEN TikTok's slides are checked
		const error = (await runFailure(
			carouselCheck.run({ post: SLUG, platform: "tiktok", aspect: undefined }, ctx, MODE),
		)) as ShortsError;

		// THEN both are named with how far over they are
		expect(error.code).toBe("problems");
		expect(reportOf(error).problems?.map((p) => p.where)).toEqual([
			"slide 2, title",
			"slide 5, title",
		]);
		expect(error.message).toMatch(
			/slide 2, title: takes \d+ lines, more than its box in photo-bottom holds \(\d+ px\)/u,
		);
		expect(error.message).toMatch(/slide 5, title: .* \(\d+ px\)/u);
		expect(error.message).not.toContain("slide 3");
	});

	it("should warn about a word that had to be cut, with advice that suits it", async () => {
		// GIVEN titles with nowhere to break on slides 2 to 4, a word, a hashtag and a link, and a link
		// that can break on slide 5
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		const given = slideInputs();
		given[1] = { ...given[1], title: "w".repeat(40) } as never;
		given[2] = { ...given[2], title: `#${"w".repeat(40)}` } as never;
		given[3] = { ...given[3], title: `www.${"w".repeat(40)}` } as never;
		given[4] = { ...given[4], title: "https://example.com/morning-walks" } as never;
		await setSlides(ctx, SLUG, given);

		// WHEN TikTok's slides are checked
		const { warnings, nextSteps } = await run(
			carouselCheck.run({ post: SLUG, platform: "tiktok", aspect: undefined }, ctx, MODE),
		);

		// THEN the check passes, and each cut word is a warning with what to do about it
		const cut = warnings.filter(({ what }) => what.includes("cut"));
		expect(cut).toEqual([
			{
				where: "slide 2, title",
				what: expect.stringMatching(/^"w{29}…" is wider than its box.*hyphen/u),
				amount: expect.any(Number),
				unit: "px",
			},
			expect.objectContaining({
				where: "slide 3, title",
				what: expect.stringMatching(/capital/),
			}),
			expect.objectContaining({
				where: "slide 4, title",
				what: expect.stringMatching(/shorter link/),
			}),
		]);
		// AND a hyphen or a space, which would ruin a link or a hashtag, is only for the word
		expect(cut.slice(1).some(({ what }) => /hyphen|space/.test(what))).toBe(false);
		// AND one call comes first, for all three, before the slides are rendered
		expect(nextSteps[0]).toMatchObject({
			tool: "slide_set",
			fill: ["slide", "title"],
			note: expect.stringMatching(/slides 2, 3, 4.*can stay/u),
		});
		expect(nextSteps.length).toBeGreaterThan(1);
	});

	it("should name the link that takes too many lines, and what to do about it", async () => {
		// GIVEN a title whose link takes more lines than its box holds, and one with too many words
		const ctx = { ...testContext(), brand: { look: { textSize: 160 } } };
		await seedWithImages(ctx, SLUG);
		const given = slideInputs(5, { title: "Walk" });
		given[1] = { ...given[1], title: "Guide https://example.com/walks/in/the/morning" } as never;
		given[2] = { ...given[2], title: "Walk in the morning light every single day" } as never;
		await setSlides(ctx, SLUG, given);

		// WHEN TikTok's slides are checked
		const error = await runFailure(
			carouselCheck.run({ post: SLUG, platform: "tiktok", aspect: undefined }, ctx, MODE),
		);

		// THEN both have too many lines, and only the first is told about its link
		const [link, words] = reportOf(error).problems ?? [];
		expect(link?.what).toMatch(/lines.*"https:\/\/example.com.*shorter link.*copy set/u);
		expect(words?.what).toMatch(/lines/);
		expect(words?.what).not.toContain("copy set");
		// AND it says why slides that rendered before no longer do, and gives the calls that help
		expect(error.message).toContain("Earlier versions let a word this wide run off the slide's");
		expect(reportOf(error).nextSteps?.map(({ tool }) => tool)).toEqual([
			"slide_set",
			"carousel_check",
		]);
	});

	it("should give a call for each part of a slide with a problem", async () => {
		// GIVEN slide 2's body too long for its box, and slide 3's image gone
		const ctx = { ...testContext(), brand: { look: { textSize: 160 } } };
		await seedWithImages(ctx, SLUG);
		const given = slideInputs(5, { title: "Walk" });
		given[1] = {
			...given[1],
			body: "Walk in the morning light every single day ".repeat(3),
		} as never;
		await setSlides(ctx, SLUG, given);
		const { carousel } = await Effect.runPromise(readPost(ctx, SLUG));
		rmSync(join(postDir(ctx, SLUG), carousel?.slides[2]?.photo?.file ?? "no photo"));

		// WHEN TikTok's slides are checked
		const error = await runFailure(
			carouselCheck.run({ post: SLUG, platform: "tiktok", aspect: undefined }, ctx, MODE),
		);

		// THEN each part has its call, and ordinary text that's too long isn't blamed on a version
		const { problems, nextSteps } = reportOf(error);
		const parts = new Set(problems?.map(({ where }) => where.split(", ")[1]));
		expect(nextSteps).toHaveLength(parts.size + 1);
		expect(
			nextSteps?.filter(({ tool }) => tool === "slide_set").map(({ fill }) => fill?.at(-1)),
		).toEqual(["title", "body", "image"].filter((part) => parts.has(part)));
		expect(error.message).not.toContain("Earlier versions");
	});

	it("should pass with warnings: text under TikTok's buttons, and a small photo", async () => {
		// GIVEN a sound carousel whose beat image is 720×1280
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		const clipTools = fakeClipTools({
			photoSizes: { "beat-00.jpg": { width: 720, height: 1280 } },
		});
		await setSlides(ctx, SLUG, slideInputs(), fakePorts({ clipTools }));

		// WHEN TikTok's slides are checked
		const result = await run(
			carouselCheck.run({ post: SLUG, platform: "tiktok", aspect: undefined }, ctx, MODE),
		);

		// THEN it passes, warning once per layout about the bottom and per slide about the enlargement
		expect(result.size).toBe("1080×1920");
		expect(result.warnings).toContainEqual(
			expect.objectContaining({ what: "can reach under tiktok's bottom interface", unit: "px" }),
		);
		expect(result.warnings.filter((w) => w.unit === "%")).toHaveLength(5);
	});

	it("should name a picture that's gone", async () => {
		// GIVEN a carousel whose copy was deleted by hand
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		rmSync(join(postDir(ctx, SLUG), "images/slide-i0.jpg"));

		// WHEN it's checked
		const error = (await runFailure(
			carouselCheck.run({ post: SLUG, platform: "tiktok", aspect: undefined }, ctx, MODE),
		)) as ShortsError;

		// THEN each slide's image is named as missing, with how to set it again
		expect(error.message).toContain(
			"slide 1, image: images/slide-i0.jpg is missing; set its image again",
		);
	});

	it("should want a shape for Instagram and refuse one for TikTok", async () => {
		// GIVEN a carousel
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());

		// WHEN Instagram is checked without an aspect, and TikTok with one
		const instagram = (await runFailure(
			carouselCheck.run({ post: SLUG, platform: "instagram", aspect: undefined }, ctx, MODE),
		)) as ShortsError;
		const tiktok = (await runFailure(
			carouselCheck.run({ post: SLUG, platform: "tiktok", aspect: "4:5" }, ctx, MODE),
		)) as ShortsError;

		// THEN both are usage errors; the first names both shapes
		expect(instagram.code).toBe("usage");
		expect(instagram.fix).toBe("Add --aspect 4:5 (1080×1350) or --aspect 3:4 (1080×1440).");
		expect(tiktok.code).toBe("usage");
	});

	it("should measure in the slide's size", async () => {
		// GIVEN a carousel and a drawer that records what it measures
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());
		const layoutDrawer = fakeLayoutDrawer();

		// WHEN Instagram 3:4 is checked
		await run(
			carouselCheck.run({ post: SLUG, platform: "instagram", aspect: "3:4" }, ctx, MODE),
			fakePorts({ layoutDrawer }),
		);

		// THEN every slide was measured at 1080×1440, before anything the look measures
		expect(layoutDrawer.measured.slice(0, 5).map((job) => job.size)).toEqual(
			Array(5).fill({ width: 1080, height: 1440 }),
		);
	});
});

describe("pictures that can't be made", () => {
	it("should say a beat's image file is gone, not that it's damaged", async () => {
		// GIVEN a beat whose image file isn't on this machine, as when images/ wasn't synced
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		rmSync(join(postDir(ctx, SLUG), "images", "beat-00.jpg"));

		// WHEN slides use it
		const error = (await runFailure(
			carouselSet.run(
				{ post: SLUG, slides: slideInputs() as never, from: undefined, platforms: undefined },
				ctx,
				MODE,
			),
		)) as ShortsError;

		// THEN each slide says the file is gone
		expect(error.code).toBe("usage");
		expect(error.message).toContain(
			`${join("images", "beat-00.jpg")} is gone, so its picture can't be copied`,
		);
	});

	it("should keep a missing ffmpeg as missing-tool, not a slide to fix", async () => {
		// GIVEN a machine whose ffmpeg can't be started
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		const clipTools = {
			...fakeClipTools(),
			photo: () => Effect.fail(fail("missing-tool", "ffmpeg can't be started.", "Run doctor.")),
		};

		// WHEN slides are set
		const error = (await runFailure(
			carouselSet.run(
				{ post: SLUG, slides: slideInputs() as never, from: undefined, platforms: undefined },
				ctx,
				MODE,
			),
			fakePorts({ clipTools }),
		)) as ShortsError;

		// THEN it's the tool that's missing, with doctor's fix
		expect(error.code).toBe("missing-tool");
		expect(error.fix).toBe("Run doctor.");
	});
});

describe("a platform the carousel isn't for", () => {
	it("should be refused by carousel check and carousel remove", async () => {
		// GIVEN a carousel for TikTok only
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs(), fakePorts(), "tiktok");

		// WHEN Instagram is checked, and removed
		const check = (await runFailure(
			carouselCheck.run({ post: SLUG, platform: "instagram", aspect: "4:5" }, ctx, MODE),
		)) as ShortsError;
		const remove = (await runFailure(
			carouselRemove.run({ post: SLUG, platform: "instagram" }, ctx, MODE),
		)) as ShortsError;

		// THEN both name the platforms it's for, and the carousel is unchanged
		expect(check.code).toBe("usage");
		expect(check.message).toContain("isn't for instagram: it's for tiktok");
		expect(remove.code).toBe("usage");
		expect((await carouselNow(ctx, SLUG))?.platforms).toEqual(["tiktok"]);
	});
});

describe("carousel remove", () => {
	it("should drop one platform, then the whole carousel with the last", async () => {
		// GIVEN a carousel for both platforms
		const ctx = testContext();
		await seedWithImages(ctx, SLUG);
		await setSlides(ctx, SLUG, slideInputs());

		// WHEN Instagram is removed, then TikTok
		await run(carouselRemove.run({ post: SLUG, platform: "instagram" }, ctx, MODE));
		const afterOne = await carouselNow(ctx, SLUG);
		await run(carouselRemove.run({ post: SLUG, platform: "tiktok" }, ctx, MODE));

		// THEN TikTok stays after the first, and nothing after the second; the copies stay on disk
		expect(afterOne?.platforms).toEqual(["tiktok"]);
		expect(await carouselNow(ctx, SLUG)).toBeUndefined();
		expect(existsSync(join(postDir(ctx, SLUG), "images/slide-i0.jpg"))).toBe(true);
	});
});
