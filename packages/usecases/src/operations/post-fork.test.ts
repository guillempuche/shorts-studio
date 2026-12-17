// `post fork`: a new post from another's story, carrying what's on screen and in the captions and
// none of the decisions, copying images at no cost, counted once in reports.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attemptsOf } from "@shorts-studio/domain/attempts";
import { type Beat, mapBeats, stageOf } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { readHistory } from "../history.ts";
import { readLedger } from "../ledger.ts";
import { AttemptHistory } from "../manifest/ports.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { readPostView } from "../review-page/view.ts";
import { beatClip } from "../test/clip-tools.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { generateImages } from "../test/images.ts";
import {
	approveAsIs,
	type PostFields,
	readyForImages,
	seedUpToDate,
	withDraft,
} from "../test/posts.ts";
import { seedWorld } from "../test/worlds.ts";
import { attemptReport } from "./attempt.ts";
import { postFork } from "./post-fork.ts";

const SOURCE = "2026-12-11-grandma";
const MODE = { dryRun: false, confirmed: true } as const;

/** `fields` with each beat changed by `change`. */
const withBeats = (fields: PostFields, change: (beat: Beat) => Beat): PostFields =>
	fields.beats === undefined
		? fields
		: { ...fields, beats: { ...fields.beats, items: fields.beats.items.map(change) } };

/** Changes each beat of `slug`'s post.json, as a later command would. */
const editBeats = (ctx: Context, slug: string, change: (beat: Beat) => Beat) =>
	Effect.runPromise(
		updatePost(ctx, slug, "test", (post) => Effect.succeed(mapBeats(post, change))),
	);

const drafted = withDraft();
const AUDIO = drafted.audio as NonNullable<PostFields["audio"]>;

/** An approved, reviewed and published post whose two beats have images, and its caption fixed. */
const liked: PostFields = {
	// Its images were made in its world.
	...withBeats(drafted, (beat) =>
		beat.image === undefined ? beat : { ...beat, image: { ...beat.image, world: "daylight" } },
	),
	mode: "storyteller",
	world: "daylight",
	review: { decision: "approve", at: "2026-12-11T20:00:00.000Z", draftHash: "d1" },
	published: [
		{ platform: "instagram", url: "https://example.invalid/p/1", at: "2026-12-11T21:00:00.000Z" },
	],
	captionEdits: {
		transcriptHash: "t",
		words: [{ word: 0, from: "one", text: "One" }],
		breaks: { added: [1], removed: [] },
	},
};

const ready = async (fields: PostFields = liked) => {
	const ctx = testContext();
	seedWorld(ctx, "daylight", { style: "soft daylight" });
	seedWorld(ctx, "dream", { style: "pastel haze" });
	await seedUpToDate(ctx, SOURCE, fields);
	writeOwnFiles(ctx, SOURCE);
	return ctx;
};

/** The script, audio and transcript files a post made by the commands has. */
const writeOwnFiles = (ctx: Context, slug: string) => {
	for (const file of ["script.md", "audio/audio.m4a", "transcript.json"]) {
		mkdirSync(dirname(join(postDir(ctx, slug), file)), { recursive: true });
		writeFileSync(join(postDir(ctx, slug), file), file);
	}
};

const fork = (ctx: Context, post: string, world?: string) =>
	run(postFork.run({ from: SOURCE, post, world }, ctx, MODE));

const read = (ctx: Context, slug: string) => Effect.runPromise(readPost(ctx, slug));

