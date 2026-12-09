import { existsSync } from "node:fs";
import { join } from "node:path";
import type { AttemptLine } from "@shorts-studio/domain/attempts";
import { mapBeats } from "@shorts-studio/domain/post";
import { Effect, Struct } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { readLedger } from "../ledger.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { testContext } from "../test/context.ts";
import { type FakeImageMaker, fakeImageMaker, fakePorts, run, runFailure } from "../test/fakes.ts";
import { historyOf, sharedHistory } from "../test/history.ts";
import { generateImages, type ImageFlags, leaveRequestSaved } from "../test/images.ts";
import { readyForImages, seedPost } from "../test/posts.ts";

const SLUG = "2026-12-03-doors";

/** A post ready for images (approved script, two beats with prompts) and an image provider. */
const ready = async (ctx: Context = testContext(), maker: FakeImageMaker = fakeImageMaker()) => {
	await seedPost(ctx, SLUG, readyForImages());
	return { ctx, maker, ports: fakePorts({ imageMaker: maker }) };
};

const generate = (ctx: Context, flags: ImageFlags = {}, dryRun = false) =>
	generateImages(ctx, SLUG, flags, dryRun);

const postOf = (ctx: Context) => Effect.runPromise(readPost(ctx, SLUG));
const beat0 = async (ctx: Context) => (await postOf(ctx)).beats?.items[0];

/** The attempt lines of the post's history, in the order they were written. */
const attempts = (ctx: Context): ReadonlyArray<AttemptLine> =>
	historyOf(postDir(ctx, SLUG)).filter((line): line is AttemptLine => line.type === "attempt");

const reservations = async (ctx: Context) =>
	(await Effect.runPromise(readLedger(ctx))).filter((entry) => entry.type === "reserve");

describe("image generate, keeping every attempt", () => {
	it("should keep each rerolled image as an attempt with its own seed and file", async () => {
		// GIVEN beat 0's image made
		const { ctx, ports } = await ready();
		await run(generate(ctx, { beat: "0" }), ports);

		// WHEN beat 0 is rerolled twice
		await run(generate(ctx, { beat: "0", reroll: true }), ports);
		await run(generate(ctx, { beat: "0", reroll: true }), ports);

		// THEN the history holds three attempts for beat 0, each with its own seed and file
		const made = attempts(ctx);
		expect(made.map((a) => a.beat)).toEqual([0, 0, 0]);
		expect(new Set(made.map((a) => a.seed)).size).toBe(3);
		expect(new Set(made.map((a) => a.file)).size).toBe(3);
		// AND every file is still there
		for (const attempt of made) {
			expect(existsSync(join(postDir(ctx, SLUG), attempt.file))).toBe(true);
		}
		// AND the beat shows the latest, by its attempt
		expect((await beat0(ctx))?.image).toMatchObject({
			attempt: made[2]?.id,
			file: made[2]?.file,
		});
		// AND each records what made it and what it cost
		expect(made[0]).toMatchObject({
			job: "image",
			source: "generated",
			provider: "fake-images",
			model: "fake-fast",
			prompt: "a red door",
			usd: 0.01,
		});
	});

	it("should record an image made before history the first time it's replaced", async () => {
		// GIVEN beat 0's image made by an earlier version, which kept no history
		const { ctx, ports } = await ready();
		await run(generate(ctx, { beat: "0" }), ports);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					mapBeats(post, (b) =>
						b.image === undefined ? b : { ...b, image: Struct.omit(b.image, ["attempt"]) },
					),
				),
			),
		);
		sharedHistory.lines.delete(postDir(ctx, SLUG));
		const earlier = (await beat0(ctx))?.image;

		// WHEN beat 0 is rerolled
		await run(generate(ctx, { beat: "0", reroll: true }), ports);

		// THEN the earlier image is recorded first, as made before history, with its cost unknown
		const [before, made] = attempts(ctx);
		expect(before).toMatchObject({ before: true, file: earlier?.file, model: "fake-fast" });
		expect(before?.usd).toBeUndefined();
		// AND the new image follows it, and is the beat's
		expect((await beat0(ctx))?.image?.attempt).toBe(made?.id);
	});

	it("should keep a picked image when a run with another model plans the beat", async () => {
		// GIVEN beat 0's image made with fake-fine, then chosen by the user
		const { ctx, maker, ports } = await ready();
		await run(generate(ctx, { beat: "0", model: "fake-fine" }), ports);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					mapBeats(post, (b) =>
						b.image === undefined ? b : { ...b, image: { ...b.image, picked: true as const } },
					),
				),
			),
		);

		// WHEN a run with the default model plans every beat
		const result = await run(generate(ctx), ports);

		// THEN beat 0 keeps its image, and only beat 1 is made
		expect(result.planned.map((p) => p.action)).toEqual(["skip", "generate"]);
		expect(maker.submits.map((s) => s.endpoint)).toEqual(["fake/fine", "fake/fast"]);
	});
});

