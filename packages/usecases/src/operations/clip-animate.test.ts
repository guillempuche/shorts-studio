import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Context, RunMode } from "@shorts-studio/manifest";
import {
	AttemptHistory,
	type Beat,
	mapBeats,
	markOf,
	type Post,
	postDir,
	readHistory,
	readPost,
	updatePost,
} from "@shorts-studio/manifest";
import { NOW, testContext } from "@shorts-studio/manifest/test";
import { Effect, Fiber, Struct } from "effect";
import { describe, expect, it, vi } from "vitest";
import { readLedger } from "../ledger.ts";
import { fakeClipMaker } from "../test/clip-maker.ts";
import { beatClip, fakeClipTools } from "../test/clip-tools.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { type PostFields, seedUpToDate, withDraft } from "../test/posts.ts";
import { attemptPick } from "./attempt.ts";
import { beatPlan } from "./beat.ts";
import { clipAnimate } from "./clip-animate.ts";
import { draftRender } from "./draft.ts";
import { imageGenerate } from "./image.ts";
import { postArchive } from "./lifecycle.ts";
import { postHistory } from "./post-history.ts";
import { postShow } from "./post-show.ts";

const SLUG = "2026-11-04-animate";
const REAL: RunMode = { dryRun: false, confirmed: true };
const DRY: RunMode = { dryRun: true, confirmed: false };

/** A post with an approved draft whose beats are `beats` (default: two of 2 s), each with an image. */
const draftWith = (beats?: ReadonlyArray<Pick<Beat, "start" | "end">>): PostFields => {
	const fields = withDraft();
	if (beats === undefined || fields.beats === undefined) return fields;
	const template = fields.beats.items[0] as Beat;
	return {
		...fields,
		beats: {
			...fields.beats,
			items: beats.map((b, index) => ({
				...template,
				...b,
				index,
				image: {
					...(template.image as NonNullable<Beat["image"]>),
					file: `images/beat-0${index}.jpg`,
				},
			})),
		},
	};
};

/** Seeds the post, then marks `marked` as the user's review would. */
const ready = async (
	ctx: Context,
	{
		beats,
		marked = [0],
	}: { beats?: ReadonlyArray<Pick<Beat, "start" | "end">>; marked?: ReadonlyArray<number> } = {},
) => {
	await seedUpToDate(ctx, SLUG, draftWith(beats));
	await change(ctx, (post) => ({
		...post,
		marks: (post.beats?.items ?? [])
			.filter((b) => marked.includes(b.index))
			.map((b) => markOf(b, NOW.toISOString())),
	}));
	const maker = fakeClipMaker();
	const tools = fakeClipTools();
	return { maker, tools, ports: fakePorts({ clipMaker: maker, clipTools: tools }) };
};

const change = (ctx: Context, edit: (post: Post) => Post) =>
	Effect.runPromise(updatePost(ctx, SLUG, "test", (post) => Effect.succeed(edit(post))));

const animate = (
	ctx: Context,
	fields: Partial<Parameters<typeof clipAnimate.run>[0]> = {},
	mode: RunMode = REAL,
) =>
	clipAnimate.run(
		{ post: SLUG, beat: 0, prompt: "slow push in", model: undefined, reroll: false, ...fields },
		ctx,
		mode,
	);

const beatOf = async (ctx: Context, index: number) =>
	(await Effect.runPromise(readPost(ctx, SLUG))).beats?.items.find((b) => b.index === index);

const ledgerOf = (ctx: Context) => Effect.runPromise(readLedger(ctx));

