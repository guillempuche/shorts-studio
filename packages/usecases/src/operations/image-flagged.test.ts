import { rmSync } from "node:fs";
import { join } from "node:path";
import type { AttemptLine } from "@shorts-studio/domain/attempts";
import { mapBeats } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { readLedger } from "../ledger.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { testContext } from "../test/context.ts";
import { type FakeImageMaker, fakeImageMaker, fakePorts, run, runFailure } from "../test/fakes.ts";
import { historyOf } from "../test/history.ts";
import { generateImages, type ImageFlags, leaveRequestSaved } from "../test/images.ts";
import { approveAsIs, type PostFields, seedUpToDate, withDraft } from "../test/posts.ts";
import { draftRender } from "./draft.ts";
import { imageGenerate } from "./image.ts";
import { postHistory } from "./post-history.ts";
import { postShow } from "./post-show.ts";

const SLUG = "2026-12-06-doors";
const MODE = { dryRun: false, confirmed: true };

/** Speech, its transcript and two beats with prompts and no images yet, approved as they stand. */
const beforeImages = (): PostFields => {
	const { draft: _draft, ...fields } = withDraft();
	const items = (fields.beats?.items ?? []).map(({ image: _image, ...beat }) => beat);
	return { ...fields, beats: { inputHash: "b", items } };
};

/** A post ready for images, and an image provider whose safety checker flags `flagged` requests. */
const ready = async (
	{ flagged = [] }: { readonly flagged?: ReadonlyArray<number> } = {},
	ctx: Context = testContext(),
) => {
	await seedUpToDate(ctx, SLUG, beforeImages());
	await approveAsIs(ctx, SLUG);
	const maker: FakeImageMaker = fakeImageMaker();
	for (const request of flagged) maker.flag.add(request);
	return { ctx, maker, ports: fakePorts({ imageMaker: maker }) };
};

const generate = (ctx: Context, flags: ImageFlags = {}, dryRun = false) =>
	generateImages(ctx, SLUG, flags, dryRun);

const beatOf = async (ctx: Context, index: number) =>
	(await Effect.runPromise(readPost(ctx, SLUG))).beats?.items.find((b) => b.index === index);

const attempts = (ctx: Context): ReadonlyArray<AttemptLine> =>
	historyOf(postDir(ctx, SLUG)).filter((line): line is AttemptLine => line.type === "attempt");

