import { chmodSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { aiPartsOf } from "@shorts-studio/domain/ai-parts";
import { modelOf } from "@shorts-studio/domain/images/midjourney";
import type { Post } from "@shorts-studio/domain/post";
import {
	DOWNLOAD_AS_SEEN,
	downloadAsSeen,
	midjourneyPng,
	pngFile,
	pngText,
	vp8lChunk,
	webpFile,
} from "@shorts-studio/domain/test/image-files";
import type { NextStep } from "@shorts-studio/kernel";
import { failurePastLockWait } from "@shorts-studio/kernel/test";
import { DateTime, Effect, Option } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { Context } from "../context.ts";
import { seedOf } from "../manifest/beat-seed.ts";
import { postDir, readPost } from "../post-store.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { historyOf, sharedHistory } from "../test/history.ts";
import { approveAsIs, approvedAsIs, handEdit, seedPost, seedUpToDate } from "../test/posts.ts";
import { seedWorld } from "../test/worlds.ts";
import { attemptReport } from "./attempt.ts";
import { imageGenerate } from "./image.ts";
import { imageExport } from "./image-export.ts";
import { imageImport } from "./image-import.ts";
import { inspectFile } from "./image-import-folder.ts";
import { nextOf } from "./post.ts";
import { postHistory } from "./post-history.ts";

const SLUG = "2026-12-14-harbour";
const MODE = { dryRun: false, confirmed: true } as const;

const LIGHTHOUSE = "A lighthouse at dusk on a rocky coast, waves breaking";
const HARBOUR = "A quiet harbour at night, boats rocking under lanterns";
const KITCHEN = "Grandma's kitchen at dawn, steam rising from a pot";

const JOB_A = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const JOB_B = "1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";

type Fields = Omit<Post, "manifestVersion" | "slug" | "createdAt" | "revision">;
type Beats = NonNullable<Fields["beats"]>["items"];

const beat = (
	index: number,
	prompt: string,
	fields: Partial<Beats[number]> = {},
): Beats[number] => ({
	index,
	start: index * 2,
	end: index * 2 + 2,
	text: `words of beat ${index}`,
	prompt,
	...fields,
});

/** An approved post, in no world, with the lighthouse and harbour beats. */
const harbourPost = (
	items: Beats = [beat(0, LIGHTHOUSE), beat(1, HARBOUR)],
	fields: Fields = {},
): Fields =>
	approvedAsIs({
		script: { file: "script.md", hash: "s" },
		beats: { inputHash: "b", items },
		...fields,
	});

/** Music, which needs no transcript, so a post's next step is about its images. */
const AUDIO = {
	file: "audio/audio.m4a",
	hash: "a",
	origin: "mine",
	kind: "music",
	durationSec: 8,
	source: "r.m4a",
} as const;

/** An image beat 0 had before the import. */
const OLD_IMAGE = {
	file: "images/beat-00.png",
	hash: "old",
	inputHash: "h",
	provider: "fake-images",
	model: "fake-fast",
	seed: 1,
	source: "generated",
	prompt: LIGHTHOUSE,
} as const;

/** Saves `bytes` as `name` in the context's Downloads folder; its path. */
const download = (ctx: Context, name: string, bytes: Uint8Array): string => {
	mkdirSync(ctx.paths.downloads, { recursive: true });
	const path = join(ctx.paths.downloads, name);
	writeFileSync(path, bytes);
	return path;
};

/** The name Midjourney gives a download of `prompt`, from a display name with an underscore. */
const nameOf = (prompt: string, job: string, index: number, extension = "png") =>
	`some_one_${prompt
		.toLowerCase()
		.replace(/[^a-z0-9-]+/gu, "_")
		.slice(0, 40)}_${job}_${index}.${extension}`;

/** A Midjourney download of `prompt`, as its download button saves it. */
const midjourneyDownload = (ctx: Context, prompt: string, job: string, index = 0, size = {}) =>
	download(ctx, nameOf(prompt, job, index), midjourneyPng(`${prompt}.`, job, { ...size, index }));

const importFolder = (ctx: Context, from?: string) =>
	imageImport.run({ post: SLUG, beat: undefined, file: undefined, from }, ctx, MODE);

const exportLines = (ctx: Context) =>
	imageExport.run({ post: SLUG, for: undefined, beat: undefined, missing: false }, ctx, MODE);

const postOf = (ctx: Context) => Effect.runPromise(readPost(ctx, SLUG));

describe("image import from a folder", () => {
	it("should find this post's Midjourney downloads among hundreds of other files", async () => {
		// GIVEN the Downloads folder with 500 unrelated files and one download per beat
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		for (let i = 0; i < 300; i++)
			download(ctx, `invoice-${i}.pdf`, new TextEncoder().encode("pdf"));
		for (let i = 0; i < 200; i++) download(ctx, `Screenshot ${i}.png`, pngFile({ pixels: false }));
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A, 2);
		midjourneyDownload(ctx, HARBOUR, JOB_B, 0);

		// WHEN the post's images are imported
		const result = await run(importFolder(ctx));

		// THEN each download is on its beat, and the rest are counted, not listed
		expect(
			result.imported.map(({ beat, current, midjourney }) => ({ beat, current, midjourney })),
		).toEqual([
			{ beat: 0, current: true, midjourney: true },
			{ beat: 1, current: true, midjourney: true },
		]);
		expect(result.ignored).toBe(500);
		expect(result.nearMisses).toEqual([]);
		expect(result.folder).toBe(ctx.paths.downloads);
	});

	it("should record a download as Midjourney's, made by AI and billed by the user's plan, without its metadata", async () => {
		// GIVEN beat 0's download, with its creator's Midjourney name written into it
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A, 2);

		// WHEN it is imported
		const result = await run(importFolder(ctx));

		// THEN its attempt names Midjourney's model, job and image, and no cost
		const line = historyOf(postDir(ctx, SLUG)).find((l) => l.type === "attempt");
		expect(line).toMatchObject({
			beat: 0,
			source: "imported",
			provider: "midjourney",
			model: "midjourney-v9",
			origin: "ai",
			billed: "subscription",
			jobId: JOB_A,
			index: 2,
			prompt: LIGHTHOUSE,
		});
		expect(line).not.toHaveProperty("usd");
		// AND the copy holds neither the prompt nor the user's name
		const copy = new TextDecoder("latin1").decode(readFileSync(result.imported[0]?.file ?? ""));
		expect(copy).not.toContain("some_one");
		expect(copy).not.toContain("someone");
		expect(copy).not.toContain("lighthouse");
		// AND the beat counts as made by AI
		expect(aiPartsOf(await postOf(ctx)).images).toEqual([0]);
	});

	it("should record the look a download was made in, so a world can be made from it", async () => {
		// GIVEN a post in a world with a style and an avoid list, and beat 0's download
		const ctx = testContext();
		seedWorld(ctx, "film", { style: "soft film grain", avoid: ["text"] });
		await seedPost(ctx, SLUG, { ...harbourPost(), world: "film" });
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);

		// WHEN it is imported
		await run(importFolder(ctx));

		// THEN its attempt names the world, its style and what it left out
		expect(historyOf(postDir(ctx, SLUG))[0]).toMatchObject({
			world: "film",
			style: "soft film grain",
			avoid: ["text"],
		});
	});

	it("should skip what was imported already, and exit as done", async () => {
		// GIVEN a folder imported once
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);
		await run(importFolder(ctx));

		// WHEN it is imported again, unchanged
		const again = await run(importFolder(ctx));

		// THEN nothing new comes in, and the download is said to be there already
		expect(again.imported).toEqual([]);
		expect(again.skipped).toEqual([expect.objectContaining({ already: true })]);
		expect(historyOf(postDir(ctx, SLUG)).filter((l) => l.type === "attempt")).toHaveLength(1);
	});

	it("should know a job's image already imported when it comes back as another file", async () => {
		// GIVEN beat 1's PNG imported, then the same image saved from the page as WebP
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		midjourneyDownload(ctx, HARBOUR, JOB_B);
		await run(importFolder(ctx));
		download(
			ctx,
			nameOf(HARBOUR, JOB_B, 0, "webp"),
			webpFile({ width: 816, height: 1456, chunks: [vp8lChunk(816, 1456)] }),
		);

		// WHEN the folder is imported again
		const again = await run(importFolder(ctx));

		// THEN the WebP is the same image, already imported
		expect(again.imported).toEqual([]);
		expect(again.skipped.map((s) => s.reason.split(" (")[0])).toEqual([
			"it's already imported",
			"it's already imported",
		]);
	});

	it("should fail for one file given without a beat that matches none", async () => {
		// GIVEN a photo whose name and metadata say nothing
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		const path = download(ctx, "IMG_0042.png", pngFile({ pixels: false }));

		// WHEN it is imported with no beat named
		const error = await runFailure(
			imageImport.run({ post: SLUG, beat: undefined, file: path, from: undefined }, ctx, MODE),
		);

		// THEN it is a usage error that says to name its beat
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--beat");
	});

	it("should skip a download already on another post, such as a fork's", async () => {
		// GIVEN beat 0's download already imported onto another post with the same prompts
		const ctx = testContext();
		const other = "2026-12-13-harbour";
		await seedPost(ctx, other, harbourPost());
		await seedPost(ctx, SLUG, harbourPost());
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);
		await run(
			imageImport.run(
				{ post: other, beat: undefined, file: undefined, from: undefined },
				ctx,
				MODE,
			),
		);

		// WHEN this post imports the same folder
		const result = await run(importFolder(ctx));

		// THEN the download is skipped as already on the other post
		expect(result.imported).toEqual([]);
		expect(result.skipped[0]?.reason).toBe(`it's already on ${other} beat 0`);
	});

	it("should make the newest of a beat's downloads its image and keep the others beside it", async () => {
		// GIVEN images 1 and 3 of one job, both for beat 0
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A, 1);
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A, 3);

		// WHEN they are imported
		const result = await run(importFolder(ctx));

		// THEN image 3 is beat 0's, and image 1 waits beside it
		const byIndex = result.imported.map(({ from, current }) => [
			from.includes(`${JOB_A}_3`),
			current,
		]);
		expect(byIndex).toEqual(
			expect.arrayContaining([
				[true, true],
				[false, false],
			]),
		);
		const lines = historyOf(postDir(ctx, SLUG)).filter((l) => l.type === "attempt");
		expect(lines.filter((l) => "tried" in l && l.tried === true)).toHaveLength(1);
	});

	it("should never replace an image the user picked", async () => {
		// GIVEN beat 0's image was picked by the user
		const ctx = testContext();
		const picked = {
			file: "images/beat-00.jpg",
			hash: "p",
			inputHash: "ph",
			provider: "fake-images",
			model: "fake-fast",
			seed: 1,
			source: "generated" as const,
			picked: true as const,
		};
		await seedPost(
			ctx,
			SLUG,
			harbourPost([beat(0, LIGHTHOUSE, { image: picked }), beat(1, HARBOUR)]),
		);
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);

		// WHEN a new download for beat 0 comes in
		const result = await run(importFolder(ctx));

		// THEN beat 0 keeps its image and the download waits beside it
		expect(result.imported[0]?.current).toBe(false);
		expect((await postOf(ctx)).beats?.items[0]?.image?.hash).toBe("p");
	});

	it("should match a download saved without its prompt by its name", async () => {
		// GIVEN a WebP saved from the page, which keeps no metadata, for beat 1
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		download(
			ctx,
			nameOf(HARBOUR, JOB_B, 0, "webp"),
			webpFile({ width: 816, height: 1456, chunks: [vp8lChunk(816, 1456)] }),
		);

		// WHEN the folder is imported
		const result = await run(importFolder(ctx));

		// THEN it goes on beat 1
		expect(result.imported.map(({ beat }) => beat)).toEqual([1]);
	});

	it("should skip a download that fits two beats, with the command that settles it", async () => {
		// GIVEN two beats that start alike and a download saved without its prompt
		const ctx = testContext();
		const start = "Maria, an old woman with grey hair and round glasses";
		await seedPost(
			ctx,
			SLUG,
			harbourPost([beat(0, `${start} at the market`), beat(1, `${start} by the sea`)]),
		);
		const path = download(
			ctx,
			nameOf(start, JOB_A, 0, "webp"),
			webpFile({ width: 816, height: 1456, chunks: [vp8lChunk(816, 1456)] }),
		);

		// WHEN the folder is imported
		const result = await run(importFolder(ctx));

		// THEN it is skipped as ambiguous, naming both beats and the command
		expect(result.skipped).toEqual([
			{
				file: path,
				reason: "it fits beats 0 and 1, which start alike",
				fix: `image import --post ${SLUG} --file "${path}" --beat <0 or 1>`,
			},
		]);
	});

	it("should call a download from an earlier prompt stale", async () => {
		// GIVEN beat 0 exported, then its prompt changed and approved again, and a download of the old one
		const ctx = testContext();
		await seedPost(
			ctx,
			SLUG,
			harbourPost([beat(0, "A lighthouse at night on a rocky coast, under a full moon")]),
		);
		await run(
			imageExport.run({ post: SLUG, for: undefined, beat: undefined, missing: false }, ctx, MODE),
		);
		midjourneyDownload(ctx, "A lighthouse at night on a rocky coast, under a full moon", JOB_A);
		handEdit(ctx, SLUG, (post) => ({
			...post,
			beats: { inputHash: "b", items: [beat(0, LIGHTHOUSE)] },
		}));
		await approveAsIs(ctx, SLUG);

		// WHEN the folder is imported
		const result = await run(importFolder(ctx));

		// THEN the download is skipped as made from beat 0's earlier prompt
		expect(result.imported).toEqual([]);
		expect(result.skipped[0]?.reason).toBe("it was made from an earlier prompt of beat 0");
	});

	it("should refuse a Midjourney download that isn't 9:16, and still import the rest", async () => {
		// GIVEN a square download for beat 0 and a 9:16 one for beat 1
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A, 0, { width: 1024, height: 1024 });
		midjourneyDownload(ctx, HARBOUR, JOB_B);

		// WHEN the folder is imported
		const result = await run(importFolder(ctx));

		// THEN the square one is refused with --ar 9:16, and beat 1 gets its image
		expect(result.skipped[0]?.reason).toContain("make it in Midjourney with --ar 9:16");
		expect(result.imported.map(({ beat }) => beat)).toEqual([1]);
		// AND the small image gets one combined warning
		expect(result.warnings.filter((w) => w.startsWith("Smaller than 1344×2400"))).toHaveLength(1);
	});

	it("should skip a beat with a paid request not fetched, and import the others", async () => {
		// GIVEN beat 0's request sent and saved, not fetched
		const ctx = testContext();
		const pending = {
			provider: "fake-images",
			model: "fake-fast",
			requestId: "r",
			statusUrl: "memory://r/status",
			responseUrl: "memory://r",
			inputHash: "h",
			seed: 1,
			ledgerId: "l",
		};
		await seedPost(ctx, SLUG, harbourPost([beat(0, LIGHTHOUSE, { pending }), beat(1, HARBOUR)]));
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);
		midjourneyDownload(ctx, HARBOUR, JOB_B);

		// WHEN the folder is imported
		const result = await run(importFolder(ctx));

		// THEN beat 0's download waits for the fetch, and beat 1's is imported
		expect(result.skipped[0]?.fix).toContain("image generate");
		expect(result.imported.map(({ beat }) => beat)).toEqual([1]);
		expect((await postOf(ctx)).beats?.items[0]?.pending).toEqual(pending);
	});

	it("should list a Midjourney download that matches no beat, with its closest beat", async () => {
		// GIVEN the post exported, then a download tweaked inside Midjourney
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		await run(
			imageExport.run({ post: SLUG, for: undefined, beat: undefined, missing: false }, ctx, MODE),
		);
		const path = midjourneyDownload(ctx, "A quiet harbour at dawn, a single gull", JOB_A);

		// WHEN the folder is imported
		const result = await run(importFolder(ctx));

		// THEN it is listed with beat 1 as its closest, and the command to place it
		expect(result.nearMisses).toEqual([
			{ file: path, beat: 1, command: `image import --post ${SLUG} --file "${path}" --beat 1` },
		]);
	});

	it("should not list other Midjourney downloads for a post never exported", async () => {
		// GIVEN a post never exported, and an older Midjourney download from another story
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		midjourneyDownload(ctx, "A quiet harbour at dawn, a single gull", JOB_A);

		// WHEN the folder is imported
		const error = await runFailure(importFolder(ctx));

		// THEN the download isn't listed as this post's: nothing in the folder is
		expect(error.code).toBe("usage");
		expect(error.message).toContain("None of the 1 images");
	});

	it("should fail when nothing in the folder is this post's, naming the folder and a zip", async () => {
		// GIVEN a folder with only a photo and Midjourney's zipped bulk download
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		download(ctx, "photo.png", pngFile({ pixels: false }));
		download(ctx, "midjourney.zip", new TextEncoder().encode("PK"));

		// WHEN the folder is imported
		const error = await runFailure(importFolder(ctx));

		// THEN it is a usage error naming the folder and saying to unzip first
		expect(error.code).toBe("usage");
		expect(error.message).toContain(ctx.paths.downloads);
		expect(error.fix).toContain("Unzip");
	});

	it("should say where to allow reading a folder the system won't let it read", async () => {
		// GIVEN a folder nobody may read (as macOS answers for Downloads before it's allowed)
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		mkdirSync(ctx.paths.downloads, { recursive: true });
		chmodSync(ctx.paths.downloads, 0o000);
		const isRoot = process.getuid?.() === 0;

		// WHEN it is imported
		const error = await runFailure(importFolder(ctx)).finally(() =>
			chmodSync(ctx.paths.downloads, 0o755),
		);

		// THEN it fails with usage, saying it can't read the folder (root reads anything)
		if (process.platform !== "win32" && !isRoot) {
			expect(error.code).toBe("usage");
			expect(error.message).toContain("won't let shorts-studio read");
		}
	});

	it("should wait for a running image generate, then refuse and import nothing", async () => {
		// GIVEN a running image generate holding the post's images lock
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);
		writeFileSync(
			join(postDir(ctx, SLUG), "images.lock"),
			JSON.stringify({
				pid: process.pid,
				command: "image generate",
				since: new Date().toISOString(),
			}),
		);

		// WHEN the folder is imported, and the lock stays busy past the wait
		const error = await failurePastLockWait(importFolder(ctx).pipe(Effect.provide(fakePorts())));

		// THEN it fails with conflict naming image generate, and nothing is recorded
		expect(error.code).toBe("conflict");
		expect(error.message).toContain('"image generate"');
		expect(historyOf(postDir(ctx, SLUG))).toEqual([]);
	});

	it("should match one file given without a beat", async () => {
		// GIVEN one download outside the Downloads folder
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		mkdirSync(ctx.paths.data, { recursive: true });
		const path = join(ctx.paths.data, nameOf(HARBOUR, JOB_B, 0));
		writeFileSync(path, midjourneyPng(`${HARBOUR}.`, JOB_B));

		// WHEN it is imported with no beat named
		const result = await run(
			imageImport.run({ post: SLUG, beat: undefined, file: path, from: undefined }, ctx, MODE),
		);

		// THEN it goes on beat 1, and the result names its copy
		expect(result.imported.map(({ beat }) => beat)).toEqual([1]);
		expect(result.file).toBe(result.imported[0]?.file);
	});

	it("should warn that a later beat carrying on from a new image is out of date", async () => {
		// GIVEN beat 1 continues from beat 0 and has a generated image
		const ctx = testContext();
		const generated = {
			file: "images/beat-01.jpg",
			hash: "g",
			inputHash: "gh",
			provider: "fake-images",
			model: "fake-fast",
			seed: 1,
			source: "generated" as const,
		};
		await seedPost(
			ctx,
			SLUG,
			harbourPost([beat(0, LIGHTHOUSE), beat(1, HARBOUR, { continues: true, image: generated })]),
		);
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);

		// WHEN beat 0's download is imported
		const result = await run(importFolder(ctx));

		// THEN it says beat 1 is now out of date
		expect(result.warnings.some((w) => w.startsWith("Beat 1 carries on from beat 0"))).toBe(true);
	});

	it("should show a download in post history as billed by the user's plan, not at an unknown cost", async () => {
		// GIVEN beat 0's download imported
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);
		await run(importFolder(ctx));

		// WHEN the post's history is shown
		const history = await run(postHistory.run({ post: SLUG, beat: undefined }, ctx, MODE));

		// THEN its data and its text both say who bills it
		expect(history.beats[0]?.attempts[0]).toMatchObject({ billed: "subscription" });
		expect(postHistory.render?.(history)).toContain("billed by your own plan");
		expect(postHistory.render?.(history)).not.toContain("cost unknown");
	});

	it("should report Midjourney's model beside the provider's, billed by the user's plan", async () => {
		// GIVEN two Midjourney imports on the post
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);
		midjourneyDownload(ctx, HARBOUR, JOB_B);
		await run(importFolder(ctx));

		// WHEN attempts are reported by model
		const report = await run(
			attemptReport.run({ by: "model", post: SLUG, experiment: undefined }, ctx, MODE),
		);

		// THEN Midjourney's row is billed by the plan, with no cost per kept image
		expect(report.rows).toEqual([
			{
				job: "image",
				model: "midjourney-v9",
				attempts: 2,
				kept: 0,
				spentUsd: 0,
				unknownCost: 0,
				billedByPlan: 2,
			},
		]);
		expect(attemptReport.render?.(report)).toContain("billed by your own plan, outside the caps");
	});
});