describe("clip animate", () => {
	it("should refuse a beat the user didn't mark in review, before spending", async () => {
		// GIVEN an approved draft where only beat 0 is marked
		const ctx = testContext();
		const { maker, ports } = await ready(ctx);

		// WHEN beat 1 is animated
		const error = await runFailure(animate(ctx, { beat: 1 }), ports);

		// THEN it's the user's step, and nothing was sent or reserved
		expect(error.code).toBe("needs-approval");
		expect(error.fix).toContain("--animate 1");
		expect(maker.submits).toHaveLength(0);
		expect(await ledgerOf(ctx)).toHaveLength(0);
	});

	it("should ask for the shortest length that covers a 6-second beat, and estimate it without spending", async () => {
		// GIVEN a marked beat 0 of 6 s, and a model that makes 5 s and 10 s clips at $0.10 a second
		const ctx = testContext();
		const { maker, ports } = await ready(ctx, {
			beats: [
				{ start: 0, end: 6 },
				{ start: 6, end: 8 },
			],
		});

		// WHEN its dry run runs
		const result = await run(animate(ctx, {}, DRY), ports);

		// THEN it plans a 10 s clip and estimates its cost
		expect(result).toMatchObject({ action: "generate", seconds: 10, dryRun: true });
		expect(result.estimateUsd).toBeCloseTo(1);
		// AND its next step is the real run, with --yes
		expect(result.nextSteps[0]).toMatchObject({ tool: "clip_animate", args: { beat: 0 } });
		expect(result.nextSteps[0]?.cli).toContain("--yes");
		// AND nothing was sent or reserved
		expect(maker.submits).toHaveLength(0);
		expect(await ledgerOf(ctx)).toHaveLength(0);
	});

	it("should put the clip on the beat, muted, with origin ai, and keep it as an attempt", async () => {
		// GIVEN a marked 2 s beat 0
		const ctx = testContext();
		const { maker, tools, ports } = await ready(ctx);

		// WHEN it's animated
		const result = await run(animate(ctx), ports);

		// THEN the model got the beat's image as a still, the motion and the 5 s asked for
		expect(maker.submits).toEqual([
			expect.objectContaining({ prompt: "slow push in", seconds: 5 }),
		]);
		expect(maker.submits[0]?.image).toMatch(/clips[\\/]still-beat-0\.jpg$/);
		// AND the video was converted like an imported clip, from its start
		expect(tools.conversions).toEqual([expect.objectContaining({ from: 0 })]);
		// AND the beat shows it, muted, made by AI from its image, holding nothing
		const beat = await beatOf(ctx, 0);
		expect(beat?.clip).toMatchObject({
			origin: "ai",
			sound: "mute",
			frames: 150,
			ai: { model: "fake-motion", prompt: "slow push in", image: "i0", askedSec: 5 },
		});
		expect(beat?.clip?.hold).toBeUndefined();
		expect(beat?.clipRequest).toBeUndefined();
		expect(result).toMatchObject({ action: "generate", hold: false });
		// AND its video is kept as a clip attempt, at what was reserved
		const [line] = await run(readHistory(ctx, SLUG), ports);
		expect(line).toMatchObject({ type: "attempt", job: "clip", beat: 0, image: "i0", usd: 0.5 });
		expect(line?.type === "attempt" && beat?.clip?.ai?.attempt === line.id).toBe(true);
		expect(existsSync(join(postDir(ctx, SLUG), line?.type === "attempt" ? line.file : ""))).toBe(
			true,
		);
		// AND the cost was reserved once and settled
		expect((await ledgerOf(ctx)).map((e) => e.type)).toEqual(["reserve", "settle"]);
		// AND the draft is out of date now
		expect(result.nextSteps[0]).toMatchObject({ tool: "draft_render" });
	});

	it("should keep a clip that arrives a little short, holding its last frame", async () => {
		// GIVEN a marked beat of 4.9 s, a model asked for 5 s, and a clip that arrives at 4.6 s
		const ctx = testContext();
		const { maker, ports } = await ready(ctx, {
			beats: [
				{ start: 0, end: 4.9 },
				{ start: 4.9, end: 6 },
			],
		});
		maker.shortBySec = 0.4;

		// WHEN beat 0 is animated
		const result = await run(animate(ctx), ports);

		// THEN it's on the beat, holding its last frame
		expect(result.hold).toBe(true);
		expect((await beatOf(ctx, 0))?.clip).toMatchObject({ hold: true, frames: 138 });
	});

	it("should keep a clip that arrives far too short as an attempt only", async () => {
		// GIVEN a marked 4.9 s beat, and a clip that arrives a second short
		const ctx = testContext();
		const { maker, ports } = await ready(ctx, {
			beats: [
				{ start: 0, end: 4.9 },
				{ start: 4.9, end: 6 },
			],
		});
		maker.shortBySec = 1;

		// WHEN beat 0 is animated
		const error = await runFailure(animate(ctx), ports);

		// THEN it fails naming the attempt, and the beat keeps its image with no clip
		expect(error.code).toBe("provider");
		expect(error.message).toContain("kept in the post's history");
		const beat = await beatOf(ctx, 0);
		expect(beat?.clip).toBeUndefined();
		expect(beat?.clipRequest).toBeUndefined();
		// AND the paid video is in the history
		expect(await run(readHistory(ctx, SLUG), ports)).toHaveLength(1);
	});

	it("should refuse a beat longer than every length the model makes, before spending", async () => {
		// GIVEN a marked 11 s beat, and a model whose longest clip is 10 s
		const ctx = testContext();
		const { maker, ports } = await ready(ctx, {
			beats: [
				{ start: 0, end: 11 },
				{ start: 11, end: 12 },
			],
		});

		// WHEN it's animated
		const error = await runFailure(animate(ctx), ports);

		// THEN it names the beat and the longest length, and nothing was sent
		expect(error.code).toBe("usage");
		expect(error.message).toContain("Beat 0 lasts 11 s");
		expect(error.message).toContain("longest clip is 10 s");
		expect(maker.submits).toHaveLength(0);
	});

	it("should fetch a request cut short instead of paying for it again", async () => {
		// GIVEN a marked beat, and a provider that doesn't answer yet
		const ctx = testContext();
		const { maker, ports } = await ready(ctx);
		maker.answer = "never";

		// WHEN the run is interrupted while it waits
		const fiber = Effect.runFork(animate(ctx).pipe(Effect.provide(ports)));
		await vi.waitUntil(() => maker.waits === 1);
		await Effect.runPromise(Fiber.interrupt(fiber));
		const saved = (await beatOf(ctx, 0))?.clipRequest;
		// AND it runs again, with no motion given, once the provider has the clip
		maker.answer = "video";
		const result = await run(animate(ctx, { prompt: undefined }), ports);

		// THEN the request was saved before waiting, and fetched free
		expect(saved?.requestId).toBe("clip-1");
		expect(result.action).toBe("resume");
		expect(maker.submits).toHaveLength(1);
		expect((await ledgerOf(ctx)).filter((e) => e.type === "reserve")).toHaveLength(1);
		expect((await beatOf(ctx, 0))?.clip?.ai?.prompt).toBe("slow push in");
	});

	it("should fetch a video from where its result said, once that result has expired", async () => {
		// GIVEN a marked beat whose video download drops after its result was read
		const ctx = testContext();
		const { maker, ports } = await ready(ctx);
		maker.downloadFails = 1;
		await runFailure(animate(ctx), ports);
		const saved = (await beatOf(ctx, 0))?.clipRequest;
		// AND a provider that no longer has the request's result
		maker.answer = "gone";

		// WHEN it runs again
		const result = await run(animate(ctx, { prompt: undefined }), ports);

		// THEN the request was saved with where its video is, and fetched from there
		expect(saved?.media?.url).toBe("memory://clip-1/video");
		expect(result.action).toBe("resume");
		expect(maker.results).toBe(1);
		// AND nothing new was sent or reserved
		expect(maker.submits).toHaveLength(1);
		expect((await ledgerOf(ctx)).filter((e) => e.type === "reserve")).toHaveLength(1);
		expect((await beatOf(ctx, 0))?.clip?.ai?.prompt).toBe("slow push in");
	});

	it("should remove a request the provider no longer has and keep its cost counted", async () => {
		// GIVEN a marked beat, and a provider whose requests expire before they're fetched
		const ctx = testContext();
		const { maker, ports } = await ready(ctx);
		maker.answer = "gone";

		// WHEN it's animated
		const error = await runFailure(animate(ctx), ports);

		// THEN it fails as a provider error that keeps the provider's words and says a new one pays
		expect(error.code).toBe("provider");
		expect(error.fix).toMatch(
			/^A new request pays again\. Then run clip animate .* it pays again\.$/,
		);
		// AND the request is gone from the beat, and its reservation settled, not released
		expect((await beatOf(ctx, 0))?.clipRequest).toBeUndefined();
		expect((await ledgerOf(ctx)).map((e) => e.type)).toEqual(["reserve", "settle"]);
	});

	it("should do nothing for a beat whose clip came from the same image, model and motion", async () => {
		// GIVEN a beat animated once
		const ctx = testContext();
		const { maker, ports } = await ready(ctx);
		await run(animate(ctx), ports);

		// WHEN it's animated again the same way, then with --reroll
		const again = await run(animate(ctx), ports);
		const rerolled = await run(animate(ctx, { reroll: true }), ports);

		// THEN only the reroll paid for another clip
		expect(again.action).toBe("skip");
		expect(rerolled.action).toBe("generate");
		expect(maker.submits).toHaveLength(2);
		expect(await run(readHistory(ctx, SLUG), ports)).toHaveLength(2);
	});

	it("should still animate a marked beat after the draft is rendered again", async () => {
		// GIVEN beats 0 and 1 marked, beat 0 animated, and the draft rendered again since
		const ctx = testContext();
		const { ports } = await ready(ctx, { marked: [0, 1] });
		await run(animate(ctx), ports);
		await change(ctx, (post) =>
			post.draft === undefined ? post : { ...post, draft: { ...post.draft, hash: "d2" } },
		);

		// WHEN beat 1 is animated
		const result = await run(animate(ctx, { beat: 1 }), ports);

		// THEN it runs
		expect(result.action).toBe("generate");
	});

	it("should refuse a marked beat that was cut differently since", async () => {
		// GIVEN beat 1 marked, then the beats cut again so beat 1 starts later
		const ctx = testContext();
		const { ports } = await ready(ctx, { marked: [1] });
		await change(
			ctx,
			(post) =>
				({
					...post,
					beats:
						post.beats === undefined
							? undefined
							: {
									...post.beats,
									items: post.beats.items.map((b) => (b.index === 1 ? { ...b, start: 2.5 } : b)),
								},
				}) as Post,
		);

		// WHEN beat 1 is animated
		const error = await runFailure(animate(ctx, { beat: 1 }), ports);

		// THEN it's the user's to mark again
		expect(error.code).toBe("needs-approval");
	});

	it("should refuse a beat that shows the user's own video", async () => {
		// GIVEN a marked beat with the user's own clip on it
		const ctx = testContext();
		const { maker, ports } = await ready(ctx);
		await change(
			ctx,
			(post) =>
				({
					...post,
					beats:
						post.beats === undefined
							? undefined
							: {
									...post.beats,
									items: post.beats.items.map((b) =>
										b.index === 0 ? { ...b, clip: beatClip() } : b,
									),
								},
				}) as Post,
		);

		// WHEN it's animated
		const error = await runFailure(animate(ctx), ports);

		// THEN it names clip remove, and nothing was sent
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain("clip remove");
		expect(maker.submits).toHaveLength(0);
	});

	it("should ask for the motion before sending a new request", async () => {
		// GIVEN a marked beat
		const ctx = testContext();
		const { maker, ports } = await ready(ctx);

		// WHEN it's animated without a prompt
		const error = await runFailure(animate(ctx, { prompt: "  " }), ports);

		// THEN it's a usage error naming --prompt
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--prompt");
		expect(maker.submits).toHaveLength(0);
	});
});

