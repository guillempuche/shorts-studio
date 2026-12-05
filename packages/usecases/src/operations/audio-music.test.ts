import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MUSIC, VOICE } from "@shorts-studio/domain/direction";
import { changesSinceApproval, type Post } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { readHistory } from "../history.ts";
import type { RunMode } from "../operation.ts";
import { postDir, readPost, updatePost } from "../post-store.ts";
import { fakeMusicMaker, fakeRhythmFinder, fakeVoiceMaker } from "../test/audio-makers.ts";
import { testContext } from "../test/context.ts";
import { fakeMediaTools, fakePorts, run, runFailure } from "../test/fakes.ts";
import { seedPost, seedUpToDate, withDraft } from "../test/posts.ts";
import { fakeRenderer } from "../test/renderer.ts";
import { audioMusic } from "./audio-music.ts";
import { audioVoice } from "./audio-voice.ts";
import { beatPlan } from "./beat.ts";
import { capcutExport } from "./capcut.ts";
import { draftRender } from "./draft.ts";
import { scriptApprove, scriptSet } from "./script.ts";

const SLUG = "2026-11-04-music";
const REAL: RunMode = { dryRun: false, confirmed: true };
const DRY: RunMode = { dryRun: true, confirmed: false };

/** A post whose script, asking for `music`, the user approved. */
const approved = async (ctx: Context, text: string, times?: ReadonlyArray<number>) => {
	await seedPost(ctx, SLUG);
	await run(scriptSet.run({ post: SLUG, text, file: undefined, hook: undefined }, ctx, REAL));
	await run(scriptApprove.run({ post: SLUG }, ctx, REAL));
	const maker = fakeMusicMaker();
	const media = fakeMediaTools({ durationSec: 8 });
	const ports = fakePorts({
		musicMaker: maker,
		mediaTools: media,
		voiceMaker: fakeVoiceMaker(),
		rhythmFinder: fakeRhythmFinder(times),
	});
	return { maker, media, ports };
};

const music = (ctx: Context, fields: { under?: boolean; seconds?: number }, mode: RunMode = REAL) =>
	audioMusic.run(
		{ post: SLUG, under: fields.under ?? false, seconds: fields.seconds, model: undefined },
		ctx,
		mode,
	);

const postOf = (ctx: Context): Promise<Post> => Effect.runPromise(readPost(ctx, SLUG));