describe("image import of a download as Midjourney was seen to write it", () => {
	const { prompt, jobId, name, made } = DOWNLOAD_AS_SEEN;

	it("should read its prompt, model, job, image and date", () => {
		// GIVEN the download
		const file = download(testContext(), `${name}.png`, downloadAsSeen());

		// WHEN it is inspected
		const inspected = inspectFile(file);

		// THEN each part is read, with no parameter left in the prompt
		expect(inspected.problem).toBeUndefined();
		expect(inspected.written).toMatchObject({ prompt, jobId });
		expect(modelOf(inspected.written)).toBe("midjourney-v9");
		expect(inspected).toMatchObject({ jobId, index: 2 });
		expect(Option.map(inspected.made, DateTime.toEpochMillis)).toEqual(
			Option.some(Date.parse(made)),
		);
	});

	it("should know its job by its XMP alone, once renamed", () => {
		// GIVEN the download renamed, without its Description
		const file = download(testContext(), "cover.png", downloadAsSeen({ described: false }));

		// WHEN it is inspected
		// THEN its job is known
		expect(inspectFile(file).jobId).toBe(jobId);
	});

	it.each([
		["its written prompt", downloadAsSeen()],
		["its name alone", pngFile({ width: 816, height: 1456, pixels: false })],
	])("should put it on its beat by %s", async (_, bytes) => {
		// GIVEN a post whose beat 1 has the download's prompt
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost([beat(0, LIGHTHOUSE), beat(1, prompt)]));
		download(ctx, `${name}.png`, bytes);

		// WHEN the folder is imported
		const result = await run(importFolder(ctx));

		// THEN it is on beat 1, and its creator's name is nowhere in the history
		expect(result.imported.map((i) => i.beat)).toEqual([1]);
		const history = historyOf(postDir(ctx, SLUG));
		expect(history[0]).toMatchObject({ jobId, index: 2, model: "midjourney-v9" });
		expect(JSON.stringify(history)).not.toContain("lantern_walker");
	});
});

