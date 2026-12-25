import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { failurePastLockWait } from "@shorts-studio/kernel/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { characterFile, characterFolder } from "../characters.ts";
import { postDir, readPost } from "../post-store.ts";
import { planInputHash, recutInputHash } from "../story/freshness.ts";
import { seedCharacter } from "../test/characters.ts";
import { beatClip } from "../test/clip-tools.ts";
import { tempDir, testContext } from "../test/context.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import { type PostFields, seedPost } from "../test/posts.ts";
import { expectValidStep } from "../test/steps.ts";
import { beatPlan, beatSet } from "./beat.ts";

const SLUG = "2026-11-04-plan";
const MODE = { dryRun: false, confirmed: true } as const;

/** Beat 1's image request, sent and paid for, as `image generate` saves it before fetching. */
const SAVED_REQUEST = {
	provider: "fake-images",
	model: "fake-fast",
	requestId: "req-1",
	statusUrl: "memory://req-1/status",
	responseUrl: "memory://req-1",
	inputHash: "h1",
	seed: 1,
	ledgerId: "l1",
};

/** Music of 6 s, cut on a grid, and an old plan of two beats with prompts. */
const withOldPlan = (pending?: typeof SAVED_REQUEST): PostFields => ({
	audio: {
		file: "audio/audio.m4a",
		hash: "a",
		origin: "mine",
		kind: "music",
		durationSec: 6,
		source: "song.m4a",
	},
	beats: {
		inputHash: "old",
		items: [
			{ index: 0, start: 0, end: 3, text: "", prompt: "a red door" },
			{
				index: 1,
				start: 3,
				end: 6,
				text: "",
				prompt: "a blue sky",
				...(pending === undefined ? {} : { pending }),
			},
		],
	},
});

const plan = (ctx: ReturnType<typeof testContext>) =>
	beatPlan.run({ post: SLUG, byMoment: false, force: true }, ctx, MODE);

describe("beat plan", () => {
	it("should replace an old plan with --force", async () => {
		// GIVEN music and an old plan with prompts
		const ctx = testContext();
		await seedPost(ctx, SLUG, withOldPlan());

		// WHEN the beats are planned again with --force
		const result = await run(plan(ctx));

		// THEN the new beats have no prompts
		expect(result.skipped).toBe(false);
		expect(result.beats.every((b) => b.prompt === undefined)).toBe(true);
	});

	it("should record what the beats were cut from", async () => {
		// GIVEN music and an old plan
		const ctx = testContext();
		await seedPost(ctx, SLUG, withOldPlan());

		// WHEN the beats are planned again
		await run(plan(ctx));

		// THEN post.json records the audio's plan hash they were cut from
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect(post.beats?.sourceHash).toBe(planInputHash(post));
		expect(post.beats?.sourceHash).toBeDefined();
	});

	it("should refuse to replace a plan while a beat's image is paid for and not fetched", async () => {
		// GIVEN an old plan whose beat 1 has a request sent and saved, and not fetched yet
		const ctx = testContext();
		await seedPost(ctx, SLUG, withOldPlan(SAVED_REQUEST));

		// WHEN the beats are planned again with --force
		const error = await runFailure(plan(ctx));

		// THEN it fails with conflict, naming beat 1, and offers fetching it first
		expect(error.code).toBe("conflict");
		expect(error.message).toContain("Beat 1 has a request already paid for");
		expect(error.fix).toContain(`Run image generate --post ${SLUG} --beat 1 --model fake-fast`);
		// AND the old plan and its saved request stay
		const beats = (await Effect.runPromise(readPost(ctx, SLUG))).beats;
		expect(beats?.inputHash).toBe("old");
		expect(beats?.items[1]?.pending).toEqual(SAVED_REQUEST);
	});

	it("should wait while image generate runs on the post", async () => {
		// GIVEN music, an old plan, and a running image generate holding the post's images
		const ctx = testContext();
		await seedPost(ctx, SLUG, withOldPlan());
		const lockFile = join(postDir(ctx, SLUG), "images.lock");
		// Taken now, not at the test clock's date: a lock from before the machine started is stale.
		writeFileSync(
			lockFile,
			JSON.stringify({
				pid: process.pid,
				command: "image generate",
				since: new Date().toISOString(),
			}),
		);

		// WHEN the beats are planned again, and the lock stays busy past the wait
		const error = await failurePastLockWait(plan(ctx).pipe(Effect.provide(fakePorts())));

		// THEN it fails with conflict, naming image generate, and the old plan stays
		expect(error.code).toBe("conflict");
		expect(error.message).toContain('"image generate"');
		expect((await Effect.runPromise(readPost(ctx, SLUG))).beats?.inputHash).toBe("old");
	});
});