describe("image generate, when the safety checker flags an image", () => {
	it("should keep the flagged image as an attempt, off the beat, with its cost counted", async () => {
		// GIVEN a provider that flags the first request, beat 0's
		const { ctx, ports } = await ready({ flagged: [1] });

		// WHEN every beat's image is generated
		const result = await run(generate(ctx), ports);

		// THEN the run names beat 0 as flagged
		expect(result.flagged).toEqual([0]);
		expect(imageGenerate.render?.(result) ?? "").toContain("The safety checker flagged beat 0");
		// AND history keeps beat 0's image as a flagged attempt
		const [flagged, placed] = attempts(ctx);
		expect(flagged).toMatchObject({ beat: 0, flagged: true });
		expect(placed?.flagged).toBeUndefined();
		// AND beat 0 has no image, but records the flag; beat 1 has its image
		const beat0 = await beatOf(ctx, 0);
		expect(beat0?.image).toBeUndefined();
		expect(beat0?.pending).toBeUndefined();
		expect(beat0?.flagged).toMatchObject({ attempt: flagged?.id, prompt: "a door" });
		expect((await beatOf(ctx, 1))?.image?.attempt).toBe(placed?.id);
		// AND both images' costs are settled, so the spend stays counted
		const ledger = await Effect.runPromise(readLedger(ctx));
		expect(ledger.filter((entry) => entry.type === "settle")).toHaveLength(2);
	});

	it("should skip the beat at no cost when the same request would be sent again", async () => {
		// GIVEN beat 0's image came back flagged
		const { ctx, maker, ports } = await ready({ flagged: [1] });
		await run(generate(ctx, { beat: "0" }), ports);

		// WHEN images are generated again, first as a dry run, with nothing changed
		const estimate = await run(generate(ctx, { beat: "0" }, true), ports);
		await run(generate(ctx, { beat: "0" }), ports);

		// THEN the dry run skips beat 0 at no cost and marks it flagged
		expect(estimate.planned).toEqual([
			expect.objectContaining({ beat: 0, action: "skip", estimateUsd: 0, flagged: true }),
		]);
		expect(imageGenerate.render?.(estimate) ?? "").toContain("Skipped beat 0");
		expect(imageGenerate.render?.(estimate) ?? "").toContain("skip 0 up to date");
		// AND the real run sends nothing
		expect(maker.submits).toHaveLength(1);
	});

	it("should send a new request with the next seed when the flagged beat is rerolled", async () => {
		// GIVEN beat 0's image came back flagged
		const { ctx, maker, ports } = await ready({ flagged: [1] });
		await run(generate(ctx, { beat: "0" }), ports);

		// WHEN beat 0 is rerolled
		const result = await run(generate(ctx, { beat: "0", reroll: true }), ports);

		// THEN a request with the next seed is sent, and its image goes on the beat
		expect(maker.submits).toHaveLength(2);
		expect(maker.submits[1]?.seed).toBe((maker.submits[0]?.seed ?? 0) + 1);
		expect(result.flagged).toEqual([]);
		const beat0 = await beatOf(ctx, 0);
		expect(beat0?.image?.attempt).toBe(attempts(ctx)[1]?.id);
		// AND the flag is cleared
		expect(beat0?.flagged).toBeUndefined();
	});

	it("should keep the beat's image when its reroll comes back flagged", async () => {
		// GIVEN beat 0 has an image, and the provider flags the next request
		const { ctx, maker, ports } = await ready();
		await run(generate(ctx, { beat: "0" }), ports);
		const before = (await beatOf(ctx, 0))?.image;
		maker.flag.add(2);

		// WHEN beat 0 is rerolled
		await run(generate(ctx, { beat: "0", reroll: true }), ports);

		// THEN beat 0 keeps its image, and records the flag for the new seed
		const beat0 = await beatOf(ctx, 0);
		expect(beat0?.image).toEqual(before);
		expect(beat0?.flagged).toMatchObject({ seed: maker.submits[1]?.seed });
	});

	it("should keep a flagged try beside the beat's image, without flagging the beat", async () => {
		// GIVEN beat 0 has an image, and the provider flags the next request
		const { ctx, maker, ports } = await ready();
		await run(generate(ctx, { beat: "0" }), ports);
		const before = await beatOf(ctx, 0);
		maker.flag.add(2);

		// WHEN fake-fine's image is tried on beat 0
		const result = await run(generate(ctx, { beat: "0", model: "fake-fine", try: true }), ports);

		// THEN history keeps it as a flagged try
		expect(attempts(ctx)[1]).toMatchObject({ tried: true, flagged: true });
		expect(result.flagged).toEqual([0]);
		// AND beat 0 is as it was
		expect(await beatOf(ctx, 0)).toEqual(before);
	});

	it("should flag the beat when its resumed request comes back flagged", async () => {
		// GIVEN beat 0's request paid for and saved, not fetched, which the provider flagged
		const { ctx, maker, ports } = await ready();
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "0" });
		maker.flag.add(1);

		// WHEN images are generated again, which resumes it
		await run(generate(ctx, { beat: "0" }), ports);

		// THEN beat 0 records the flag, and no new request was sent
		expect((await beatOf(ctx, 0))?.flagged).toMatchObject({ attempt: attempts(ctx)[0]?.id });
		expect(maker.submits).toHaveLength(1);
	});

	it("should place an older saved image when the beat's own request is skipped as flagged", async () => {
		// GIVEN beat 0's fake-fast image came back flagged, then a fake-fine request for it was
		// paid for and not fetched
		const { ctx, maker, ports } = await ready({ flagged: [1] });
		await run(generate(ctx, { beat: "0" }), ports);
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "0", model: "fake-fine" });

		// WHEN a plain run plans beat 0 with fake-fast again
		await run(generate(ctx, { beat: "0" }), ports);

		// THEN nothing new is sent, and the fetched fake-fine image goes on the beat
		expect(maker.submits).toHaveLength(2);
		const beat0 = await beatOf(ctx, 0);
		expect(beat0?.image?.model).toBe("fake-fine");
		expect(beat0?.flagged).toBeUndefined();
	});

	it("should not flag the beat for an older saved request fetched on the way", async () => {
		// GIVEN beat 0's fake-fast request saved and not fetched, which the provider flagged, and a
		// provider that refuses the next request
		const { ctx, maker, ports } = await ready();
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "0" });
		maker.flag.add(1);
		maker.refuse.add(2);

		// WHEN beat 0 gets a new prompt, approved, so its saved request no longer fits, and runs
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					mapBeats(post, (b) => (b.index === 0 ? { ...b, prompt: "a green door" } : b)),
				),
			),
		);
		await approveAsIs(ctx, SLUG);
		await runFailure(generate(ctx, { beat: "0" }), ports);

		// THEN the saved image is kept as a flagged attempt
		expect(attempts(ctx)[0]).toMatchObject({ model: "fake-fast", flagged: true });
		// AND beat 0 records no flag from it
		expect((await beatOf(ctx, 0))?.flagged).toBeUndefined();
	});
});