describe("image import of a photo with an image id of its own", () => {
	it("should not take the user's camera photo for Midjourney's by its XMP", () => {
		// GIVEN a photo whose XMP has a GUID, as photo software writes, and says a camera took it
		const xmp = `<rdf:Description iptcExt:DigImageGUID="${JOB_A}" iptcExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture"/>`;
		const photo = pngFile({ pixels: false, before: [pngText("XML:com.adobe.xmp", xmp)] });

		// WHEN it is inspected
		// THEN it names no Midjourney job
		expect(inspectFile(download(testContext(), "IMG_0042.png", photo)).jobId).toBeUndefined();
	});
});

describe("image import of what it already knows", () => {
	it("should import one image once when it was saved as PNG and as WebP", async () => {
		// GIVEN image 0 of a job, saved both ways
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		const png = midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);
		const webp = download(
			ctx,
			`someone_a_lighthouse_at_dusk_on_a_rocky_${JOB_A}_0.webp`,
			webpFile({ chunks: [vp8lChunk(816, 1456)] }),
		);

		// WHEN the folder is imported
		const result = await run(importFolder(ctx));

		// THEN the PNG, which says when it was made, is imported, and the WebP is a duplicate
		expect(result.imported.map((i) => i.from)).toEqual([png]);
		expect(result.skipped).toEqual([expect.objectContaining({ file: webp, already: true })]);
	});

	it("should still say how to place a file named by the user that is on another post", async () => {
		// GIVEN a download on another post, that fits no beat of this one
		const ctx = testContext();
		const other = "2026-12-13-kitchen";
		await seedPost(ctx, other, harbourPost([beat(0, KITCHEN)]));
		await seedPost(ctx, SLUG, harbourPost());
		const file = midjourneyDownload(ctx, KITCHEN, JOB_A);
		const importInto = (post: string) =>
			imageImport.run({ post, beat: undefined, file, from: undefined }, ctx, MODE);
		await run(importInto(other));

		// WHEN the user names it for this post
		const error = await runFailure(importInto(SLUG));

		// THEN it fails with the command that puts it on a beat
		expect(error.fix).toContain(`image import --post ${SLUG} --file "${file}" --beat`);
	});

	it("should import a file named by the user that is on another post and fits a beat here", async () => {
		// GIVEN two posts with the same prompt, and its download on the first
		const ctx = testContext();
		const other = "2026-12-13-other";
		await seedPost(ctx, other, harbourPost());
		await seedPost(ctx, SLUG, harbourPost());
		const file = midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);
		const importInto = (post: string) =>
			imageImport.run({ post, beat: undefined, file, from: undefined }, ctx, MODE);
		await run(importInto(other));

		// WHEN the user names it for the second
		const result = await run(importInto(SLUG));

		// THEN it is on that beat here too, and naming it again adds nothing
		expect(result.imported.map(({ from, beat }) => [from, beat])).toEqual([[file, 0]]);
		expect((await run(importInto(SLUG))).skipped[0]?.already).toBe(true);
	});

	it("should import each image of a job whose names no longer say which it is", async () => {
		// GIVEN image 0 of a job, renamed and imported
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		download(ctx, "one.png", midjourneyPng(`${LIGHTHOUSE}.`, JOB_A, { index: 0 }));
		await run(importFolder(ctx));

		// WHEN image 1 of the same job, renamed too, joins it in the folder
		download(ctx, "two.png", midjourneyPng(`${LIGHTHOUSE}.`, JOB_A, { index: 1 }));
		const result = await run(importFolder(ctx));

		// THEN image 1 comes in, and image 0 is known by its bytes
		expect(result.imported.map((i) => i.from)).toEqual([join(ctx.paths.downloads, "two.png")]);
		expect(result.skipped).toEqual([
			expect.objectContaining({ file: join(ctx.paths.downloads, "one.png"), already: true }),
		]);
	});

	it("should know a renamed image already on another post", async () => {
		// GIVEN a renamed download imported onto another post with the same prompts
		const ctx = testContext();
		const other = "2026-12-13-harbour";
		await seedPost(ctx, other, harbourPost());
		await seedPost(ctx, SLUG, harbourPost());
		download(ctx, "one.png", midjourneyPng(`${LIGHTHOUSE}.`, JOB_A));
		await run(
			imageImport.run(
				{ post: other, beat: undefined, file: undefined, from: undefined },
				ctx,
				MODE,
			),
		);

		// WHEN this post imports the same folder
		const result = await run(importFolder(ctx));

		// THEN it is skipped as already on the other post
		expect(result.skipped[0]?.reason).toBe(`it's already on ${other} beat 0`);
	});

	it("should say a download is already imported after its beat's prompt changed", async () => {
		// GIVEN beat 0's download imported, then its prompt changed and approved
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		const file = midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);
		await run(importFolder(ctx));
		handEdit(ctx, SLUG, (post) => ({
			...post,
			beats: { inputHash: "b", items: [beat(0, KITCHEN), beat(1, HARBOUR)] },
		}));
		await approveAsIs(ctx, SLUG);

		// WHEN the folder is imported again, and then the file alone
		const folder = await run(importFolder(ctx));
		const alone = await run(
			imageImport.run({ post: SLUG, beat: undefined, file, from: undefined }, ctx, MODE),
		);

		// THEN both say it is imported, not that it was made from an earlier prompt
		for (const result of [folder, alone]) {
			expect(result.skipped).toEqual([expect.objectContaining({ file, already: true })]);
		}
	});

	it("should import the others when a download it only looks up is gone meanwhile", async () => {
		// GIVEN a renamed download imported, and its beat's prompt changed since
		const ctx = testContext();
		await seedPost(ctx, "2026-12-13-other", harbourPost());
		await seedPost(ctx, SLUG, harbourPost());
		const gone = download(ctx, "a.png", midjourneyPng(`${LIGHTHOUSE}.`, JOB_A));
		await run(importFolder(ctx));
		handEdit(ctx, SLUG, (post) => ({
			...post,
			beats: { inputHash: "b", items: [beat(0, KITCHEN), beat(1, HARBOUR)] },
		}));
		await approveAsIs(ctx, SLUG);
		const harbour = midjourneyDownload(ctx, HARBOUR, JOB_B);

		// WHEN the folder is imported, and that file goes while the other post's history is read
		const history = {
			...sharedHistory,
			read: (...args: Parameters<typeof sharedHistory.read>) => {
				if (args[0].includes("other")) rmSync(gone, { force: true });
				return sharedHistory.read(...args);
			},
		};
		const result = await run(importFolder(ctx), fakePorts({ history }));

		// THEN the harbour is imported all the same
		expect(result.imported.map((i) => i.from)).toEqual([harbour]);
	});

	it("should not list a near-miss again once the user placed it", async () => {
		// GIVEN an exported post, and a download tweaked in Midjourney that the user put on beat 0
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		await run(exportLines(ctx));
		const file = midjourneyDownload(ctx, "A lighthouse at dusk, seen from a boat", JOB_A);
		await run(imageImport.run({ post: SLUG, beat: 0, file, from: undefined }, ctx, MODE));

		// WHEN the folder is imported
		const result = await run(importFolder(ctx));

		// THEN it is said to be imported, and nothing is left to place
		expect(result.nearMisses).toEqual([]);
		expect(result.skipped).toEqual([expect.objectContaining({ file, already: true })]);
	});

	it("should still say to unzip a download when the folder holds another post's old ones", async () => {
		// GIVEN a post's imported download from before this post's export, and a ZIP
		const ctx = testContext();
		const other = "2026-12-13-kitchen";
		await seedPost(ctx, other, harbourPost([beat(0, KITCHEN)]));
		await seedPost(ctx, SLUG, harbourPost());
		const file = midjourneyDownload(ctx, KITCHEN, JOB_A);
		await run(
			imageImport.run(
				{ post: other, beat: undefined, file: undefined, from: undefined },
				ctx,
				MODE,
			),
		);
		await run(exportLines(ctx));
		utimesSync(file, 1, 1);
		download(ctx, "midjourney.zip", new Uint8Array([1]));

		// WHEN this post's downloads are imported
		const error = await runFailure(importFolder(ctx));

		// THEN the other post's file isn't listed, and the fix is to unzip
		expect(error.fix).toContain("Unzip Midjourney's download first");
	});

	it("should ask for the beat of the user's own photo, though another beat already shows it", async () => {
		// GIVEN the user's photo on beat 0
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		const file = download(ctx, "IMG_0042.png", pngFile({ pixels: false }));
		await run(imageImport.run({ post: SLUG, beat: 0, file, from: undefined }, ctx, MODE));

		// WHEN it is imported with no beat named
		const error = await runFailure(
			imageImport.run({ post: SLUG, beat: undefined, file, from: undefined }, ctx, MODE),
		);

		// THEN the fix names its beat, since they may want it on another one too
		expect(error.fix).toContain("--beat");
	});
});