describe("beat plan, with clips", () => {
	/** The old plan's beats with clips and no prompts, each clip named by its beat. */
	const withClips = (): PostFields => {
		const fields = withOldPlan();
		const items = (fields.beats?.items ?? []).map(({ prompt: _, ...b }) => ({
			...b,
			clip: beatClip({ file: `clips/beat-${b.index}.mp4` }),
		}));
		return { ...fields, beats: { inputHash: "old", items } };
	};

	it("should keep a clip on the new beat that starts where its beat did", async () => {
		// GIVEN 6 s of music cut 0–3 and 3–6, a clip on each beat
		const ctx = testContext();
		await seedPost(ctx, SLUG, withClips());

		// WHEN the beats are planned again with --force, cutting the music into 2 s beats
		const result = await run(plan(ctx));

		// THEN beat 0's clip stays on the new beat 0, and beat 1's is dropped and named
		const beats = (await Effect.runPromise(readPost(ctx, SLUG))).beats?.items ?? [];
		expect(beats[0]?.clip?.file).toBe("clips/beat-0.mp4");
		expect(beats.slice(1).every((b) => b.clip === undefined)).toBe(true);
		expect(result.droppedClips).toEqual([{ beat: 1, file: "clips/beat-1.mp4" }]);
	});

	it("should refuse to drop a clip without --force, naming it", async () => {
		// GIVEN the same, cut from earlier audio, with no prompts to lose
		const ctx = testContext();
		await seedPost(ctx, SLUG, withClips());

		// WHEN the beats are planned again without --force
		const error = await runFailure(
			beatPlan.run({ post: SLUG, byMoment: false, force: false }, ctx, MODE),
		);

		// THEN nothing changes, and the error names beat 1's clip and --force
		expect(error.code).toBe("stale");
		expect(error.message).toContain("clip of beat 1");
		expect(error.fix).toContain(`beat plan --post ${SLUG} --force`);
		const beats = (await Effect.runPromise(readPost(ctx, SLUG))).beats?.items ?? [];
		expect(beats.map((b) => b.clip?.file)).toEqual(["clips/beat-0.mp4", "clips/beat-1.mp4"]);
	});
});

