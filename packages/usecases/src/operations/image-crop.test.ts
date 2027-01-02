import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	exifSegment,
	HEIC_HEADER,
	jpegFile,
	pngFile,
} from "@shorts-studio/domain/test/image-files";
import { hashBytes, reportOf } from "@shorts-studio/kernel";
import { failurePastLockWait } from "@shorts-studio/kernel/test";
import {
	type Beat,
	type Context,
	mapBeats,
	type Post,
	postDir,
	readPost,
	shownImageHash,
	updatePost,
	withImagesLock,
} from "@shorts-studio/manifest";
import { historyOf, testContext } from "@shorts-studio/manifest/test";
import { Effect, Struct } from "effect";
import { describe, expect, it } from "vitest";
import { carouselNow, setSlides, slideInputs } from "../test/carousel.ts";
import { beatClip, fakeClipTools } from "../test/clip-tools.ts";
import { fakePng, fakePorts, run, runFailure } from "../test/fakes.ts";
import { readyForImages, seedPost, withDraft } from "../test/posts.ts";
import { fakeRenderer } from "../test/renderer.ts";
import { seedWithTranscript, steadyWords } from "../test/transcript.ts";
import { capcutExport } from "./capcut.ts";
import { coverRender } from "./cover.ts";
import { draftRender } from "./draft.ts";
import { draftCheck } from "./draft-check.ts";
import { draftPreview } from "./draft-preview.ts";
import { imageCrop } from "./image-crop.ts";
import { imageImport } from "./image-import.ts";
import { postFork } from "./post-fork.ts";
import { postReview } from "./post-review.ts";
import { postShow } from "./post-show.ts";

const SLUG = "2027-01-02-photos";
const MODE = { dryRun: false, confirmed: true } as const;

/** A phone's 4:3 photo, as its header says. */
const PHOTO = pngFile({ width: 4032, height: 3024, pixels: false });

/** A file of the user's, outside the posts. */
const own = (ctx: Context, name: string, bytes: Uint8Array): string => {
	mkdirSync(ctx.paths.data, { recursive: true });
	const file = join(ctx.paths.data, name);
	writeFileSync(file, bytes);
	return file;
};

const importPhoto = (ctx: Context, file: string, focus?: string, beat: number | undefined = 1) =>
	imageImport.run({ post: SLUG, beat, file, from: undefined, focus }, ctx, MODE);

const crop = (ctx: Context, focus: string, beat = 1) =>
	imageCrop.run({ post: SLUG, beat, focus }, ctx, MODE);

const postNow = (ctx: Context) => Effect.runPromise(readPost(ctx, SLUG));
const imageNow = async (ctx: Context, beat = 1) => (await postNow(ctx)).beats?.items[beat]?.image;

const edit = (ctx: Context, change: (beat: Beat) => Beat) =>
	Effect.runPromise(
		updatePost(ctx, SLUG, "test", (post) => Effect.succeed(mapBeats(post, change))),
	);