describe("post fork", () => {
	it("should start a new post from the source's story, naming the source", async () => {
		// GIVEN a post the user liked
		const ctx = await ready();

		// WHEN it is forked
		const { slug } = await fork(ctx, "grandma-night");

		// THEN the fork has the same audio, transcript, beats, brand, world and mode, and names its source
		const [source, copy] = [await read(ctx, SOURCE), await read(ctx, slug)];
		expect(copy.forkedFrom).toBe(SOURCE);
		expect([copy.audio?.hash, copy.transcript?.hash, copy.mode, copy.world]).toEqual([
			source.audio?.hash,
			source.transcript?.hash,
			"storyteller",
			"daylight",
		]);
		expect(copy.beats?.items.map((beat) => [beat.text, beat.prompt])).toEqual(
			source.beats?.items.map((beat) => [beat.text, beat.prompt]),
		);
		expect(copy.captionEdits).toEqual(source.captionEdits);
		expect(existsSync(join(postDir(ctx, slug), source.audio?.file ?? ""))).toBe(true);
	});

	it("should carry none of the source's decisions", async () => {
		// GIVEN a source whose script and draft were approved, and which was published
		const ctx = await ready();

		// WHEN it is forked
		const { slug } = await fork(ctx, "grandma-night");

		// THEN the fork waits for the user's approval of its script, with no draft, review or record
		const copy = await read(ctx, slug);
		expect(stageOf(copy)).toBe("script-ready");
		expect(copy.script).toEqual({ file: "script.md", hash: "s" });
		expect([copy.draft, copy.review, copy.published, copy.lookPicked]).toEqual([
			undefined,
			undefined,
			undefined,
			undefined,
		]);
	});

	it("should copy each current image at no cost, and reuse it once the fork is approved", async () => {
		// GIVEN a forked post, approved by the user as it stands
		const ctx = await ready();
		const { slug } = await fork(ctx, "grandma-night");
		await approveAsIs(ctx, slug);

		// WHEN its images are estimated
		const estimate = await run(generateImages(ctx, slug, {}, true), fakePorts());

		// THEN nothing needs making, nothing was reserved, and each copy is an attempt from the source
		expect(estimate.estimateUsd).toBe(0);
		expect(await Effect.runPromise(readLedger(ctx))).toEqual([]);
		const copies = attemptsOf(await run(readHistory(ctx, slug)));
		expect(copies.map((attempt) => [attempt.from, attempt.usd])).toEqual([
			[SOURCE, 0],
			[SOURCE, 0],
		]);
	});

	it("should make only a beat whose prompt changed after the fork", async () => {
		// GIVEN a fork whose beat 1 got a new prompt, approved
		const ctx = await ready();
		const { slug } = await fork(ctx, "grandma-night");
		await editBeats(ctx, slug, (beat) =>
			beat.index === 1 ? { ...beat, prompt: "a night sky" } : beat,
		);
		await approveAsIs(ctx, slug);

		// WHEN its images are estimated
		const estimate = await run(generateImages(ctx, slug, {}, true), fakePorts());

		// THEN only beat 1 is made
		expect(
			estimate.planned.filter((item) => item.action === "generate").map((item) => item.beat),
		).toEqual([1]);
	});

	it("should draw every beat in another world when asked", async () => {
		// GIVEN a source whose beat 1 has its own world
		const ctx = await ready(
			withBeats(liked, (beat) => (beat.index === 1 ? { ...beat, world: "daylight" } : beat)),
		);

		// WHEN it is forked into dream
		const { slug } = await fork(ctx, "grandma-dream", "dream");

		// THEN the fork is in dream, and no beat keeps a world of its own
		const copy = await read(ctx, slug);
		expect(copy.world).toBe("dream");
		expect(copy.beats?.items.map((beat) => beat.world)).toEqual([undefined, undefined]);
	});

	it("should refuse an unknown world, creating nothing", async () => {
		// GIVEN a source
		const ctx = await ready();

		// WHEN it is forked into a misspelt world
		const error = await runFailure(
			postFork.run({ from: SOURCE, post: "x", world: "dreem" }, ctx, MODE),
		);

		// THEN it fails with usage, suggesting the closest world, and no post was made
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("dream");
		expect(existsSync(postDir(ctx, "2026-11-04-x"))).toBe(false);
	});

	it("should refuse a slug already taken, changing nothing", async () => {
		// GIVEN a source and a fork of it
		const ctx = await ready();
		const { slug } = await fork(ctx, "grandma-night");
		const before = (await read(ctx, slug)).revision;

		// WHEN it is forked to the same slug again
		const error = await runFailure(
			postFork.run({ from: SOURCE, post: slug, world: undefined }, ctx, MODE),
		);

		// THEN it fails with conflict and the fork is as it was
		expect(error.code).toBe("conflict");
		expect((await read(ctx, slug)).revision).toBe(before);
	});

	it("should refuse a source with a request still waiting at a provider", async () => {
		// GIVEN a source whose beat 0 has a request paid for and not fetched
		const ctx = await ready();
		await editBeats(ctx, SOURCE, (beat) =>
			beat.index === 0
				? {
						...beat,
						pending: {
							provider: "fake-images",
							model: "fake-fast",
							requestId: "req-1",
							statusUrl: "memory://req-1/status",
							responseUrl: "memory://req-1",
							inputHash: "h",
							seed: 1,
							ledgerId: "l1",
						},
					}
				: beat,
		);

		// WHEN it is forked
		const error = await runFailure(
			postFork.run({ from: SOURCE, post: "x", world: undefined }, ctx, MODE),
		);

		// THEN it fails with conflict, naming the free fetch
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain("image generate --post 2026-12-11-grandma --beat 0");
	});

	it("should say a source that doesn't exist isn't there", async () => {
		// GIVEN no such post
		const ctx = testContext();

		// WHEN it is forked
		const error = await runFailure(
			postFork.run({ from: "2026-12-11-nobody", post: "x", world: undefined }, ctx, MODE),
		);

		// THEN it is not found, and no folder was made for it
		expect(error.code).toBe("not-found");
		expect(existsSync(postDir(ctx, "2026-12-11-nobody"))).toBe(false);
	});

	it("should keep a post made before modes a creator post, whatever the person's mode", async () => {
		// GIVEN a source with no mode, and a person who is now a storyteller
		const { mode: _, ...older } = liked;
		const ctx = await ready(older);
		const storyteller = { ...ctx, config: { mode: "storyteller" as const } };

		// WHEN it is forked
		const { slug } = await run(
			postFork.run({ from: SOURCE, post: "older", world: undefined }, storyteller, MODE),
		);

		// THEN the fork is a creator post, as its source reads
		expect((await read(ctx, slug)).mode).toBe("creator");
	});

	it("should fork an archived post", async () => {
		// GIVEN an archived source
		const ctx = await ready({ ...liked, archivedAt: "2026-12-12T09:00:00.000Z" });

		// WHEN it is forked
		const { slug } = await fork(ctx, "grandma-again");

		// THEN the fork is a post of its own, not archived
		expect((await read(ctx, slug)).archivedAt).toBeUndefined();
	});

	it("should carry the user's own clip with its settings", async () => {
		// GIVEN a source whose beat 1 shows the user's clip, muted and focused left
		const clip = beatClip({ focus: { x: 0.2, y: 0.5 }, sound: "mute" });
		const ctx = await ready(
			withBeats(liked, (beat) => (beat.index === 1 ? { ...beat, clip } : beat)),
		);
		mkdirSync(join(postDir(ctx, SOURCE), "clips"), { recursive: true });
		writeFileSync(join(postDir(ctx, SOURCE), clip.file), "footage");

		// WHEN it is forked
		const { slug } = await fork(ctx, "grandma-night");

		// THEN the fork's beat 1 shows the same clip, its file copied
		expect((await read(ctx, slug)).beats?.items[1]?.clip).toEqual(clip);
		expect(existsSync(join(postDir(ctx, slug), clip.file))).toBe(true);
	});

	it("should copy a picked look as the opening's own image, not a look to pick again", async () => {
		// GIVEN a source whose opening is a look the user picked
		const ctx = await ready();
		const id = "abcdefabcdef";
		await Effect.runPromise(
			AttemptHistory.use((history) =>
				history.append(postDir(ctx, SOURCE), [
					{
						type: "attempt",
						id,
						at: "2026-12-11T09:00:00.000Z",
						job: "image",
						beat: 0,
						source: "generated",
						provider: "fake-images",
						model: "fake-fast",
						seed: 1,
						prompt: "a door",
						world: "daylight",
						usd: 0.01,
						file: "images/beat-00.jpg",
						hash: "i0",
						inputHash: "h0",
						tried: true,
						offered: true,
					},
				]),
			).pipe(Effect.provide(fakePorts())),
		);
		await editBeats(ctx, SOURCE, (beat) =>
			beat.index === 0 && beat.image !== undefined
				? { ...beat, image: { ...beat.image, attempt: id, picked: true } }
				: beat,
		);

		// WHEN it is forked
		const { slug } = await fork(ctx, "grandma-night");

		// THEN the copy is neither an offer nor a try, and the fork's card has no look to pick
		const [copy] = attemptsOf(await run(readHistory(ctx, slug))).filter((a) => a.beat === 0);
		expect([copy?.offered, copy?.tried]).toEqual([undefined, undefined]);
		const view = await run(readPostView(ctx, slug));
		expect(view.entries.map((entry) => entry.kind)).not.toContain("look");
	});

	it("should keep a voiced post's kept voice-over and its bed, without their attempts", async () => {
		// GIVEN a source whose kept voice-over and bed were made by attempts
		const ctx = await ready({
			...liked,
			audio: { ...(liked.audio ?? AUDIO), attempt: "aaaaaaaaaaaa" },
			music: {
				file: "audio/music-bbbbbbbbbbbb.m4a",
				hash: "m",
				origin: "ai",
				durationSec: 4,
				source: "music",
				attempt: "bbbbbbbbbbbb",
				forVoice: "aaaaaaaaaaaa",
			},
		});
		writeFileSync(join(postDir(ctx, SOURCE), "audio/music-bbbbbbbbbbbb.m4a"), "bed");

		// WHEN it is forked
		const { slug } = await fork(ctx, "grandma-night");

		// THEN the fork's audio and bed are the kept ones, tied to no attempt
		const copy = await read(ctx, slug);
		expect([copy.audio?.hash, copy.audio?.attempt]).toEqual(["a", undefined]);
		expect([copy.music?.hash, copy.music?.attempt, copy.music?.forVoice]).toEqual([
			"m",
			undefined,
			undefined,
		]);
	});

	it("should count an image forked twice once, on the post that paid for it", async () => {
		// GIVEN a post whose images were paid for here, then forked twice
		const ctx = await ready();
		const paid = testContext({ paths: ctx.paths });
		await seedUpToDate(paid, "2026-12-11-paid", readyForImages());
		writeOwnFiles(paid, "2026-12-11-paid");
		await run(generateImages(paid, "2026-12-11-paid"), fakePorts());
		for (const name of ["one", "two"]) {
			await run(postFork.run({ from: "2026-12-11-paid", post: name, world: undefined }, ctx, MODE));
		}

		// WHEN attempts are reported across every post
		const report = await run(
			attemptReport.run({ by: "model", post: undefined, experiment: undefined }, ctx, MODE),
		);

		// THEN the two images made count once each, with their cost
		const images = report.rows.find((row) => row.job === "image");
		expect(images?.attempts).toBe(2);
		expect(images?.spentUsd).toBeCloseTo(0.02);
	});
});
