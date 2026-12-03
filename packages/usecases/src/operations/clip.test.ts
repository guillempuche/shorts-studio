import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mapBeats } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { beatClip, fakeClipTools, PHONE_CLIP } from "../test/clip-tools.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { seedUpToDate, withDraft } from "../test/posts.ts";
import { clipImport, clipRemove } from "./clip.ts";

const SLUG = "2026-11-04-clips";
const MODE = { dryRun: false, confirmed: true } as const;

/** The user's own video, outside the posts folder. */
const userVideo = (ctx: Context, name = "walk.mov", bytes = "walking footage") => {
	const dir = join(ctx.paths.data, "footage");
	mkdirSync(dir, { recursive: true });
	const file = join(dir, name);
	writeFileSync(file, bytes);
	return file;
};

const importClip = (
	ctx: Context,
	fields: Partial<Parameters<typeof clipImport.run>[0]> & { readonly file: string },
) =>
	clipImport.run(
		{
			post: SLUG,
			beat: 1,
			origin: "mine",
			from: undefined,
			focus: undefined,
			sound: undefined,
			hold: false,
			...fields,
		},
		ctx,
		MODE,
	);

const beatOf = async (ctx: Context, index: number) =>
	(await Effect.runPromise(readPost(ctx, SLUG))).beats?.items.find((b) => b.index === index);