describe("image generate --try", () => {
	it("should make one image per model beside the beat's, each paid and recorded", async () => {
		// GIVEN beat 0's image made
		const { ctx, maker, ports } = await ready();
		await run(generate(ctx, { beat: "0" }), ports);
		const before = await beat0(ctx);

		// WHEN two models are tried on beat 0, tagged with an experiment
		const result = await run(
			generate(ctx, {
				beat: "0",
				model: "fake-fine,fake-fast",
				try: true,
				reroll: true,
				experiment: "doors",
			}),
			ports,
		);

		// THEN one request per model is sent, from the same prompt and seed
		const tries = maker.submits.slice(1);
		expect(tries.map((s) => s.endpoint)).toEqual(["fake/fine", "fake/fast"]);
		expect(new Set(tries.map((s) => s.seed)).size).toBe(1);
		// AND each reserved its own cost
		expect((await reservations(ctx)).map((r) => r.usd)).toEqual([0.01, 0.05, 0.01]);
		// AND each is an attempt tagged with the experiment, made by --try
		expect(attempts(ctx).slice(1)).toEqual([
			expect.objectContaining({ model: "fake-fine", tried: true, experiment: "doors" }),
			expect.objectContaining({ model: "fake-fast", tried: true, experiment: "doors" }),
		]);
		// AND beat 0's image and seed are as they were
		const after = await beat0(ctx);
		expect(after?.image).toEqual(before?.image);
		expect(after?.seed).toBe(before?.seed);
		expect(result.planned.map((p) => [p.model, p.action, p.tried])).toEqual([
			["fake-fine", "generate", true],
			["fake-fast", "generate", true],
		]);
	});

	it("should skip a model already tried at that prompt and seed, at no cost", async () => {
		// GIVEN fake-fine tried on beat 0
		const { ctx, maker, ports } = await ready();
		await run(generate(ctx, { beat: "0", model: "fake-fine", try: true }), ports);

		// WHEN the same try is planned again, with the default model too
		const dry = await run(
			generate(ctx, { beat: "0", model: "fake-fine,fake-fast", try: true }, true),
			ports,
		);

		// THEN only the default model would be sent
		expect(dry.planned.map((p) => [p.model, p.action])).toEqual([
			["fake-fine", "skip"],
			["fake-fast", "generate"],
		]);
		expect(dry.estimateUsd).toBe(0.01);
		expect(maker.submits).toHaveLength(1);
	});

	it("should refuse several models without --try, sending nothing", async () => {
		// GIVEN a post ready for images
		const { ctx, maker, ports } = await ready();

		// WHEN two models are asked for without --try
		const error = await runFailure(generate(ctx, { model: "fake-fine,fake-fast" }), ports);

		// THEN it's a usage error that names --try
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--try");
		expect(maker.submits).toHaveLength(0);
	});

	it("should leave the beat's seed alone when a try with --reroll is cut short", async () => {
		// GIVEN beat 0's image made
		const { ctx, maker, ports } = await ready();
		await run(generate(ctx, { beat: "0" }), ports);
		const seed = (await beat0(ctx))?.seed;

		// WHEN a try of the next seed is cut short after its request was sent
		await leaveRequestSaved(ctx, SLUG, maker, ports, {
			beat: "0",
			model: "fake-fine",
			try: true,
			reroll: true,
		});

		// THEN the request is saved as a try, and the beat keeps its seed
		const beat = await beat0(ctx);
		expect(beat?.pending).toMatchObject({ tried: true, model: "fake-fine" });
		expect(beat?.seed).toBe(seed);
	});

	it("should resume a try cut short, recording it beside the beat's image at no cost", async () => {
		// GIVEN fake-fine's try on beat 0 cut short after its request was sent
		const { ctx, maker, ports } = await ready();
		await run(generate(ctx, { beat: "0" }), ports);
		const image = (await beat0(ctx))?.image;
		await leaveRequestSaved(ctx, SLUG, maker, ports, {
			beat: "0",
			model: "fake-fine",
			try: true,
			reroll: true,
		});

		// WHEN the same try runs again
		const result = await run(
			generate(ctx, { beat: "0", model: "fake-fine", try: true, reroll: true }),
			ports,
		);

		// THEN it fetches the saved request instead of paying again
		expect(result.planned.map((p) => p.action)).toEqual(["resume"]);
		expect(maker.submits).toHaveLength(2);
		// AND records it as a try, with the beat's image unchanged
		expect(attempts(ctx).at(-1)).toMatchObject({ model: "fake-fine", tried: true });
		const beat = await beat0(ctx);
		expect(beat?.image).toEqual(image);
		expect(beat?.pending).toBeUndefined();
	});

	it("should keep a cut-short try when a plain run fetches it, beside the beat's image", async () => {
		// GIVEN beat 0's image made, then fake-fine's try on it cut short
		const { ctx, maker, ports } = await ready();
		await run(generate(ctx, { beat: "0" }), ports);
		const image = (await beat0(ctx))?.image;
		await leaveRequestSaved(ctx, SLUG, maker, ports, {
			beat: "0",
			model: "fake-fine",
			try: true,
			reroll: true,
		});

		// WHEN a plain run with the default model plans beat 0
		await run(generate(ctx, { beat: "0" }), ports);

		// THEN the paid try is fetched and kept as a try, sending nothing new
		expect(maker.submits).toHaveLength(2);
		expect(attempts(ctx).at(-1)).toMatchObject({ model: "fake-fine", tried: true });
		// AND the beat keeps its image
		expect((await beat0(ctx))?.image).toEqual(image);
	});

	it("should make a cut-short try the beat's image when a plain run asks for exactly it", async () => {
		// GIVEN a try of the default model on beat 0, which has no image yet, cut short
		const { ctx, maker, ports } = await ready();
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "0", try: true });

		// WHEN a plain run plans beat 0 with the same model and seed
		const result = await run(generate(ctx, { beat: "0" }), ports);

		// THEN it resumes that request instead of paying again, and makes it the beat's image
		expect(result.planned.map((p) => p.action)).toEqual(["resume"]);
		expect(maker.submits).toHaveLength(1);
		expect((await beat0(ctx))?.image?.attempt).toBe(attempts(ctx).at(-1)?.id);
	});

	it("should refuse to try on a beat whose own request isn't fetched yet", async () => {
		// GIVEN beat 0's plain request saved and not fetched
		const { ctx, maker, ports } = await ready();
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "0" });

		// WHEN a model is tried on beat 0
		const error = await runFailure(
			generate(ctx, { beat: "0", model: "fake-fine", try: true }),
			ports,
		);

		// THEN it's refused, naming the free fetch, which is a plain run
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain(`image generate --post ${SLUG} --beat 0`);
		expect(error.fix).not.toContain("--try");
		expect(maker.submits).toHaveLength(1);
	});

	it("should name the free fetch of a saved try with --try", async () => {
		// GIVEN fake-fine's try on beat 0 cut short
		const { ctx, maker, ports } = await ready();
		await run(generate(ctx, { beat: "0" }), ports);
		await leaveRequestSaved(ctx, SLUG, maker, ports, {
			beat: "0",
			model: "fake-fine",
			try: true,
			reroll: true,
		});

		// WHEN beat 0 is rerolled
		const error = await runFailure(generate(ctx, { beat: "0", reroll: true }), ports);

		// THEN the fix fetches the try as a try, with the model and seed it was sent with
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain(
			`image generate --post ${SLUG} --beat 0 --model fake-fine --try --reroll`,
		);
	});

	it("should name the try itself, not a run of every beat, when its request fails", async () => {
		// GIVEN a post with two beats without images, and a provider that gives up on requests
		const { ctx, maker, ports } = await ready();
		maker.answer = "ended";

		// WHEN fake-fine is tried on beat 0
		const error = await runFailure(
			generate(ctx, { beat: "0", model: "fake-fine", try: true }),
			ports,
		);

		// THEN the fix keeps the provider's words, then sends that try again, and nothing that
		// would make beat 1's image
		expect(error.fix).toBe(
			`Submit a new request. Run image generate --post ${SLUG} --beat 0 --model fake-fine --try --yes to send a new request.`,
		);
	});

	it("should plan the real try as the dry run's next step", async () => {
		// GIVEN a post ready for images
		const { ctx, ports } = await ready();

		// WHEN two models are tried on beat 1 as a dry run
		const dry = await run(
			generate(ctx, { beat: "1", model: "fake-fine,fake-fast", try: true, experiment: "x" }, true),
			ports,
		);

		// THEN it estimates both, and its next step is the same try for real
		expect(dry.estimateUsd).toBe(0.06);
		expect(dry.models).toEqual(["fake-fine", "fake-fast"]);
		expect(dry.nextSteps?.[0]).toMatchObject({
			tool: "image_generate",
			args: { post: SLUG, beat: "1", model: "fake-fine,fake-fast", try: true, experiment: "x" },
		});
	});

	it("should name the tries saved before a cap stopped the run", async () => {
		// GIVEN a post cap that fits one fake-fine image and not two
		const ctx = testContext({ config: { caps: { postUsd: 0.06 } } });
		const { maker, ports } = await ready(ctx);

		// WHEN fake-fine is tried on both beats
		const error = await runFailure(generate(ctx, { model: "fake-fine", try: true }), ports);

		// THEN the run stops at the cap, naming the try it saved
		expect(error.code).toBe("over-budget");
		expect(error.message).toMatch(/Saved before it stopped: beat \d with fake-fine\./);
		expect(maker.submits).toHaveLength(1);
	});
});