describe("image import's matching after an export", () => {
	it("should skip a download made before the prompt lost its last sentence", async () => {
		// GIVEN beat 0 exported with two sentences, then shortened to the first and approved
		const ctx = testContext();
		const long = `${LIGHTHOUSE}. A red boat passes`;
		await seedPost(ctx, SLUG, harbourPost([beat(0, long), beat(1, HARBOUR)]));
		await run(exportLines(ctx));
		handEdit(ctx, SLUG, (post) => ({ ...post, beats: harbourPost().beats }));
		await approveAsIs(ctx, SLUG);
		await run(exportLines(ctx));
		midjourneyDownload(ctx, long, JOB_A);

		// WHEN it is imported
		const result = await run(importFolder(ctx));

		// THEN it isn't put on beat 0
		expect(result.imported).toEqual([]);
		expect(result.skipped[0]?.reason).toBe("it was made from an earlier prompt of beat 0");
	});

	it("should follow prompts swapped between beats of a styled world", async () => {
		// GIVEN beats exported in a world with a style, then swapped
		const ctx = testContext();
		seedWorld(ctx, "film", { style: "soft film grain" });
		await seedPost(ctx, SLUG, harbourPost(undefined, { world: "film" }));
		await run(exportLines(ctx));
		handEdit(ctx, SLUG, (post) => ({
			...post,
			beats: { inputHash: "b", items: [beat(0, HARBOUR), beat(1, LIGHTHOUSE)] },
		}));
		midjourneyDownload(ctx, `${LIGHTHOUSE}. Style: soft film grain`, JOB_A);

		// WHEN the lighthouse, made from beat 0's old line, is imported
		const result = await run(importFolder(ctx));

		// THEN it goes to beat 1, which shows the lighthouse now
		expect(result.imported.map((i) => i.beat)).toEqual([1]);
	});

	it("should match a job's other images after one was put on another beat by hand", async () => {
		// GIVEN beat 0's download put on beat 1 by hand, and beat 0's prompt moved to beat 2 since
		const ctx = testContext();
		seedWorld(ctx, "film", { style: "soft film grain" });
		await seedPost(ctx, SLUG, harbourPost(undefined, { world: "film" }));
		await run(exportLines(ctx));
		const line = `${LIGHTHOUSE}. Style: soft film grain`;
		const file = midjourneyDownload(ctx, line, JOB_A, 0);
		await run(imageImport.run({ post: SLUG, beat: 1, file, from: undefined }, ctx, MODE));
		handEdit(ctx, SLUG, (post) => ({
			...post,
			beats: {
				inputHash: "b",
				items: [beat(0, KITCHEN), beat(1, HARBOUR), beat(2, LIGHTHOUSE)],
			},
		}));

		// WHEN another image of that job is imported
		const other = midjourneyDownload(ctx, line, JOB_A, 1);
		const result = await run(importFolder(ctx));

		// THEN it goes to beat 2, which has its prompt, though beat 1 recorded its whole line
		expect(result.imported.map(({ from, beat }) => [from, beat])).toEqual([[other, 2]]);
	});

	it("should match a job's other images after one, with words added, was put on another beat", async () => {
		// GIVEN beat 1's line pasted with a sentence more, and one of its images put on beat 0 by hand
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		await run(exportLines(ctx));
		const line = `${HARBOUR}. More fog over the water`;
		const file = midjourneyDownload(ctx, line, JOB_A, 0);
		await run(imageImport.run({ post: SLUG, beat: 0, file, from: undefined }, ctx, MODE));

		// WHEN another image of that job is imported
		const other = midjourneyDownload(ctx, line, JOB_A, 1);
		const result = await run(importFolder(ctx));

		// THEN it goes to beat 1, whose prompt it was made from
		expect(result.imported.map(({ from, beat }) => [from, beat])).toEqual([[other, 1]]);
	});

	it("should record the look a line was exported with, not the post's look now", async () => {
		// GIVEN a post exported in world film, moved to world ink since
		const ctx = testContext();
		seedWorld(ctx, "film", { style: "soft film grain", avoid: ["text"] });
		seedWorld(ctx, "ink", { style: "ink wash" });
		await seedPost(ctx, SLUG, harbourPost(undefined, { world: "film" }));
		await run(exportLines(ctx));
		handEdit(ctx, SLUG, (post) => ({ ...post, world: "ink" }));
		midjourneyDownload(ctx, `${LIGHTHOUSE}. Style: soft film grain`, JOB_A);

		// WHEN its download is imported
		await run(importFolder(ctx));

		// THEN its attempt records film's look
		expect(historyOf(postDir(ctx, SLUG))[0]).toMatchObject({
			world: "film",
			style: "soft film grain",
			avoid: ["text"],
		});
	});

	it.each([
		["RFC 1123", "Wed, 09 Dec 2026 10:00:00 GMT", "Fri, 11 Dec 2026 10:00:00 GMT"],
		["RFC 3339 in two zones", "2026-12-11T09:00:00+09:00", "2026-12-11T02:00:00Z"],
		["EXIF's", "2026:12:09 10:00:00", "2026:12:11 10:00:00"],
		["one in EXIF's, which has no zone", "2026-12-11T02:00:00+02:00", "2026:12:11 01:00:00"],
		["one that can't be read", "yesterday", "2026-12-11T02:00:00Z"],
		["one that only holds a number", "Beat 2099", "2026-12-11T02:00:00Z"],
	])(
		"should make the newest download the beat's image by its date: %s",
		async (_, older, newer) => {
			// GIVEN two downloads for beat 0, the older one saved last, on a computer far from UTC
			vi.stubEnv("TZ", "Asia/Tokyo");
			onTestFinished(() => void vi.unstubAllEnvs());
			const ctx = testContext();
			await seedPost(ctx, SLUG, harbourPost());
			const line = `${LIGHTHOUSE}.`;
			const now = Date.now() / 1000;
			const madeLast = download(ctx, "b.png", midjourneyPng(line, JOB_A, { made: newer }));
			const madeFirst = download(ctx, "a.png", midjourneyPng(line, JOB_B, { made: older }));
			utimesSync(madeLast, now - 60, now - 60);
			utimesSync(madeFirst, now, now);

			// WHEN they are imported
			const result = await run(importFolder(ctx));

			// THEN the one Midjourney made last is the beat's image
			expect(result.imported.find((i) => i.current)?.from).toBe(madeLast);
		},
	);
});