describe("next steps for a flagged beat", () => {
	it("should name the flagged beat with a new prompt or a reroll", async () => {
		// GIVEN beat 0's image came back flagged, and beat 1's didn't
		const { ctx, ports } = await ready({ flagged: [1] });
		await run(generate(ctx), ports);

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);

		// THEN its next steps name beat 0 as flagged, then a new prompt or a reroll
		expect(shown.nextSteps[0]?.note).toContain("flagged beat 0");
		expect(shown.nextSteps.slice(1)).toEqual([
			expect.objectContaining({ tool: "beat_set" }),
			expect.objectContaining({
				or: true,
				cli: `image generate --post ${SLUG} --beat 0 --reroll --dry-run`,
			}),
		]);
	});

	it("should not name a beat whose image still fits its prompt and seed", async () => {
		// GIVEN beat 0 has an image, and a request for it with fake-fine came back flagged
		const { ctx, maker, ports } = await ready();
		await run(generate(ctx), ports);
		maker.flag.add(3);
		await run(generate(ctx, { beat: "0", model: "fake-fine" }), ports);

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);

		// THEN no step names beat 0 as flagged
		expect(JSON.stringify(shown.nextSteps)).not.toContain("flagged");
		// AND beat 0 still shows its fake-fast image
		expect((await beatOf(ctx, 0))?.image?.model).toBe("fake-fast");
	});

	it("should name a flagged beat whose earlier image's file is gone", async () => {
		// GIVEN beat 0's reroll came back flagged, and then its earlier image's file was lost
		const { ctx, maker, ports } = await ready();
		await run(generate(ctx, { beat: "0" }), ports);
		maker.flag.add(2);
		await run(generate(ctx, { beat: "0", reroll: true }), ports);
		const earlier = (await beatOf(ctx, 0))?.image?.file ?? "";
		rmSync(join(postDir(ctx, SLUG), earlier));

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);

		// THEN it still names beat 0 as flagged, since a plain run would skip it
		expect(shown.nextSteps[0]?.note).toContain("flagged beat 0");
	});

	it("should resume a request in flight rather than name the beat as flagged", async () => {
		// GIVEN beat 0's image came back flagged, then a request for the same prompt and seed with
		// fake-fine was paid for and not fetched
		const { ctx, maker, ports } = await ready({ flagged: [1] });
		await run(generate(ctx, { beat: "0" }), ports);
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "0", model: "fake-fine" });

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);

		// THEN its next step fetches the saved request, and doesn't name beat 0 as flagged
		expect(JSON.stringify(shown.nextSteps)).not.toContain("flagged");
		expect(shown.nextSteps[0]?.tool).toBe("image_generate");
	});

	it("should go back to a plain image generate once the beat has another seed", async () => {
		// GIVEN beat 0's image came back flagged, then its reroll was sent and the provider gave up
		const { ctx, maker, ports } = await ready({ flagged: [1] });
		await run(generate(ctx, { beat: "0" }), ports);
		maker.answer = "ended";
		await runFailure(generate(ctx, { beat: "0", reroll: true }), ports);

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE), ports);

		// THEN it doesn't name beat 0 as flagged: a plain run sends the new seed
		expect(JSON.stringify(shown.nextSteps)).not.toContain("flagged");
		expect(shown.nextSteps[0]?.tool).toBe("image_generate");
	});

	it("should refuse to render a draft with a flagged beat, naming its fix", async () => {
		// GIVEN beat 0's image came back flagged, so it has none
		const { ctx, ports } = await ready({ flagged: [1] });
		await run(generate(ctx), ports);

		// WHEN the draft is rendered
		const error = await runFailure(draftRender.run({ post: SLUG, force: false }, ctx, MODE), ports);

		// THEN it renders nothing and names the reroll, not a plain image generate that would skip
		expect(error.fix).toContain("safety checker flagged beat 0");
		expect(error.fix).toContain(`image generate --post ${SLUG} --beat 0 --reroll --dry-run`);
		expect(error.fix).not.toContain("Make it first");
	});
});

describe("post history, with a flagged attempt", () => {
	it("should mark the flagged attempt, and not as the beat's image", async () => {
		// GIVEN beat 0's image came back flagged
		const { ctx, ports } = await ready({ flagged: [1] });
		await run(generate(ctx, { beat: "0" }), ports);

		// WHEN beat 0's history is shown
		const history = await run(postHistory.run({ post: SLUG, beat: "0" }, ctx, MODE), ports);

		// THEN its one attempt is flagged and not current
		expect(history.beats[0]?.attempts).toEqual([
			expect.objectContaining({ flagged: true, current: false }),
		]);
		// AND the text says so
		expect(postHistory.render?.(history) ?? "").toContain("  flagged");
	});
});