describe("importing a photo that isn't 9:16", () => {
	it("should crop it at its centre, and say what's left out and how to move it", async () => {
		// GIVEN a post ready for images and a 4:3 photo
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());

		// WHEN it's imported onto beat 1
		const result = await run(importPhoto(ctx, own(ctx, "family.png", PHOTO)));

		// THEN the beat's image records the crop, and so does its line in the history
		expect((await imageNow(ctx))?.focus).toEqual({ x: 0.5, y: 0.5 });
		expect(historyOf(postDir(ctx, SLUG))[0]).toMatchObject({ focus: { x: 0.5, y: 0.5 } });
		// AND the answer says how much is left out, as data and in words
		expect(result.imported[0]?.crop).toEqual({
			focus: { x: 0.5, y: 0.5 },
			leftOut: { left: 29, right: 29, top: 0, bottom: 0 },
		});
		const told = result.warnings.join("\n");
		expect(told).toContain("58% of it is left out: 29% at the left and 29% at the right");
		expect(told).toContain(`image crop --post ${SLUG} --beat 1 --focus <x,y>`);
		// AND nobody is told to crop it themselves, and the call that moves it comes last
		expect(told).not.toMatch(/crop it to 9:16|import it again/iu);
		expect(result.nextSteps.at(-1)).toMatchObject({
			by: "agent",
			tool: "image_crop",
			args: { post: SLUG, beat: 1 },
		});
	});

	it("should crop where --focus says", async () => {
		// GIVEN a 4:3 photo whose people are at its left
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());

		// WHEN it's imported with that focus
		const result = await run(importPhoto(ctx, own(ctx, "family.png", PHOTO), "0, 0.5"));

		// THEN the crop sits there
		expect((await imageNow(ctx))?.focus).toEqual({ x: 0, y: 0.5 });
		expect(result.warnings.join("\n")).toContain("58% of it is left out, at the right");
	});

	it("should work from a turned photo's shape as it's shown", async () => {
		// GIVEN a JPEG stored 4032×3024 that its camera turned a quarter
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		const turned = jpegFile({ width: 4032, height: 3024, segments: [exifSegment(6)] });

		// WHEN it's imported
		const result = await run(importPhoto(ctx, own(ctx, "turned.jpg", turned)));

		// THEN it's a 3:4 photo that loses a quarter of its width
		expect(result.imported[0]?.crop?.leftOut).toEqual({ left: 13, right: 12, top: 0, bottom: 0 });
	});

	it("should leave a 9:16 image without a crop, and say a focus changes nothing", async () => {
		// GIVEN a 9:16 image
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());

		// WHEN it's imported with a focus
		const result = await run(importPhoto(ctx, own(ctx, "made.png", fakePng("made")), "0.2,0.5"));

		// THEN none is recorded, and the answer says all of it shows
		expect(await imageNow(ctx)).not.toHaveProperty("focus");
		expect(result.imported[0]).not.toHaveProperty("crop");
		expect(result.warnings.join("\n")).toContain("all of it shows");
		expect(result.nextSteps.some((step) => step.tool === "image_crop")).toBe(false);
	});

	it("should judge how sharp it is by the part that shows", async () => {
		// GIVEN a photo 3000 px wide and 1500 high, of which only 844 px of width show
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		const wide = pngFile({ width: 3000, height: 1500, pixels: false });

		// WHEN it's imported
		const result = await run(importPhoto(ctx, own(ctx, "wide.png", wide)));

		// THEN the answer warns it will look soft, without sending the user to Midjourney
		const soft = result.warnings.find((warning) => warning.startsWith("Less than 1344×2400"));
		expect(soft).toContain("larger copy");
		expect(soft).not.toContain("Midjourney");
	});

	it.each(["left", "0.5", "0.5,2", ",0.5", "0.5,0.5,1"])(
		"should refuse the focus %s, importing nothing",
		async (focus) => {
			// GIVEN a photo
			const ctx = testContext();
			await seedPost(ctx, SLUG, readyForImages());

			// WHEN it's imported with a focus that isn't two fractions
			const error = await runFailure(importPhoto(ctx, own(ctx, "family.png", PHOTO), focus));

			// THEN it's a usage error that says what the numbers are, and the beat stays empty
			expect(error.code).toBe("usage");
			expect(error.fix).toContain("0 is the left or top edge");
			expect(await imageNow(ctx)).toBeUndefined();
		},
	);

	it("should refuse a focus with no beat", async () => {
		// GIVEN a post
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());

		// WHEN a whole folder is imported with a focus
		const error = await runFailure(
			imageImport.run(
				{ post: SLUG, beat: undefined, file: undefined, from: undefined, focus: "0,0.5" },
				ctx,
				MODE,
			),
		);

		// THEN it's refused: one focus can't fit every picture
		expect(error.code).toBe("usage");
	});
});