describe("audio music", () => {
	it("should make the post's music from its script's music line, priced by the minute", async () => {
		// GIVEN an approved script that asks only for music
		const ctx = testContext();
		const { maker, media, ports } = await approved(
			ctx,
			"music: slow warm piano\nA story told in pictures.",
		);

		// WHEN 30 s of it is estimated, then made
		const estimate = await run(music(ctx, { seconds: 30 }, DRY), ports);
		await run(music(ctx, { seconds: 30 }), ports);

		// THEN it was priced as half a minute, and asked for as the script says
		expect(estimate.estimateUsd).toBeCloseTo(0.1);
		expect(maker.composed).toEqual([
			expect.objectContaining({ prompt: "slow warm piano", seconds: 30 }),
		]);
		// AND it's the post's audio, AI music at the mix's loudness, kept as an attempt
		expect(media.joins[0]?.lufs).toBe(MUSIC.lufs);
		const post = await postOf(ctx);
		expect(post.audio).toMatchObject({ kind: "music", origin: "ai", source: "audio music" });
		expect(changesSinceApproval(post)).toEqual([]);
		const [line] = await run(readHistory(ctx, SLUG), ports);
		expect(line).toMatchObject({ job: "music", track: "audio", seconds: 30 });
	});

	it("should put a bed under the voice-over, as long as it, quieter than the voice", async () => {
		// GIVEN an approved script with a voice and music, read aloud already (8 s)
		const ctx = testContext({
			brand: {
				voices: { narrator: { provider: "fake-voices", voiceId: "v-deep", languages: ["en"] } },
			},
		});
		const { maker, media, ports } = await approved(
			ctx,
			"voice: narrator\nmusic: soft strings\nHello there.",
		);
		await run(audioVoice.run({ post: SLUG }, ctx, REAL), ports);

		// WHEN the bed is made
		const result = await run(music(ctx, { under: true }), ports);

		// THEN it's a second longer than the voice, set under it, and on the post as its bed
		expect(maker.composed[0]?.seconds).toBe(9);
		expect(media.joins.at(-1)?.lufs).toBe(VOICE.lufs - MUSIC.underVoiceLu);
		expect(result.track).toBe("bed");
		expect((await postOf(ctx)).music).toMatchObject({ origin: "ai", source: "audio music" });
		// AND the voice-over's transcription is still next
		expect(result.nextSteps[0]).toMatchObject({ tool: "audio_transcribe" });
	});

	it("should mix the bed into the draft and into the CapCut export's clean draft, and copy it as music.m4a", async () => {
		// GIVEN a post with a voice-over and a bed, its beats and images made, its draft approved
		const ctx = testContext({
			brand: {
				voices: { narrator: { provider: "fake-voices", voiceId: "v-deep", languages: ["en"] } },
			},
		});
		const { ports: madePorts } = await approved(
			ctx,
			"voice: narrator\nmusic: soft strings\nHello there.",
		);
		await run(audioVoice.run({ post: SLUG }, ctx, REAL), madePorts);
		await run(music(ctx, { under: true }), madePorts);
		const made = await postOf(ctx);
		// A post of its own with that audio and bed, its images and draft made.
		const BED = "2026-11-04-bed";
		if (made.audio === undefined || made.music === undefined)
			throw new Error("no voice-over or bed");
		await seedUpToDate(ctx, BED, { ...withDraft(), audio: made.audio, music: made.music });
		for (const file of [made.audio?.file ?? "", made.music?.file ?? ""]) {
			mkdirSync(dirname(join(postDir(ctx, BED), file)), { recursive: true });
			writeFileSync(join(postDir(ctx, BED), file), "audio");
		}
		const renderer = fakeRenderer();
		const ports = fakePorts({ renderer, mediaTools: fakeMediaTools() });
		await run(draftRender.run({ post: BED, force: true }, ctx, REAL), ports);
		await Effect.runPromise(
			updatePost(ctx, BED, "test", (p) =>
				Effect.succeed(
					p.draft === undefined
						? p
						: {
								...p,
								review: {
									decision: "approve" as const,
									at: "2026-11-04T09:00:00.000Z",
									draftHash: p.draft.hash,
								},
							},
				),
			),
		);

		// WHEN it's exported for CapCut
		await run(capcutExport.run({ post: BED, mute: false }, ctx, REAL), ports);

		// THEN the draft and the clean draft were rendered with the bed
		const withBed = renderer.renders.filter((job) => job.music === made.music?.file);
		expect(withBed).toHaveLength(2);
		expect(withBed.map((job) => job.output)).toContain("capcut/draft-clean.mp4");
		// AND the CapCut folder has the bed as its own track
		expect(existsSync(join(postDir(ctx, BED), "capcut", "music.m4a"))).toBe(true);
	});

	it("should offer a new bed when the voice-over is made again", async () => {
		// GIVEN a voice-over with its bed, then the script changed, approved and read aloud again
		const ctx = testContext({
			brand: {
				voices: { narrator: { provider: "fake-voices", voiceId: "v-deep", languages: ["en"] } },
			},
		});
		const { ports } = await approved(ctx, "voice: narrator\nmusic: soft strings\nHello there.");
		await run(audioVoice.run({ post: SLUG }, ctx, REAL), ports);
		await run(music(ctx, { under: true }), ports);
		await run(
			scriptSet.run(
				{
					post: SLUG,
					text: "voice: narrator\nmusic: soft strings\nHello again.",
					file: undefined,
					hook: undefined,
				},
				ctx,
				REAL,
			),
		);
		await run(scriptApprove.run({ post: SLUG }, ctx, REAL));
		await run(audioVoice.run({ post: SLUG }, ctx, REAL), ports);

		// WHEN the bed is checked against the new voice-over
		const post = await postOf(ctx);

		// THEN the bed belongs to the earlier voice-over, so a new one is due
		expect(post.music?.forVoice).not.toBe(post.audio?.attempt);
	});

	it("should refuse a length the model doesn't make, before spending", async () => {
		// GIVEN an approved script asking for music, and a model that makes 3–120 s
		const ctx = testContext();
		const { maker, ports } = await approved(ctx, "music: slow warm piano\nA story.");

		// WHEN 10 minutes of it is asked for
		const error = await runFailure(music(ctx, { seconds: 600 }), ports);

		// THEN it names the range, and nothing was sent
		expect(error.code).toBe("usage");
		expect(error.message).toContain("3–120 s");
		expect(maker.composed).toHaveLength(0);
	});

	it("should refuse a script that names no music, saying what to add", async () => {
		// GIVEN an approved script without a music line
		const ctx = testContext();
		const { ports } = await approved(ctx, "A story.");

		// WHEN music is made
		const error = await runFailure(music(ctx, { seconds: 30 }), ports);

		// THEN it names the line
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("music:");
	});
});

describe("beat plan on music", () => {
	it("should cut the beats on the music's rhythm when its beat is found", async () => {
		// GIVEN 8 s of AI music at 120 BPM, its beats found every 0.5 s
		const ctx = testContext();
		const times = Array.from({ length: 16 }, (_, i) => i * 0.5);
		const { ports } = await approved(ctx, "music: drums\nA story.", times);
		await run(music(ctx, { seconds: 8 }), ports);

		// WHEN the beats are planned
		const result = await run(
			beatPlan.run({ post: SLUG, byMoment: false, force: false }, ctx, REAL),
			ports,
		);

		// THEN each beat is four musical beats long, and it says so
		expect(result.beats.map((beat) => beat.start)).toEqual([0, 2, 4, 6]);
		expect(result.rhythm).toBe("music");
	});

	it("should fall back to beats of equal length without a beat detector, and say so", async () => {
		// GIVEN 8 s of music, and no beat detector installed
		const ctx = testContext();
		const { ports } = await approved(ctx, "music: drums\nA story.");
		await run(music(ctx, { seconds: 8 }), ports);

		// WHEN the beats are planned
		const result = await run(
			beatPlan.run({ post: SLUG, byMoment: false, force: false }, ctx, REAL),
			ports,
		);

		// THEN they're of equal length, and it says why
		expect(result.rhythm).toBe("grid");
		const lengths = result.beats.map((beat) => beat.end - beat.start);
		expect(new Set(lengths.map((l) => l.toFixed(2))).size).toBe(1);
	});
});