/** Beat 0 shows a new image now, as `image generate --reroll` would leave it. */
const newImageOnBeat0 = (ctx: Context) =>
	change(
		ctx,
		(post) =>
			({
				...post,
				beats:
					post.beats === undefined
						? undefined
						: {
								...post.beats,
								items: post.beats.items.map((b) =>
									b.index === 0 && b.image !== undefined
										? { ...b, image: { ...b.image, hash: "i0-new" } }
										: b,
								),
							},
			}) as Post,
	);

describe("an AI clip after its beat changes", () => {
	it("should be out of date once its image is made again, in post show and draft render", async () => {
		// GIVEN beat 0 animated, then its image made again
		const ctx = testContext();
		const { ports } = await ready(ctx);
		await run(animate(ctx), ports);
		await newImageOnBeat0(ctx);

		// WHEN the post is shown and the draft rendered
		const shown = await run(postShow.run({ post: SLUG }, ctx, REAL), ports);
		const error = await runFailure(draftRender.run({ post: SLUG, force: false }, ctx, REAL), ports);

		// THEN post show says beat 0's clip is out of date, naming clip animate
		expect(shown.next).toContain(
			"beat 0's AI clip was made from an image the beat no longer shows",
		);
		expect(shown.next).toContain("clip animate");
		// AND the draft isn't rendered
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain("clip remove");
	});

	it("should keep a request paid for from being dropped, and name the free fetch", async () => {
		// GIVEN beat 0's clip request saved and not fetched yet
		const ctx = testContext();
		const { maker, ports } = await ready(ctx);
		maker.answer = "never";
		const fiber = Effect.runFork(animate(ctx).pipe(Effect.provide(ports)));
		await vi.waitUntil(() => maker.waits === 1);
		await Effect.runPromise(Fiber.interrupt(fiber));

		// WHEN the beats are planned again, the post archived, and beat 0's image rerolled
		const planning = await runFailure(
			beatPlan.run({ post: SLUG, byMoment: false, force: true }, ctx, REAL),
			ports,
		);
		const archiving = await runFailure(postArchive.run({ post: SLUG }, ctx, REAL), ports);
		const rerolling = await runFailure(
			imageGenerate.run(
				{
					post: SLUG,
					beat: "0",
					reroll: true,
					model: undefined,
					try: false,
					world: undefined,
					experiment: undefined,
				},
				ctx,
				REAL,
			),
			ports,
		);
		const shown = await run(postShow.run({ post: SLUG }, ctx, REAL), ports);

		// THEN all three refuse, naming the run that finishes the clip at no cost
		for (const error of [planning, archiving, rerolling]) {
			expect(error.code).toBe("conflict");
			expect(error.fix).toContain(`clip animate --post ${SLUG} --beat 0`);
		}
		// AND post show's next step is that run
		expect(shown.nextSteps[0]).toMatchObject({
			tool: "clip_animate",
			args: { post: SLUG, beat: 0 },
		});
	});
});