describe("importing an iPhone photo", () => {
	it("should keep an upright JPEG of it, cropped like any photo", async () => {
		// GIVEN a HEIC, and a computer that makes it a 3024×4032 JPEG
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		const jpeg = jpegFile({ width: 3024, height: 4032 });
		const ports = fakePorts({ clipTools: fakeClipTools({ heicJpeg: jpeg }) });
		const heic = own(ctx, "IMG_0042.HEIC", HEIC_HEADER);

		// WHEN it's imported
		const result = await run(importPhoto(ctx, heic), ports);

		// THEN the beat has the JPEG, named as one, with its crop
		const image = await imageNow(ctx);
		expect(image?.file).toMatch(/\.jpg$/u);
		expect(image?.focus).toEqual({ x: 0.5, y: 0.5 });
		expect(readFileSync(result.file ?? "")).toEqual(Buffer.from(jpeg));
		expect(image?.hash).toBe(hashBytes(jpeg));
		// AND the answer names the user's file and says its metadata is gone
		expect(result.imported[0]?.from).toBe(heic);
		expect(result.warnings.join("\n")).toContain("Took the metadata");
		expect(result.warnings.join("\n")).toContain("IMG_0042.HEIC isn't 9:16");
	});

	it("should change nothing where it can't be read", async () => {
		// GIVEN a HEIC, and a computer that can't read one
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());

		// WHEN it's imported
		const error = await runFailure(importPhoto(ctx, own(ctx, "IMG_0042.HEIC", HEIC_HEADER)));

		// THEN it fails, and nothing was copied
		expect(error.code).toBe("missing-tool");
		expect(existsSync(join(postDir(ctx, SLUG), "images"))).toBe(false);
	});

	it("should ask for its beat when none is given", async () => {
		// GIVEN a HEIC
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		const heic = own(ctx, "IMG_0042.HEIC", HEIC_HEADER);

		// WHEN it's imported without a beat
		const error = await runFailure(
			imageImport.run(
				{ post: SLUG, beat: undefined, file: heic, from: undefined, focus: undefined },
				ctx,
				MODE,
			),
		);

		// THEN the fix is the same call with a beat
		expect(error.code).toBe("usage");
		expect(error.fix).toContain(`--file "${heic}" --beat <n>`);
		expect(error.nextSteps).toMatchObject([
			{ tool: "image_import", args: { post: SLUG, file: heic, beat: "<n>" } },
		]);
	});
});

describe("image crop", () => {
	it("should move the crop, and say what's left out now", async () => {
		// GIVEN beat 1 with a 4:3 photo
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		await run(importPhoto(ctx, own(ctx, "family.png", PHOTO)));
		const before = await imageNow(ctx);

		// WHEN its crop moves to the right edge
		const result = await run(crop(ctx, "1,0.5"));

		// THEN only the focus changed, and the answer says what it leaves out
		expect(await imageNow(ctx)).toEqual({ ...before, focus: { x: 1, y: 0.5 } });
		expect(result).toMatchObject({ changed: true, leftOut: { left: 58, right: 0 } });
	});

	it("should write nothing when the crop is there already", async () => {
		// GIVEN beat 1 with a photo cropped at its centre
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		await run(importPhoto(ctx, own(ctx, "family.png", PHOTO)));
		const before = await postNow(ctx);

		// WHEN the same crop is asked for
		const result = await run(crop(ctx, "0.5,0.5"));

		// THEN the post is as it was
		expect(result.changed).toBe(false);
		expect(await postNow(ctx)).toEqual(before);
	});

	it("should refuse what has nothing to crop, naming what to do", async () => {
		// GIVEN beat 0 with a 9:16 image, and beat 1 with none
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		await run(importPhoto(ctx, own(ctx, "made.png", fakePng("made")), undefined, 0));

		// WHEN each, and a beat that isn't there, is cropped
		const nineBySixteen = await runFailure(crop(ctx, "0,0.5", 0));
		const empty = await runFailure(crop(ctx, "0,0.5", 1));
		const missing = await runFailure(crop(ctx, "0,0.5", 9));

		// THEN each refusal says why
		expect(nineBySixteen.message).toContain("already 9:16");
		expect(empty.fix).toContain("image import");
		expect(missing.message).toContain("No beat 9");
	});

	it("should refuse a beat that shows a clip, naming clip remove", async () => {
		// GIVEN beat 1 with a photo under a clip of the user's
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		await run(importPhoto(ctx, own(ctx, "family.png", PHOTO)));
		await edit(ctx, (beat) => (beat.index === 1 ? { ...beat, clip: beatClip() } : beat));

		// WHEN its picture is cropped
		const error = await runFailure(crop(ctx, "0,0.5"));

		// THEN it's refused: the photo isn't what shows
		expect(error.code).toBe("usage");
		expect(error.fix).toContain(`clip remove --post ${SLUG} --beat 1`);
		// AND the first step moves the clip's own crop, before taking it off
		expect(error.nextSteps).toMatchObject([
			{ tool: "clip_import", args: { beat: 1, origin: "mine", focus: "0,0.5" } },
			{ tool: "clip_remove", or: true },
		]);
	});
});