describe("image import's next step", () => {
	const pending = (prompt: string) => ({
		provider: "fake-images",
		model: "fake-fast",
		requestId: "r",
		statusUrl: "memory://r/status",
		responseUrl: "memory://r",
		inputHash: "h",
		seed: seedOf(SLUG, { index: 1 } as Beats[number]),
		ledgerId: "l",
		prompt,
	});

	/** Exports the post `items`, then imports beat 0's download. */
	const importedFirst = async (ctx: Context, items: Beats) => {
		await seedUpToDate(ctx, SLUG, harbourPost(items, { audio: AUDIO }));
		await run(exportLines(ctx));
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);
		return run(importFolder(ctx));
	};

	/** What running the agent's step `step` would do: what a real run sends, or why it stops. */
	const planOfStep = (ctx: Context, step: NextStep | undefined) =>
		run(
			imageGenerate
				.run(
					{
						post: SLUG,
						beat: undefined,
						reroll: false,
						model: undefined,
						try: false,
						world: undefined,
						experiment: undefined,
						...step?.args,
					},
					ctx,
					{ dryRun: true, confirmed: false },
				)
				.pipe(Effect.provide(fakePorts())),
		);

	it("should fetch a paid image first, and send only the beats left to Midjourney", async () => {
		// GIVEN beat 1's paid image waiting, and beat 2 with nothing
		const ctx = testContext();
		const items = [
			beat(0, LIGHTHOUSE),
			beat(1, HARBOUR, { pending: pending(HARBOUR) }),
			beat(2, KITCHEN),
		];

		// WHEN beat 0's download is imported
		const result = await importedFirst(ctx, items);

		// THEN the first step fetches beat 1 alone, which costs nothing
		const [fetch, ...others] = result.nextSteps;
		expect(fetch).toMatchObject({ tool: "image_generate", args: { post: SLUG, beat: "1" } });
		expect(fetch?.args).not.toHaveProperty("dryRun");
		expect((await planOfStep(ctx, fetch)).planned).toEqual([
			expect.objectContaining({ beat: 1, action: "resume", estimateUsd: 0 }),
		]);
		// AND only beat 2 goes to Midjourney
		expect(others.map((step) => step.tool ?? step.by)).toEqual(["user", "image_export"]);
		expect(result.next).toContain("Beat 2 still needs a picture");
	});

	it.each([
		[
			"the next beat carries on from it",
			[
				beat(0, LIGHTHOUSE),
				beat(1, HARBOUR, { pending: pending(HARBOUR) }),
				beat(2, KITCHEN, { continues: true }),
			],
		],
		[
			"its prompt changed since the request",
			[beat(0, LIGHTHOUSE), beat(1, HARBOUR, { pending: pending(KITCHEN) }), beat(2, KITCHEN)],
		],
		[
			"the import changed the picture it carries on from",
			[
				beat(0, LIGHTHOUSE, { image: OLD_IMAGE }),
				beat(1, HARBOUR, {
					continues: true,
					pending: { ...pending(HARBOUR), references: [{ beat: 0, hash: OLD_IMAGE.hash }] },
				}),
				beat(2, KITCHEN),
			],
		],
	])("should ask for a dry run when fetching a paid image would also pay: %s", async (_, items) => {
		// GIVEN beat 1's paid image waiting, whose fetch also makes a new image
		const ctx = testContext();

		// WHEN beat 0's download is imported
		const result = await importedFirst(ctx, items);

		// THEN the step is a dry run that says it may pay, and it would
		const [fetch] = result.nextSteps;
		expect(fetch).toMatchObject({ tool: "image_generate", args: { beat: "1", dryRun: true } });
		expect(fetch?.note).toContain("pay");
		expect((await planOfStep(ctx, fetch)).estimateUsd).toBeGreaterThan(0);
	});

	it("should fetch a paid image alone when the beat after it shows the user's Midjourney picture", async () => {
		// GIVEN beat 0's paid image waiting, beat 1 carrying on from it, and beat 2 with nothing
		const ctx = testContext();
		const items = [
			beat(0, LIGHTHOUSE, {
				pending: { ...pending(LIGHTHOUSE), seed: seedOf(SLUG, { index: 0 } as Beats[number]) },
			}),
			beat(1, HARBOUR, { continues: true }),
			beat(2, KITCHEN),
		];
		await seedUpToDate(ctx, SLUG, harbourPost(items, { audio: AUDIO }));
		await run(exportLines(ctx));
		midjourneyDownload(ctx, HARBOUR, JOB_A);

		// WHEN beat 1's picture, made in Midjourney, is imported
		const [fetch] = (await run(importFolder(ctx))).nextSteps;

		// THEN the first step fetches beat 0 free, and never makes beat 1 again
		expect(fetch?.args).toMatchObject({ beat: "0" });
		expect(fetch?.args).not.toHaveProperty("dryRun");
		expect(
			(await planOfStep(ctx, fetch)).planned.map(({ beat, action }) => [beat, action]),
		).toEqual([[0, "resume"]]);
	});

	it("should give the post's own next step once only a paid image is left", async () => {
		// GIVEN beat 1's paid image waiting, and no other beat without a picture
		const ctx = testContext();
		const items = [beat(0, LIGHTHOUSE), beat(1, HARBOUR, { pending: pending(HARBOUR) })];

		// WHEN beat 0's download is imported
		const result = await importedFirst(ctx, items);

		// THEN it is what post show gives
		const own = await run(nextOf(ctx, await postOf(ctx)));
		expect(result.nextSteps).toEqual(own.nextSteps);
	});

	it("should give the post's own next step while an AI clip is being made", async () => {
		// GIVEN beat 1 whose AI clip is paid for and not fetched yet, and beat 2 with no picture
		const ctx = testContext();
		const clipRequest = {
			provider: "fake-clips",
			model: "fake-motion",
			requestId: "r",
			statusUrl: "memory://r/status",
			responseUrl: "memory://r",
			inputHash: "h",
			ledgerId: "l",
			usd: 0.3,
			prompt: "boats rock slowly",
			askedSec: 5,
			image: OLD_IMAGE.hash,
		};
		const items = [
			beat(0, LIGHTHOUSE),
			beat(1, HARBOUR, { image: OLD_IMAGE, clipRequest }),
			beat(2, KITCHEN),
		];

		// WHEN beat 0's download is imported
		const result = await importedFirst(ctx, items);

		// THEN it is what post show gives, which fetches the clip
		const own = await run(nextOf(ctx, await postOf(ctx)));
		expect(result.nextSteps).toEqual(own.nextSteps);
	});

	it("should send a script changed since its approval back to the user", async () => {
		// GIVEN beat 1's prompt edited after the export, and not approved again
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, harbourPost(undefined, { audio: AUDIO }));
		await run(exportLines(ctx));
		handEdit(ctx, SLUG, (post) => ({
			...post,
			beats: { ...(post["beats"] as object), items: [beat(0, LIGHTHOUSE), beat(1, KITCHEN)] },
		}));
		midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);

		// WHEN beat 0's download is imported
		const result = await run(importFolder(ctx));

		// THEN the next step is the user's approval, not an export that would be refused
		expect(result.nextSteps[0]).toMatchObject({ by: "user" });
		expect(result.nextSteps[0]?.cli).toContain("script approve");
	});

	it("should keep to Midjourney after a near-miss is placed by hand, and when nothing is new", async () => {
		// GIVEN an exported post with two beats to make
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, harbourPost(undefined, { audio: AUDIO }));
		await run(exportLines(ctx));
		const file = midjourneyDownload(ctx, "A lighthouse at dusk, seen from a boat", JOB_A);

		// WHEN the user puts a download on beat 0, and then the folder is imported again
		const placed = await run(
			imageImport.run({ post: SLUG, beat: 0, file, from: undefined }, ctx, MODE),
		);
		const again = await run(importFolder(ctx));

		// THEN both send beat 1 to Midjourney, not to a paid image
		for (const result of [placed, again]) {
			expect(result.next).toContain("Beat 1 still needs a picture");
			expect(result.nextSteps.map((step) => step.tool ?? step.by)).toEqual([
				"user",
				"image_export",
			]);
		}
	});
});