describe("AI clips in the history", () => {
	it("should list clip attempts, and keep the beat's current clip when the post is archived", async () => {
		// GIVEN beat 0 animated twice, the second clip on the beat
		const ctx = testContext();
		const { ports } = await ready(ctx);
		await run(animate(ctx), ports);
		await run(animate(ctx, { reroll: true }), ports);

		// WHEN the history is shown, then the post archived
		const history = await run(postHistory.run({ post: SLUG, beat: "0" }, ctx, REAL), ports);
		await run(postArchive.run({ post: SLUG }, ctx, REAL), ports);

		// THEN both clips are listed as clips, the second current
		const clips = history.beats[0]?.attempts.filter((a) => a.job === "clip") ?? [];
		expect(clips.map((a) => a.current)).toEqual([false, true]);
		// AND archiving removed the first clip's video and kept the current one
		expect(existsSync(clips[0]?.file ?? "")).toBe(false);
		expect(existsSync(clips[1]?.file ?? "")).toBe(true);
	});

	it("should put an earlier clip back on its beat when the user picks it", async () => {
		// GIVEN beat 0 animated twice
		const ctx = testContext();
		const { ports } = await ready(ctx);
		await run(animate(ctx), ports);
		const first = (await beatOf(ctx, 0))?.clip?.ai?.attempt ?? "";
		await run(animate(ctx, { reroll: true }), ports);

		// WHEN the user picks the first clip
		const result = await run(attemptPick.run({ post: SLUG, attempt: first }, ctx, REAL), ports);

		// THEN the beat shows it again, and it's recorded as kept
		expect(result.beat).toBe(0);
		expect((await beatOf(ctx, 0))?.clip?.ai?.attempt).toBe(first);
		const verdicts = (await run(readHistory(ctx, SLUG), ports)).filter((l) => l.type === "verdict");
		expect(verdicts).toEqual([expect.objectContaining({ attempt: first, verdict: "kept" })]);
	});

	it("should refuse to pick a clip made from an image the beat no longer shows", async () => {
		// GIVEN beat 0 animated, then its image made again
		const ctx = testContext();
		const { ports } = await ready(ctx);
		await run(animate(ctx), ports);
		const clip = (await beatOf(ctx, 0))?.clip?.ai?.attempt ?? "";
		await newImageOnBeat0(ctx);

		// WHEN the user picks that clip
		const error = await runFailure(
			attemptPick.run({ post: SLUG, attempt: clip }, ctx, REAL),
			ports,
		);

		// THEN nothing is picked
		expect(error.code).toBe("conflict");
		expect(error.message).toContain("no longer shows");
	});

	it("should refuse to pick a clip whose line doesn't record its image, motion and length", async () => {
		// GIVEN beat 0 animated, and a clip line written by hand without its image or length
		const ctx = testContext();
		const { ports } = await ready(ctx);
		await run(animate(ctx), ports);
		const [made] = await run(readHistory(ctx, SLUG), ports);
		if (made?.type !== "attempt") throw new Error("no attempt");
		const { image: _image, seconds: _seconds, ...bare } = made;
		await run(
			AttemptHistory.use((history) =>
				history.append(postDir(ctx, SLUG), [{ ...bare, id: "0123456789ab" }]),
			),
			ports,
		);

		// WHEN the user picks that hand-written clip
		const error = await runFailure(
			attemptPick.run({ post: SLUG, attempt: "0123456789ab" }, ctx, REAL),
			ports,
		);

		// THEN nothing is picked, and it says to animate the beat again
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain("clip animate");
	});
});