describe("beat plan, against the current transcript", () => {
	const SPEECH = "2026-11-04-speech";
	const speech = {
		file: "audio/audio.m4a",
		hash: "a2",
		origin: "mine" as const,
		kind: "speech" as const,
		durationSec: 4,
		source: "voice.m4a",
	};
	const transcript = (fields: { audioHash: string; hash?: string }) => ({
		file: "transcript.json",
		hash: fields.hash ?? "t1",
		inputHash: "ti",
		provider: "fake-transcriber",
		model: "fake-whisper",
		language: "en",
		audioHash: fields.audioHash,
	});
	const items = [
		{ index: 0, start: 0, end: 2, text: "one", moment: "hook" as const, prompt: "a red door" },
		{ index: 1, start: 2, end: 4, text: "two", moment: "payoff" as const, prompt: "a blue sky" },
	];
	/** Speech whose beats were cut from transcript t1 of audio a2, plainly or re-cut by moment. */
	const planned = (
		fields: {
			transcriptHash?: string;
			audioHash?: string;
			recut?: boolean;
			items?: Parameters<typeof recutInputHash>[1];
		} = {},
	) => {
		const beats = fields.items ?? items;
		const cutFrom = { audio: speech, transcript: transcript({ audioHash: "a2" }) };
		const source = planInputHash({
			manifestVersion: 1,
			slug: SPEECH,
			createdAt: "",
			revision: 1,
			...cutFrom,
		}) as string;
		return {
			audio: speech,
			transcript: transcript({
				audioHash: fields.audioHash ?? "a2",
				hash: fields.transcriptHash ?? "t1",
			}),
			beats: {
				inputHash: fields.recut ? recutInputHash(source, beats) : source,
				sourceHash: source,
				items: beats,
			},
		};
	};
	const planSpeech = (
		ctx: ReturnType<typeof testContext>,
		fields: { byMoment?: boolean; force?: boolean } = {},
	) =>
		beatPlan.run(
			{ post: SPEECH, byMoment: fields.byMoment ?? false, force: fields.force ?? false },
			ctx,
			MODE,
		);
	const revisionOf = async (ctx: ReturnType<typeof testContext>) =>
		(await Effect.runPromise(readPost(ctx, SPEECH))).revision;

	it("should refuse to plan from a transcript of other audio, naming audio transcribe", async () => {
		// GIVEN new audio imported after the transcript was made
		const ctx = testContext();
		await seedPost(ctx, SPEECH, planned({ audioHash: "a1" }));
		const before = await revisionOf(ctx);

		// WHEN the beats are planned
		const error = await runFailure(planSpeech(ctx, { force: true }));

		// THEN it fails with stale, naming audio transcribe, and nothing changes
		expect(error.code).toBe("stale");
		expect(error.fix).toContain(`audio transcribe --post ${SPEECH} --dry-run`);
		expect(await revisionOf(ctx)).toBe(before);
	});

	it("should keep a re-cut by moment when planned plainly", async () => {
		// GIVEN beats re-cut by moment from the current transcript
		const ctx = testContext();
		await seedPost(ctx, SPEECH, planned({ recut: true }));
		const before = await revisionOf(ctx);

		// WHEN the beats are planned without --by-moment
		const result = await run(planSpeech(ctx));

		// THEN the plan is up to date, and every beat and prompt is kept
		expect(result.skipped).toBe(true);
		expect(result.beats.map((b) => b.prompt)).toEqual(["a red door", "a blue sky"]);
		expect(await revisionOf(ctx)).toBe(before);
	});

	it("should refuse beats with prompts cut from an earlier transcript, counting what it drops", async () => {
		// GIVEN beats with two prompts, and the transcript made again with other words
		const ctx = testContext();
		await seedPost(ctx, SPEECH, planned({ transcriptHash: "t2" }));
		const before = await revisionOf(ctx);

		// WHEN the beats are planned without --force
		const error = await runFailure(planSpeech(ctx));

		// THEN it fails with stale, saying where they were cut from and how many prompts it drops
		expect(error.code).toBe("stale");
		expect(error.message).toContain("an earlier transcript");
		expect(error.message).toContain("2 prompts");
		expect(await revisionOf(ctx)).toBe(before);
	});

	it("should refuse to re-cut by moment a plan with one prompt, naming it in the singular", async () => {
		// GIVEN beats with moments from the current transcript, and a prompt on one of them
		const ctx = testContext();
		const onePrompt = [
			{ index: 0, start: 0, end: 2, text: "one", moment: "hook" as const, prompt: "a red door" },
			{ index: 1, start: 2, end: 4, text: "two", moment: "payoff" as const },
		];
		await seedPost(ctx, SPEECH, planned({ items: onePrompt }));
		const before = await revisionOf(ctx);

		// WHEN they're re-cut by moment without --force
		const error = await runFailure(planSpeech(ctx, { byMoment: true }));

		// THEN it fails with stale, counting the one prompt it would drop, and nothing changes
		expect(error.code).toBe("stale");
		expect(error.message).toContain("drops the plan's 1 prompt.");
		expect(await revisionOf(ctx)).toBe(before);
	});

	it("should refuse to re-cut by moment beats cut from an earlier transcript", async () => {
		// GIVEN beats with moments, and the transcript made again with other words
		const ctx = testContext();
		await seedPost(ctx, SPEECH, planned({ transcriptHash: "t2" }));
		const before = await revisionOf(ctx);

		// WHEN they're re-cut by moment, even with --force
		const error = await runFailure(planSpeech(ctx, { byMoment: true, force: true }));

		// THEN it fails with stale, naming the plain plan, and nothing changes
		expect(error.code).toBe("stale");
		expect(error.fix).toContain(`beat plan --post ${SPEECH} --force`);
		expect(await revisionOf(ctx)).toBe(before);
	});
});

describe("beat plan without what it needs", () => {
	it("should give the source_import step when the post has no audio, with the file to fill", async () => {
		// GIVEN a post with no audio
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN its beats are planned
		const error = await runFailure(
			beatPlan.run({ post: SLUG, byMoment: false, force: false }, ctx, MODE),
		);

		// THEN its first step imports the audio, with the file left for the agent to fill
		expect(error.code).toBe("not-found");
		expect(error.nextSteps[0]).toMatchObject({ by: "agent", tool: "source_import" });
		expect(error.nextSteps[0]?.fill).toContain("file");
		expectValidStep(error.nextSteps[0] ?? { by: "agent" }, "source_import");
		// AND the fix is written out in full
		expect(error.fix).not.toMatch(/…$/);
		expect(error.fix).toContain(`source import --post ${SLUG} --file <audio-or-video>`);
	});
});