describe("image import of one file onto a named beat", () => {
	it("should not count a photo named with a UUID as made by AI", async () => {
		// GIVEN a photo named as a phone names it
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		const file = download(ctx, "6F9619FF-8B86-4D01-B42D-00CF4FC964FF.png", pngFile());

		// WHEN it is imported onto beat 0
		await run(imageImport.run({ post: SLUG, beat: 0, file, from: undefined }, ctx, MODE));

		// THEN beat 0 is the user's own
		expect(aiPartsOf(await postOf(ctx)).images).toEqual([]);
	});

	it("should record a Midjourney download as Midjourney's, and warn when it was made from another prompt", async () => {
		// GIVEN beat 1 named by hand for beat 0's download
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		const path = midjourneyDownload(ctx, LIGHTHOUSE, JOB_A);

		// WHEN it is imported onto beat 1
		const result = await run(
			imageImport.run({ post: SLUG, beat: 1, file: path, from: undefined }, ctx, MODE),
		);

		// THEN it is on beat 1, recorded as Midjourney's with the prompt it was made from
		expect(result.imported[0]).toMatchObject({ beat: 1, current: true, midjourney: true });
		expect(historyOf(postDir(ctx, SLUG))[0]).toMatchObject({
			provider: "midjourney",
			prompt: `${LIGHTHOUSE}.`,
		});
		// AND it warns that it was made from another prompt
		expect(result.warnings.some((w) => w.includes("made from another prompt than beat 1's"))).toBe(
			true,
		);
	});

	it("should take a short prompt's download onto the beat named, as made from its prompt", async () => {
		// GIVEN beat 0's prompt is short, and its download, which matching among beats can't place
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost([beat(0, "Rain on a window"), beat(1, HARBOUR)]));
		const path = download(
			ctx,
			"rain.png",
			midjourneyPng("Rain on a window. Style: soft film grain.", JOB_A),
		);

		// WHEN it is imported onto beat 0 by hand
		const result = await run(
			imageImport.run({ post: SLUG, beat: 0, file: path, from: undefined }, ctx, MODE),
		);

		// THEN it is recorded as made from beat 0's prompt, with no warning that it isn't
		expect(historyOf(postDir(ctx, SLUG))[0]).toMatchObject({ beat: 0, prompt: "Rain on a window" });
		expect(result.warnings.some((w) => w.includes("another prompt"))).toBe(false);
	});

	it("should warn that a photo not 9:16 will be stretched", async () => {
		// GIVEN a 4:3 photo
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		const path = download(
			ctx,
			"holiday.png",
			pngFile({ width: 1600, height: 1200, pixels: false }),
		);

		// WHEN it is imported onto beat 0
		const result = await run(
			imageImport.run({ post: SLUG, beat: 0, file: path, from: undefined }, ctx, MODE),
		);

		// THEN it is imported, with the warning
		expect(result.imported).toHaveLength(1);
		expect(
			result.warnings.some((w) => w.startsWith("Not 9:16, so the video will stretch it")),
		).toBe(true);
	});

	it("should refuse an animated picture", async () => {
		// GIVEN an animated WebP
		const ctx = testContext();
		await seedPost(ctx, SLUG, harbourPost());
		const path = download(ctx, "loop.webp", webpFile({ flags: 0x02 }));

		// WHEN it is imported onto beat 0
		const error = await runFailure(
			imageImport.run({ post: SLUG, beat: 0, file: path, from: undefined }, ctx, MODE),
		);

		// THEN it is refused: only a still picture can show
		expect(error.code).toBe("usage");
		expect(error.message).toContain("animated");
	});
});