describe("image crop while the picture is being paid for", () => {
	it("should wait for the post's images, then refuse, changing nothing", async () => {
		// GIVEN beat 1 with a photo, while another run holds the post's images, as clip animate does
		// until its request is saved
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		await run(importPhoto(ctx, own(ctx, "family.png", PHOTO)));
		const before = await imageNow(ctx);

		// WHEN its crop is moved meanwhile
		const error = await Effect.runPromise(
			withImagesLock(
				ctx,
				SLUG,
				"clip animate",
				Effect.promise(() =>
					failurePastLockWait(crop(ctx, "0,0.5").pipe(Effect.provide(fakePorts()))),
				),
			),
		);

		// THEN it's a conflict, and the picture is the one being sent
		expect(error.code).toBe("conflict");
		expect(await imageNow(ctx)).toEqual(before);
	});
});

/** A rendered draft whose beat 1 shows a 4:3 photo imported now. */
const withPhoto = async (ctx: Context, renderer = fakeRenderer()) => {
	await seedWithTranscript(ctx, SLUG, withDraft(), steadyWords(12));
	const ports = fakePorts({ renderer });
	await run(importPhoto(ctx, own(ctx, "family.png", PHOTO), "0.2,0.5"), ports);
	await run(draftRender.run({ post: SLUG, force: false }, ctx, MODE), ports);
	return { ports, renderer };
};

const approve = (ctx: Context) =>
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
	);

/** What `capcut export` needs beside the draft. */
const withAudioFile = (ctx: Context) => {
	const file = join(postDir(ctx, SLUG), "audio", "audio.m4a");
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, "voice");
	writeFileSync(join(postDir(ctx, SLUG), "captions.srt"), "1\n00:00:00,000 --> 00:00:01,000\nHi\n");
};

describe("a cropped photo everywhere it shows", () => {
	it("should have the same crop in the draft, a preview, a cover and the CapCut export", async () => {
		// GIVEN an approved draft whose beat 1 shows a photo cropped near its left
		const ctx = testContext();
		const { ports, renderer } = await withPhoto(ctx);
		await run(approve(ctx), ports);
		withAudioFile(ctx);
		const focus = { x: 0.2, y: 0.5 };

		// WHEN a preview and a cover of beat 1 are drawn, and the draft is exported
		await run(
			draftPreview.run({ post: SLUG, at: "3", sheet: false, full: false }, ctx, MODE),
			ports,
		);
		const cover = {
			post: SLUG,
			platform: "tiktok" as const,
			at: undefined,
			beat: 1,
			text: "A family",
			layout: undefined,
			force: false,
		};
		await run(coverRender.run(cover, ctx, MODE), ports);
		await run(capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE), ports);

		// THEN every video and still of it is cropped there, and beat 0's image isn't cropped
		expect(renderer.renders[0]?.beats[1]).toMatchObject({ focus });
		expect(renderer.renders[0]?.beats[0]).not.toHaveProperty("focus");
		expect(renderer.stills.map(({ picture }) => picture)).toEqual([
			expect.objectContaining({ kind: "image", focus }),
			expect.objectContaining({ kind: "image", focus }),
		]);
		const exported = renderer.renders.slice(1).flatMap(({ beats }) => beats);
		expect(exported.filter((beat) => "focus" in beat).length).toBeGreaterThan(0);
	});

	it("should put the draft and a cover out of date when it moves", async () => {
		// GIVEN an up-to-date draft, and a cover of beat 1
		const ctx = testContext();
		const { ports } = await withPhoto(ctx);
		await run(
			coverRender.run(
				{
					post: SLUG,
					platform: "tiktok",
					at: undefined,
					beat: 1,
					text: "A family",
					layout: undefined,
					force: false,
				},
				ctx,
				MODE,
			),
			ports,
		);

		// WHEN the crop moves
		await run(crop(ctx, "0.8,0.5"), ports);

		// THEN post show says both are out of date
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);
		expect(shown.covers?.tiktok?.stale).toContain("picture");
		expect(shown.nextSteps.some((step) => step.tool === "draft_render")).toBe(true);
	});

	it("should be kept by a fork, and start a slide's crop", async () => {
		// GIVEN beat 1's photo moved after it was imported
		const ctx = testContext();
		const { ports } = await withPhoto(ctx);
		await run(crop(ctx, "0.8,0.5"), ports);
		withAudioFile(ctx);
		const focus = { x: 0.8, y: 0.5 };

		// WHEN the post is forked, and a slide takes beat 1's picture
		const copy = "2027-01-02-copy";
		await run(postFork.run({ from: SLUG, post: copy, world: undefined }, ctx, MODE), ports);
		await setSlides(ctx, SLUG, slideInputs(5, { image: { beat: 1 } }), ports);

		// THEN the fork's photo and the slide are cropped there
		const forked = await Effect.runPromise(readPost(ctx, copy));
		expect(forked.beats?.items[1]?.image?.focus).toEqual(focus);
		expect((await carouselNow(ctx, SLUG))?.slides[0]).toMatchObject({ focus });
	});
});