describe("beat set", () => {
	const set = (
		ctx: ReturnType<typeof testContext>,
		input: Partial<{
			beats: ReadonlyArray<{ beat: number; prompt?: string; moment?: "hook" | "payoff" }>;
			from: string;
			beat: number;
			prompt: string;
		}>,
	) =>
		beatSet.run(
			{
				post: SLUG,
				beats: input.beats,
				from: input.from,
				beat: input.beat,
				prompt: input.prompt,
				moment: undefined,
				motion: undefined,
				characters: undefined,
				world: undefined,
				continues: undefined,
			},
			ctx,
			MODE,
		);
	const ready = async () => {
		const ctx = testContext();
		await seedPost(ctx, SLUG, withOldPlan());
		return ctx;
	};
	const postOf = (ctx: ReturnType<typeof testContext>) => Effect.runPromise(readPost(ctx, SLUG));

	it("should set beats passed inline", async () => {
		// GIVEN a post with two beats
		const ctx = await ready();

		// WHEN beat 0 gets a moment and a prompt inline
		await run(set(ctx, { beats: [{ beat: 0, moment: "hook", prompt: "a green door" }] }));

		// THEN beat 0 has them, and beat 1 is as it was
		const [first, second] = (await postOf(ctx)).beats?.items ?? [];
		expect(first).toMatchObject({ moment: "hook", prompt: "a green door" });
		expect(second?.prompt).toBe("a blue sky");
	});

	it("should save a prompt with a quality tag, a negative phrase or too many words, warning per beat", async () => {
		// GIVEN a post with two beats, and an image model in use that reads 6 words best
		const ctx = testContext({ config: { models: { "fake-fast": { promptWords: 6 } } } });
		await seedPost(ctx, SLUG, withOldPlan());

		// WHEN beat 0 gets a quality tag, and beat 1 a long prompt that forbids people
		const result = await run(
			set(ctx, {
				beats: [
					{ beat: 0, prompt: "masterpiece, a green door" },
					{ beat: 1, prompt: "a wide empty beach at dawn, no people, soft light" },
				],
			}),
		);

		// THEN both prompts are saved, and each warning names its beat
		const [first, second] = (await postOf(ctx)).beats?.items ?? [];
		expect(first?.prompt).toBe("masterpiece, a green door");
		expect(second?.prompt).toContain("no people");
		expect(result.warnings).toEqual([
			'Beat 0: "masterpiece" adds nothing: name the light, lens or film instead.',
			expect.stringMatching(/^Beat 1: "no people" may draw what it names/u),
			expect.stringMatching(/^Beat 1: 10 words, over the 6/u),
		]);
	});

	it("should refuse motion on a beat with a clip, in any form, changing nothing", async () => {
		// GIVEN beat 1 with a clip
		const ctx = testContext();
		const fields = withOldPlan();
		const items = (fields.beats?.items ?? []).map((b) =>
			b.index === 1 ? { ...b, clip: beatClip() } : b,
		);
		await seedPost(ctx, SLUG, { ...fields, beats: { inputHash: "old", items } });

		// WHEN its motion is set alone, and inline with beat 0's prompt
		const alone = await runFailure(
			beatSet.run(
				{
					post: SLUG,
					beats: undefined,
					from: undefined,
					beat: 1,
					prompt: undefined,
					moment: undefined,
					motion: "push-slow",
					characters: undefined,
					world: undefined,
					continues: undefined,
				},
				ctx,
				MODE,
			),
		);
		const inline = await runFailure(
			beatSet.run(
				{
					post: SLUG,
					beats: [
						{ beat: 0, prompt: "a green door" },
						{ beat: 1, motion: "pan-left" },
					],
					from: undefined,
					beat: undefined,
					prompt: undefined,
					moment: undefined,
					motion: undefined,
					characters: undefined,
					world: undefined,
					continues: undefined,
				},
				ctx,
				MODE,
			),
		);

		// THEN both exit 2, saying clip beats don't move, and nothing was saved
		for (const error of [alone, inline]) {
			expect(error.code).toBe("usage");
			expect(error.message).toContain("clip beats don't move");
		}
		expect((await postOf(ctx)).beats?.items[0]?.prompt).toBe("a red door");
	});

	it("should set beats from a JSON file", async () => {
		// GIVEN a post with two beats, and a file of settings
		const ctx = await ready();
		const file = join(tempDir(), "beats.json");
		writeFileSync(file, JSON.stringify([{ beat: 1, prompt: "a grey sky" }]));

		// WHEN the beats are set from it
		await run(set(ctx, { from: file }));

		// THEN beat 1 has the new prompt
		expect((await postOf(ctx)).beats?.items[1]?.prompt).toBe("a grey sky");
	});

	it("should set one beat's prompt", async () => {
		// GIVEN a post with two beats
		const ctx = await ready();

		// WHEN beat 1 gets a prompt
		await run(set(ctx, { beat: 1, prompt: "a grey sky" }));

		// THEN beat 1 has it
		expect((await postOf(ctx)).beats?.items[1]?.prompt).toBe("a grey sky");
	});

	it("should refuse two forms at once, changing nothing", async () => {
		// GIVEN a post with two beats
		const ctx = await ready();
		const before = (await postOf(ctx)).revision;

		// WHEN beats come inline and as one beat at once
		const error = await runFailure(
			set(ctx, { beats: [{ beat: 0, prompt: "x" }], beat: 1, prompt: "y" }),
		);

		// THEN it is a usage error naming the three forms, and nothing is saved
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--beats");
		expect(error.fix).toContain("--from");
		expect(error.fix).toContain("--beat <n>");
		expect((await postOf(ctx)).revision).toBe(before);
	});

	it("should refuse when nothing is given, naming the three forms", async () => {
		// GIVEN a post with two beats
		const ctx = await ready();

		// WHEN nothing is set
		const error = await runFailure(set(ctx, {}));

		// THEN it is a usage error naming each form
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--beats");
		expect(error.fix).toContain("--from <beats.json>");
	});

	it("should name the full path of a relative file that isn't there", async () => {
		// GIVEN a post with two beats
		const ctx = await ready();

		// WHEN the beats are set from a relative path with no file
		const error = await runFailure(set(ctx, { from: "missing-beats.json" }));

		// THEN it is not found, naming the full path it looked at
		expect(error.code).toBe("not-found");
		expect(error.message).toBe(`No file at ${resolve("missing-beats.json")}.`);
	});

	it("should refuse a blank prompt, keeping the one there", async () => {
		// GIVEN a post whose beat 0 has a prompt
		const ctx = await ready();
		const before = (await postOf(ctx)).revision;

		// WHEN beat 0 gets a prompt of spaces
		const error = await runFailure(set(ctx, { beat: 0, prompt: "   " }));

		// THEN it is a usage error naming beat 0, and nothing is saved
		expect(error.code).toBe("usage");
		expect(error.message).toContain("beat 0");
		expect((await postOf(ctx)).revision).toBe(before);
	});

	it("should refuse a beat named twice inline, changing nothing", async () => {
		// GIVEN a post with two beats
		const ctx = await ready();
		const before = (await postOf(ctx)).revision;

		// WHEN beat 1 is named twice
		const error = await runFailure(
			set(ctx, {
				beats: [
					{ beat: 1, prompt: "x" },
					{ beat: 1, moment: "payoff" },
				],
			}),
		);

		// THEN it is a usage error naming beat 1, and nothing is saved
		expect(error.code).toBe("usage");
		expect(error.message).toBe("Beat 1 is named more than once.");
		expect((await postOf(ctx)).revision).toBe(before);
	});

	it("should refuse a beat named twice in a file, and a key a beat doesn't take", async () => {
		// GIVEN a post with two beats, a file that names beat 0 twice, and one with a misspelt key
		const ctx = await ready();
		const before = (await postOf(ctx)).revision;
		const twice = join(tempDir(), "twice.json");
		writeFileSync(
			twice,
			JSON.stringify([
				{ beat: 0, prompt: "x" },
				{ beat: 0, prompt: "y" },
			]),
		);
		const misspelt = join(tempDir(), "misspelt.json");
		writeFileSync(misspelt, JSON.stringify([{ beat: 0, promt: "x" }]));

		// WHEN the beats are set from each
		const errors = [
			await runFailure(set(ctx, { from: twice })),
			await runFailure(set(ctx, { from: misspelt })),
		];

		// THEN both are usage errors, the second naming the key and the keys a beat takes
		expect(errors.map((error) => error.code)).toEqual(["usage", "usage"]);
		expect(errors[1]?.message).toContain("promt");
		expect(errors[1]?.message).toContain("It takes: beat, prompt, moment, motion");
		// AND nothing is saved
		expect((await postOf(ctx)).revision).toBe(before);
	});
});