describe("an AI clip of a cropped photo", () => {
	/** Beat 0's picture, cropped at `x`. */
	const cropAt = (ctx: Context, x: number) =>
		change(ctx, (post) =>
			mapBeats(post, (beat) =>
				beat.index === 0 && beat.image !== undefined
					? { ...beat, image: { ...beat.image, focus: { x, y: 0.5 } } }
					: beat,
			),
		);

	it("should send only the part that shows, and be picked back only where the crop was", async () => {
		// GIVEN beat 0's photo cropped to its left edge, and animated
		const ctx = testContext();
		const { ports, tools } = await ready(ctx);
		await cropAt(ctx, 0);
		await run(animate(ctx), ports);
		const clip = (await beatOf(ctx, 0))?.clip?.ai?.attempt ?? "";

		// WHEN the clip is taken off, the crop moves, and the user picks the clip, then again once
		// the crop is back
		await change(ctx, (post) =>
			mapBeats(post, (beat) => (beat.index === 0 ? Struct.omit(beat, ["clip"]) : beat)),
		);
		await cropAt(ctx, 1);
		const pick = attemptPick.run({ post: SLUG, attempt: clip }, ctx, REAL);
		const moved = await runFailure(pick, ports);
		await cropAt(ctx, 0);
		await run(pick, ports);

		// THEN the still sent was cropped at the left edge
		expect(tools.stillFocuses).toEqual([{ x: 0, y: 0.5 }]);
		// AND the clip came back only with the crop it was made from
		expect(moved.code).toBe("conflict");
		// AND the refusal's step is the call that moves the crop back to where it was
		expect(moved.nextSteps).toMatchObject([
			{ tool: "image_crop", args: { post: SLUG, beat: 0, focus: "0,0.5" } },
		]);
		expect((await beatOf(ctx, 0))?.clip?.ai?.attempt).toBe(clip);
	});

	it("should keep a clip from before crops on the picture's centre, which it was sent", async () => {
		// GIVEN beat 0 animated before its photo had a crop
		const ctx = testContext();
		const { ports } = await ready(ctx);
		await run(animate(ctx), ports);
		const isOutOfDate = async () =>
			(await run(postShow.run({ post: SLUG }, ctx, REAL), ports)).next.includes(
				"made from an image the beat no longer shows",
			);

		// WHEN the photo is cropped at its centre, then at its edge
		await cropAt(ctx, 0.5);
		const centred = await isOutOfDate();
		await cropAt(ctx, 1);
		const moved = await isOutOfDate();

		// THEN only the second puts the clip out of date
		expect(centred).toBe(false);
		expect(moved).toBe(true);
	});
});
