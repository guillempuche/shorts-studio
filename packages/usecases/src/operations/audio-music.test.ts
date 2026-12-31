import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MUSIC, VOICE } from "@shorts-studio/domain/audio/numbers";
import { hashBytes } from "@shorts-studio/kernel";
import type { Context, RunMode } from "@shorts-studio/manifest";
import {
	changesSinceApproval,
	type Post,
	postDir,
	readHistory,
	readPost,
	updatePost,
} from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { fakeMusicMaker, fakeRhythmFinder, fakeVoiceMaker } from "../test/audio-makers.ts";
import { fakeMediaTools, fakePorts, run, runFailure } from "../test/fakes.ts";
import { seedPost, seedUpToDate, withDraft } from "../test/posts.ts";
import { fakeRenderer } from "../test/renderer.ts";
import { expectValidStep } from "../test/steps.ts";
import { attemptPick } from "./attempt.ts";
import { audioMusic } from "./audio-music.ts";
import { audioVoice } from "./audio-voice.ts";
import { beatPlan } from "./beat.ts";
import { capcutExport } from "./capcut.ts";
import { draftRender } from "./draft.ts";
import { postFork } from "./post-fork.ts";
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
		await run(capcutExport.run({ post: BED, mute: false, project: false }, ctx, REAL), ports);

		// THEN the draft and the clean draft were rendered with the bed
		const withBed = renderer.renders.filter((job) => job.music === made.music?.file);
		expect(withBed).toHaveLength(2);
		expect(withBed.map((job) => job.output)).toContain(join("capcut", "draft-clean.mp4"));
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
		// GIVEN an approved script asking for music, and a model that makes 3–300 s
		const ctx = testContext();
		const { maker, ports } = await approved(ctx, "music: slow warm piano\nA story.");

		// WHEN 10 minutes of it is asked for
		const error = await runFailure(music(ctx, { seconds: 600 }), ports);

		// THEN it names the range, and nothing was sent
		expect(error.code).toBe("usage");
		expect(error.message).toContain("3–300 s");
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

describe("audio music, against the platforms' limits", () => {
	it("should warn on the dry run that 200 s of music runs past 180 s, with a shorter run to estimate", async () => {
		// GIVEN an approved script that asks only for music
		const ctx = testContext();
		const { maker, ports } = await approved(ctx, "music: slow warm piano\nA story in pictures.");

		// WHEN 200 s of it is estimated
		const estimate = await run(music(ctx, { seconds: 200 }, DRY), ports);

		// THEN nothing is spent, and it warns for YouTube and Instagram before anything is paid
		expect(maker.composed).toEqual([]);
		const [warning] = estimate.lengthWarnings ?? [];
		expect(warning).toMatchObject({ platform: "instagram", limitSec: 180, overSec: 20 });
		// AND the agent's fix is a dry run of music that fits
		expect(warning?.fix).toMatchObject({
			by: "agent",
			tool: "audio_music",
			args: { post: SLUG, seconds: 180, dryRun: true },
		});
		expectValidStep(warning?.fix ?? { by: "user" }, "audio music's fix");
	});

	it("should leave shorter music to the user once 200 s of it is paid for", async () => {
		// GIVEN an approved script that asks only for music
		const ctx = testContext();
		await approved(ctx, "music: slow warm piano\nA story in pictures.");
		const long = fakePorts({
			musicMaker: fakeMusicMaker(),
			mediaTools: fakeMediaTools({ durationSec: 200 }),
		});

		// WHEN 200 s of it is made
		const made = await run(music(ctx, { seconds: 200 }), long);

		// THEN it warns, and the fix is a dry run after asking the user: more music costs again
		expect(made.lengthWarnings?.[0]?.fix).toMatchObject({
			by: "agent",
			tool: "audio_music",
			args: { post: SLUG, seconds: 180, dryRun: true },
			note: expect.stringContaining("ask them first"),
		});
	});

	it("should leave a bed's length to its voice-over, which warned already", async () => {
		// GIVEN a 200 s voice-over from an approved script that also asks for music
		const ctx = testContext({
			brand: {
				voices: { narrator: { provider: "fake-voices", voiceId: "v-deep", languages: ["en"] } },
			},
		});
		await approved(ctx, "voice: narrator\nmusic: soft strings\nHello there.");
		const long = fakePorts({
			musicMaker: fakeMusicMaker(),
			voiceMaker: fakeVoiceMaker(),
			mediaTools: fakeMediaTools({ durationSec: 200 }),
		});
		await run(audioVoice.run({ post: SLUG }, ctx, REAL), long);

		// WHEN a bed is estimated under it
		const estimate = await run(music(ctx, { under: true }, DRY), long);

		// THEN the bed brings no warning of its own
		expect(estimate.track).toBe("bed");
		expect(estimate.lengthWarnings).toBeUndefined();
	});

	it("should give no length warning when the user picks a bed back", async () => {
		// GIVEN a 200 s voice-over with a bed under it
		const ctx = testContext({
			brand: {
				voices: { narrator: { provider: "fake-voices", voiceId: "v-deep", languages: ["en"] } },
			},
		});
		await approved(ctx, "voice: narrator\nmusic: soft strings\nHello there.");
		const long = fakePorts({
			musicMaker: fakeMusicMaker(),
			voiceMaker: fakeVoiceMaker(),
			mediaTools: fakeMediaTools({ durationSec: 200 }),
		});
		await run(audioVoice.run({ post: SLUG }, ctx, REAL), long);
		await run(music(ctx, { under: true }), long);
		const bed = (await postOf(ctx)).music?.attempt ?? "";

		// WHEN the user picks the bed
		const picked = await run(attemptPick.run({ post: SLUG, attempt: bed }, ctx, REAL), long);

		// THEN the bed's length warns about nothing: it's under the voice
		expect(picked.lengthWarnings).toBeUndefined();
	});
});