describe("beat set, with characters", () => {
	const setCharacters = (ctx: ReturnType<typeof testContext>, beat: number, characters: string) =>
		beatSet.run(
			{
				post: SLUG,
				beats: undefined,
				from: undefined,
				beat,
				prompt: undefined,
				moment: undefined,
				motion: undefined,
				characters,
				world: undefined,
				continues: undefined,
			},
			ctx,
			MODE,
		);
	const postOf = (ctx: ReturnType<typeof testContext>) => Effect.runPromise(readPost(ctx, SLUG));

	it("should refuse a character with no pictures, suggesting the closest one, and save nothing", async () => {
		// GIVEN maria with pictures, and a post with beats
		const ctx = testContext();
		seedCharacter(ctx, "maria", "front");
		await seedPost(ctx, SLUG, withOldPlan());

		// WHEN beat 1 is given "mara"
		const error = await runFailure(setCharacters(ctx, 1, "mara"));

		// THEN it fails with usage, suggesting maria, and beat 1 names no one
		expect(error.code).toBe("usage");
		expect(error.fix).toContain('"maria"');
		expect((await postOf(ctx)).beats?.items[1]?.characters).toBeUndefined();
	});

	it("should refuse a character with traits and no pictures, or with a broken character.json elsewhere", async () => {
		// GIVEN maria with a picture, leo with traits only, and ana whose character.json is broken
		const ctx = testContext();
		seedCharacter(ctx, "maria", "front");
		seedCharacter(ctx, "ana", "front");
		mkdirSync(characterFolder(ctx, "leo"), { recursive: true });
		writeFileSync(characterFile(ctx, "leo"), '{"traits": "boy of ten"}');
		writeFileSync(characterFile(ctx, "ana"), "not json");
		await seedPost(ctx, SLUG, withOldPlan());

		// WHEN beat 1 is given leo, then maria
		const error = await runFailure(setCharacters(ctx, 1, "leo"));
		await run(setCharacters(ctx, 1, "maria"));

		// THEN leo is refused, having nothing for a model to keep, and maria is saved despite ana's file
		expect(error.code).toBe("usage");
		expect((await postOf(ctx)).beats?.items[1]?.characters).toEqual(["maria"]);
	});

	it("should name each character once, and clear them with an empty list", async () => {
		// GIVEN maria and leo with pictures, and a post with beats
		const ctx = testContext();
		seedCharacter(ctx, "maria", "front");
		seedCharacter(ctx, "leo", "front");
		await seedPost(ctx, SLUG, withOldPlan());

		// WHEN beat 1 is given maria twice and leo, then beat 1's characters are cleared
		await run(setCharacters(ctx, 1, "maria, leo,maria"));
		const cast = (await postOf(ctx)).beats?.items[1]?.characters;
		await run(setCharacters(ctx, 1, ""));

		// THEN it named each once, in order, and then none, without an empty list left behind
		expect(cast).toEqual(["maria", "leo"]);
		expect((await postOf(ctx)).beats?.items[1]).not.toHaveProperty("characters");
	});
});

describe("beat set, with nothing in it", () => {
	it.each([
		["an empty list", []],
		["a beat with nothing to set", [{ beat: 0 }]],
	] as const)("should refuse %s, changing nothing", async (_, beats) => {
		// GIVEN a post with two beats
		const ctx = testContext();
		await seedPost(ctx, SLUG, withOldPlan());
		const before = (await Effect.runPromise(readPost(ctx, SLUG))).revision;

		// WHEN beats are set from that list
		const error = await runFailure(
			beatSet.run(
				{
					post: SLUG,
					beats,
					from: undefined,
					beat: undefined,
					prompt: undefined,
					moment: undefined,
					motion: undefined,
					characters: undefined,
					world: undefined,
					continues: undefined,
				},
				ctx,
				MODE,
			),
		);

		// THEN it is a usage error, and nothing is saved
		expect(error.code).toBe("usage");
		expect((await Effect.runPromise(readPost(ctx, SLUG))).revision).toBe(before);
	});
});