describe("clip import", () => {
	it("should convert the video once and put it on the beat, in place of its image", async () => {
		// GIVEN a post with two 2 s beats, and the user's 10 s video
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, withDraft());
		const tools = fakeClipTools();
		const file = userVideo(ctx);

		// WHEN it's imported on beat 1 from 2.5 s, focused left, with its sound under
		const result = await run(
			importClip(ctx, { file, from: 2.5, focus: "0.25,0.5", sound: "under" }),
			fakePorts({ clipTools: tools }),
		);

		// THEN one working copy is made in clips/, from 2.5 s
		expect(tools.conversions).toEqual([expect.objectContaining({ input: file, from: 2.5 })]);
		expect(existsSync(result.file)).toBe(true);
		expect(result.reused).toBe(false);
		// AND the beat records it, its image kept
		const beat = await beatOf(ctx, 1);
		expect(beat?.clip).toMatchObject({
			from: 2.5,
			frames: 225,
			focus: { x: 0.25, y: 0.5 },
			sound: "under",
			origin: "mine",
			source: "walk.mov",
			hasSound: true,
		});
		expect(beat?.clip?.file).toMatch(/^clips\/[0-9a-f]{16}-f75-c1\.mp4$/);
		expect(beat?.image).toBeDefined();
		// AND the draft is now out of date
		expect(result.nextSteps[0]).toMatchObject({ tool: "draft_render" });
	});

	it("should reuse the working copy of the same video from the same start", async () => {
		// GIVEN a video already imported on beat 1
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, withDraft());
		const tools = fakeClipTools();
		const file = userVideo(ctx);
		await run(importClip(ctx, { file, from: 1 }), fakePorts({ clipTools: tools }));

		// WHEN it's imported on beat 0 from the same start, given a hair differently
		const again = await run(
			importClip(ctx, { file, beat: 0, from: 1.0000001 }),
			fakePorts({ clipTools: tools }),
		);

		// THEN nothing is converted again, and both beats share the copy
		expect(tools.conversions).toHaveLength(1);
		expect(again.reused).toBe(true);
		expect((await beatOf(ctx, 0))?.clip?.file).toBe((await beatOf(ctx, 1))?.clip?.file);
	});

	it("should say how a landscape, small or HDR video will look", async () => {
		// GIVEN a landscape HDR video and a small portrait one
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, withDraft());
		const tools = fakeClipTools({
			probes: {
				"wide.mov": {
					...PHONE_CLIP,
					width: 1920,
					height: 1080,
					colours: { kind: "hdr", transfer: "hlg" },
				},
				"small.mov": { ...PHONE_CLIP, width: 720, height: 1280 },
			},
		});

		// WHEN each is imported
		const wide = await run(
			importClip(ctx, { file: userVideo(ctx, "wide.mov", "wide") }),
			fakePorts({ clipTools: tools }),
		);
		const small = await run(
			importClip(ctx, { file: userVideo(ctx, "small.mov", "small") }),
			fakePorts({ clipTools: tools }),
		);

		// THEN the notes say what the crop keeps, what's enlarged, and that HDR was converted
		expect(wide.notes).toEqual([
			"the crop keeps about 32 % of its width",
			"it's 1920×1080, so it's enlarged 1.8×",
			"it's HDR, converted to SDR",
		]);
		expect(small.notes).toEqual(["it's 720×1280, so it's enlarged 1.5×"]);
	});

	it("should refuse a file with no video, before converting anything", async () => {
		// GIVEN an audio file
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, withDraft());
		const tools = fakeClipTools({ probes: { "voice.m4a": undefined } });

		// WHEN it's imported as a clip
		const error = await runFailure(
			importClip(ctx, { file: userVideo(ctx, "voice.m4a") }),
			fakePorts({ clipTools: tools }),
		);

		// THEN it's a usage error, and nothing was converted
		expect(error.code).toBe("usage");
		expect(error.message).toContain("has no video");
		expect(tools.conversions).toEqual([]);
	});

	it("should refuse a clip shorter than its beat, naming the fixes", async () => {
		// GIVEN a 2 s beat and a 3 s video
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, withDraft());
		const tools = fakeClipTools({ probes: { "walk.mov": { ...PHONE_CLIP, durationSec: 3 } } });

		// WHEN it's imported from 1.5 s, leaving 1.5 s
		const error = await runFailure(
			importClip(ctx, { file: userVideo(ctx), from: 1.5 }),
			fakePorts({ clipTools: tools }),
		);

		// THEN it's refused, naming an earlier start, a shorter beat and --hold
		expect(error.code).toBe("usage");
		expect(error.message).toContain("Beat 1 lasts 2 s");
		expect(error.fix).toContain("--from 1");
		expect(error.fix).toContain("beat plan");
		expect(error.fix).toContain("--hold");
		expect(tools.conversions).toEqual([]);
	});

	it("should take a short clip with --hold", async () => {
		// GIVEN a 2 s beat and a 1 s video
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, withDraft());
		const tools = fakeClipTools({ probes: { "walk.mov": { ...PHONE_CLIP, durationSec: 1 } } });

		// WHEN it's imported with --hold
		await run(
			importClip(ctx, { file: userVideo(ctx), hold: true }),
			fakePorts({ clipTools: tools }),
		);

		// THEN the beat keeps its last frame for the rest
		expect((await beatOf(ctx, 1))?.clip).toMatchObject({ frames: 30, hold: true });
	});

	it("should refuse --sound under for a video with no sound", async () => {
		// GIVEN a silent video
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, withDraft());
		const tools = fakeClipTools({ probes: { "walk.mov": { ...PHONE_CLIP, hasSound: false } } });

		// WHEN it's imported with its sound under
		const error = await runFailure(
			importClip(ctx, { file: userVideo(ctx), sound: "under" }),
			fakePorts({ clipTools: tools }),
		);

		// THEN it says there's no sound
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("Leave --sound out");
	});

	it("should refuse colours it can't convert, and HDR without zscale, with missing-tool", async () => {
		// GIVEN Dolby Vision with no base layer, an HLG video, and an ffmpeg without zscale
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, withDraft());
		const tools = fakeClipTools({
			zscale: false,
			probes: {
				"dv5.mov": {
					...PHONE_CLIP,
					colours: { kind: "unknown", why: "it's Dolby Vision profile 5" },
				},
				"hlg.mov": { ...PHONE_CLIP, colours: { kind: "hdr", transfer: "hlg" } },
			},
		});

		// WHEN each is imported
		const dolbyVision = await runFailure(
			importClip(ctx, { file: userVideo(ctx, "dv5.mov") }),
			fakePorts({ clipTools: tools }),
		);
		const hlg = await runFailure(
			importClip(ctx, { file: userVideo(ctx, "hlg.mov") }),
			fakePorts({ clipTools: tools }),
		);

		// THEN both fail with missing-tool, and the beat keeps no clip
		expect(dolbyVision.code).toBe("missing-tool");
		expect(dolbyVision.fix).toContain("SDR");
		expect(hlg.code).toBe("missing-tool");
		expect((await beatOf(ctx, 1))?.clip).toBeUndefined();
	});

	it("should refuse a focus that isn't two fractions", async () => {
		// GIVEN a post and a video
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, withDraft());

		// WHEN it's imported with focus in pixels, or with one number
		for (const focus of ["540,960", "0.5"]) {
			const error = await runFailure(importClip(ctx, { file: userVideo(ctx), focus }));

			// THEN it's a usage error that says how to give it
			expect(error.code, focus).toBe("usage");
			expect(error.fix, focus).toContain("between 0 and 1");
		}
	});

	it("should refuse a start past the end of the video, and a beat that isn't there", async () => {
		// GIVEN a post with beats 0 and 1, and a 10 s video
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, withDraft());
		const file = userVideo(ctx);

		// WHEN it's imported from 12 s, then on beat 7
		const late = await runFailure(importClip(ctx, { file, from: 12 }));
		const nowhere = await runFailure(importClip(ctx, { file, beat: 7 }));

		// THEN both are usage errors
		expect(late.code).toBe("usage");
		expect(late.message).toContain("past the end");
		expect(nowhere.code).toBe("usage");
	});

	it("should keep the copy and change nothing when the beats were cut again meanwhile", async () => {
		// GIVEN a conversion that waits, and a re-cut of the beats while it does
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, withDraft());
		let release = () => {};
		const tools = fakeClipTools({ until: new Promise<void>((done) => (release = done)) });
		const importing = run(
			importClip(ctx, { file: userVideo(ctx) }),
			fakePorts({ clipTools: tools }),
		)
			.then(() => undefined)
			.catch((error: unknown) => error);
		await expect.poll(() => tools.inFlight).toBe(1);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(mapBeats(post, (b) => (b.index === 1 ? { ...b, start: 2.5 } : b))),
			),
		);

		// WHEN the conversion finishes
		release();
		const error = await importing;

		// THEN the import fails with conflict, and the working copy stays for the next try
		expect(error).toMatchObject({ code: "conflict" });
		expect((await beatOf(ctx, 1))?.clip).toBeUndefined();
		expect(readdirSync(join(postDir(ctx, SLUG), "clips"))).toHaveLength(1);
	});

	it("should convert in a render slot, under the post's render lock", async () => {
		// GIVEN a conversion that waits, and render.slots at 1
		const ctx = testContext({ config: { render: { slots: 1 } } });
		await seedUpToDate(ctx, SLUG, withDraft());
		let release = () => {};
		const tools = fakeClipTools({ until: new Promise<void>((done) => (release = done)) });
		const importing = run(
			importClip(ctx, { file: userVideo(ctx) }),
			fakePorts({ clipTools: tools }),
		);
		await expect.poll(() => tools.inFlight).toBe(1);

		// WHEN the render slots and the post's render lock are looked at
		const slots = readdirSync(join(ctx.paths.cache, "slots"));
		const renderLock = existsSync(join(postDir(ctx, SLUG), "render.lock"));
		release();
		await importing;

		// THEN the conversion held the one render slot and the post's render lock
		expect(slots).toEqual(["render-0.lock"]);
		expect(renderLock).toBe(true);
	});
});

describe("clip remove", () => {
	it("should take the clip off and keep its working copy", async () => {
		// GIVEN beat 1 with a clip
		const ctx = testContext();
		const fields = withDraft();
		await seedUpToDate(ctx, SLUG, {
			...fields,
			beats: {
				inputHash: "b",
				items: (fields.beats?.items ?? []).map((b) =>
					b.index === 1 ? { ...b, clip: beatClip() } : b,
				),
			},
		});

		// WHEN it's removed, then removed again
		const first = await run(clipRemove.run({ post: SLUG, beat: 1 }, ctx, MODE));
		const second = await run(clipRemove.run({ post: SLUG, beat: 1 }, ctx, MODE));

		// THEN the beat shows its image again, the copy stays, and the second run changes nothing
		expect(first.removed).toBe(true);
		expect((await beatOf(ctx, 1))?.clip).toBeUndefined();
		expect(existsSync(join(postDir(ctx, SLUG), beatClip().file))).toBe(true);
		expect(second.removed).toBe(false);
	});
});