describe("audio music, never replacing a file", () => {
	it("should keep a copied post's bed when a new one is made for it", async () => {
		// GIVEN a post with a voice-over and a bed, and a fork of it, approved
		const ctx = testContext({
			brand: {
				voices: { narrator: { provider: "fake-voices", voiceId: "v-deep", languages: ["en"] } },
			},
		});
		const { maker, ports } = await approved(
			ctx,
			"voice: narrator\nmusic: soft strings\nHello there.",
		);
		await run(audioVoice.run({ post: SLUG }, ctx, REAL), ports);
		await run(music(ctx, { under: true }), ports);
		const { slug } = await run(
			postFork.run({ from: SLUG, post: "bed-again", world: undefined }, ctx, REAL),
			ports,
		);
		await run(scriptApprove.run({ post: slug }, ctx, REAL));
		const forked = await Effect.runPromise(readPost(ctx, slug));
		const inFork = (file: string | undefined) => join(postDir(ctx, slug), file ?? "");
		const copied = readFileSync(inFork(forked.music?.file), "utf8");

		// WHEN the fork's bed is made again, and the provider's new take is another
		const other = {
			...maker,
			compose: () => Effect.succeed(new TextEncoder().encode("another take")),
		};
		await run(
			audioMusic.run({ post: slug, under: true, seconds: undefined, model: undefined }, ctx, REAL),
			fakePorts({ musicMaker: other, mediaTools: fakeMediaTools({ durationSec: 8 }) }),
		);

		// THEN the copied bed is as it was
		expect(readFileSync(inFork(forked.music?.file), "utf8")).toBe(copied);
		// AND the fork plays the new take, from a file its record is true of
		const bed = (await Effect.runPromise(readPost(ctx, slug))).music;
		expect(readFileSync(inFork(bed?.file), "utf8")).toBe("another take");
		expect(bed?.hash).toBe(hashBytes(readFileSync(inFork(bed?.file))));
	});

	it("should play the take just paid for, though the earlier one is still there", async () => {
		// GIVEN music whose take, as it came from the provider, was deleted since
		const ctx = testContext();
		const { ports } = await approved(ctx, "music: slow warm piano\nA story.");
		const first = (await run(music(ctx, { seconds: 30 }), ports)).file ?? "";
		rmSync(join(postDir(ctx, SLUG), "audio", "music-parts"), { recursive: true });

		// WHEN it's made again, which pays for it again, and comes out different
		const other = {
			...fakeMusicMaker(),
			compose: () => Effect.succeed(new TextEncoder().encode("another take")),
		};
		const second = (await run(music(ctx, { seconds: 30 }), fakePorts({ musicMaker: other }))).file;

		// THEN the post plays the new take, and the earlier one is as it was
		expect(readFileSync(second ?? "", "utf8")).toBe("another take");
		expect(readFileSync(first, "utf8")).toContain("slow warm piano");
	});
});