/** The post as an earlier version left it: beat 1's 4:3 photo with no crop, its draft approved. */
const stretchedBefore = async (ctx: Context) => {
	await seedWithTranscript(ctx, SLUG, withDraft(), steadyWords(12));
	const renderer = fakeRenderer();
	const ports = fakePorts({ renderer });
	await run(importPhoto(ctx, own(ctx, "family.png", PHOTO)), ports);
	await edit(ctx, (beat) =>
		beat.image === undefined ? beat : { ...beat, image: Struct.omit(beat.image, ["focus"]) },
	);
	await run(draftRender.run({ post: SLUG, force: false }, ctx, MODE), ports);
	await run(approve(ctx), ports);
	withAudioFile(ctx);
	return { renderer, ports };
};

describe("a photo an earlier version stretched", () => {
	it("should keep its approval and its look in the CapCut export", async () => {
		// GIVEN a draft approved with a stretched photo
		const ctx = testContext();
		const { ports, renderer } = await stretchedBefore(ctx);

		// WHEN it's exported
		await run(capcutExport.run({ post: SLUG, mute: false, project: false }, ctx, MODE), ports);

		// THEN nothing was cropped: the export is what the user approved
		const beats = renderer.renders.flatMap((job) => job.beats);
		expect(beats.some((beat) => "focus" in beat)).toBe(false);
	});

	it("should be named by draft check, with the call that fixes it", async () => {
		// GIVEN the same post
		const ctx = testContext();
		const { ports } = await stretchedBefore(ctx);

		// WHEN the draft is checked, and the call it gives is made
		const error = await runFailure(draftCheck.run({ post: SLUG }, ctx, MODE), ports);
		const step = error.nextSteps?.find(({ tool }) => tool === "image_crop");
		await run(imageCrop.run(step?.args as Parameters<typeof imageCrop.run>[0], ctx, MODE), ports);

		// THEN the step says to ask first, since the user approved the draft
		expect(step?.note).toContain("ask the user first");
		// AND the check named beat 1 alone, and finds nothing after
		expect(reportOf(error).problems).toEqual([
			{ where: "beat 1", what: expect.stringContaining("stretched") },
		]);
		const after = await run(draftCheck.run({ post: SLUG }, ctx, MODE), ports);
		expect(after.problems).toEqual([]);
	});
});

describe("shownImageHash", () => {
	it("should be the file's own hash until the picture is cropped", () => {
		// GIVEN an image from before crops, and the same one cropped in two places
		const image: Pick<NonNullable<NonNullable<Post["beats"]>["items"][number]["image"]>, "hash"> = {
			hash: "i1",
		};
		// WHEN what each shows is hashed
		const left = shownImageHash({ ...image, focus: { x: 0, y: 0.5 } });
		const right = shownImageHash({ ...image, focus: { x: 1, y: 0.5 } });
		// THEN older records still match the first, and each crop is its own
		expect(shownImageHash(image)).toBe("i1");
		expect(new Set(["i1", left, right]).size).toBe(3);
	});
});
