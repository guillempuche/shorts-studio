import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { hashBytes, keyFix } from "@shorts-studio/kernel";
import { failurePastLockWait } from "@shorts-studio/kernel/test";
import type { Context } from "@shorts-studio/manifest";
import { postDir, readPost, readTranscript } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { readLedger, spent } from "../ledger.ts";
import {
	type FakeTranscriber,
	fakePorts,
	fakeTranscriber,
	run,
	runFailure,
} from "../test/fakes.ts";
import { seedPost } from "../test/posts.ts";
import { audioTranscribe } from "./audio.ts";
import { sourceImport } from "./source.ts";

const SLUG = "2026-11-04-talk";
// Transcription needs no --yes, so these runs never confirm.
const MODE = { dryRun: false, confirmed: false } as const;

/** A post with two minutes of your own speech, and a transcriber that hears two words. */
const ready = async (
	ctx: Context = testContext(),
	transcriber: FakeTranscriber = fakeTranscriber(),
) => {
	await seedPost(ctx, SLUG, {
		audio: {
			file: "audio/audio.m4a",
			hash: "a",
			origin: "mine",
			kind: "speech",
			durationSec: 120,
			source: "talk.m4a",
		},
	});
	return { ctx, transcriber, ports: fakePorts({ transcriber }) };
};

const transcribe = (ctx: Context) =>
	audioTranscribe.run({ post: SLUG, language: undefined, force: false }, ctx, MODE);

const ledgerOf = (ctx: Context) => Effect.runPromise(readLedger(ctx));

/** Damages the ledger while a paid call runs, so the call's ledger line can't be closed. */
const damageLedger = (ctx: Context) =>
	Effect.sync(() => appendFileSync(join(ctx.paths.data, "ledger.jsonl"), "not json\n"));

describe("audio transcribe", () => {
	it("should write each word with its time, and record the transcript on the post", async () => {
		// GIVEN a post with audio
		const { ctx, ports } = await ready();

		// WHEN its audio is transcribed
		const result = await run(transcribe(ctx), ports);

		// THEN the transcript holds each word with its time
		const saved = await Effect.runPromise(readTranscript(ctx, SLUG));
		expect(saved.words.map((w) => w.text)).toEqual(["Hello", "there."]);
		expect(result.words).toBe(2);
		// AND the post records it, with the model that made it
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect(post.transcript).toMatchObject({ model: "fake-whisper", language: "en" });
	});

	it("should record the hash of the audio a transcript was made from", async () => {
		// GIVEN a post with audio whose hash is "a"
		const { ctx, ports } = await ready();

		// WHEN its audio is transcribed
		await run(transcribe(ctx), ports);

		// THEN post.json records that audio's hash with the transcript
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect(post.transcript?.audioHash).toBe("a");
	});

	it("should reserve the model's price for the audio's minutes, without asking for --yes", async () => {
		// GIVEN a post with 2 minutes of audio, and a model at $0.006 a minute
		const { ctx, ports } = await ready();

		// WHEN its audio is transcribed, without --yes
		await run(transcribe(ctx), ports);

		// THEN 2 minutes at $0.006 were reserved for the post, and settled
		const entries = await ledgerOf(ctx);
		expect(entries.map((e) => e.type)).toEqual(["reserve", "settle"]);
		expect(entries[0]).toMatchObject({
			post: SLUG,
			model: "fake-whisper",
			unit: "minute",
			units: 2,
			usdPerUnit: 0.006,
		});
		expect(spent(entries, { post: SLUG })).toBeCloseTo(0.012);
	});

	it("should stop before sending the audio when it would pass the daily cap", async () => {
		// GIVEN a post with 2 minutes of audio ($0.012), and a daily cap of $0.01
		const { ctx, transcriber, ports } = await ready(
			testContext({ config: { caps: { dailyUsd: 0.01 } } }),
		);

		// WHEN its audio is transcribed
		const error = await runFailure(transcribe(ctx), ports);

		// THEN it fails as over budget
		expect(error.code).toBe("over-budget");
		// AND nothing was sent, reserved or written
		expect(transcriber.calls).toHaveLength(0);
		expect(await ledgerOf(ctx)).toHaveLength(0);
		expect(existsSync(join(postDir(ctx, SLUG), "transcript.json"))).toBe(false);
	});

	it("should report the price of the audio's minutes on a dry run, and spend nothing", async () => {
		// GIVEN a post with 2 minutes of audio, and a model at $0.006 a minute
		const { ctx, transcriber, ports } = await ready();

		// WHEN its audio is transcribed as a dry run
		const result = await run(
			audioTranscribe.run({ post: SLUG, language: undefined, force: false }, ctx, {
				dryRun: true,
				confirmed: false,
			}),
			ports,
		);

		// THEN it reports the price of 2 minutes
		expect(result.dryRun).toBe(true);
		expect(result.estimateUsd).toBeCloseTo(0.012);
		// AND nothing was sent, reserved or written
		expect(transcriber.calls).toHaveLength(0);
		expect(await ledgerOf(ctx)).toHaveLength(0);
		expect(existsSync(join(postDir(ctx, SLUG), "transcript.json"))).toBe(false);
	});

	it("should say a dry run without the transcriber's key can't go ahead, naming the key", async () => {
		// GIVEN a post with audio, and a transcriber whose key isn't set
		const keys = [{ env: "FAKE_TRANSCRIBE_KEY", keychain: "fake-transcribe" }];
		const { ctx, transcriber, ports } = await ready(
			testContext(),
			fakeTranscriber(undefined, { keys }),
		);

		// WHEN its audio is transcribed as a dry run
		const result = await run(
			audioTranscribe.run({ post: SLUG, language: undefined, force: false }, ctx, {
				dryRun: true,
				confirmed: false,
			}),
			ports,
		);

		// THEN it says the real run is stopped by the missing key, and the user's step names it
		expect(result.budget).toMatchObject({ fits: false, stoppedBy: "missing-key" });
		expect(result.nextSteps[0]?.by).toBe("user");
		expect(result.nextSteps[0]?.note).toContain("FAKE_TRANSCRIBE_KEY");
		// AND nothing was sent
		expect(transcriber.calls).toHaveLength(0);
	});

	it("should show a sub-cent estimate to its first digits, not as $0.000", async () => {
		// GIVEN a post with 3 seconds of audio, at $0.006 a minute: $0.0003
		const ctx = testContext();
		await seedPost(ctx, SLUG, {
			audio: {
				file: "audio/audio.m4a",
				hash: "a",
				origin: "mine",
				kind: "speech",
				durationSec: 3,
				source: "talk.m4a",
			},
		});

		// WHEN its audio is transcribed as a dry run
		const result = await run(
			audioTranscribe.run({ post: SLUG, language: undefined, force: false }, ctx, {
				dryRun: true,
				confirmed: false,
			}),
		);

		// THEN the estimate is $0.0003, and it reads as ~$0.0003
		expect(result.estimateUsd).toBe(0.0003);
		expect(audioTranscribe.render?.(result)).toContain("(~$0.0003)");
	});

	it("should not pay again for a transcript that's up to date", async () => {
		// GIVEN a post whose audio was transcribed
		const { ctx, transcriber, ports } = await ready();
		await run(transcribe(ctx), ports);

		// WHEN it is transcribed again
		const second = await run(transcribe(ctx), ports);

		// THEN it is skipped: the audio was sent once and reserved once
		expect(second.skipped).toBe(true);
		expect(transcriber.calls).toHaveLength(1);
		expect((await ledgerOf(ctx)).filter((e) => e.type === "reserve")).toHaveLength(1);
	});

	it("should free the reservation when the provider refuses the audio", async () => {
		// GIVEN a post with audio, and a provider that refuses it
		const { ctx, ports } = await ready(
			testContext(),
			fakeTranscriber(undefined, { answer: "refused" }),
		);

		// WHEN its audio is transcribed
		const error = await runFailure(transcribe(ctx), ports);

		// THEN it fails as a provider error, and nothing stays counted
		expect(error.code).toBe("provider");
		const entries = await ledgerOf(ctx);
		expect(entries.map((e) => e.type)).toEqual(["reserve", "release"]);
		expect(spent(entries, { post: SLUG })).toBe(0);
	});

	it("should keep the reservation counted when the connection drops mid-call", async () => {
		// GIVEN a post with 2 minutes of audio, and a connection that drops before the answer
		const { ctx, ports } = await ready(
			testContext(),
			fakeTranscriber(undefined, { answer: "dropped" }),
		);

		// WHEN its audio is transcribed
		const error = await runFailure(transcribe(ctx), ports);

		// THEN it fails as a provider error
		expect(error.code).toBe("provider");
		// AND the $0.012 stays counted, since the provider may have billed it
		const entries = await ledgerOf(ctx);
		expect(entries.map((e) => e.type)).toEqual(["reserve"]);
		expect(spent(entries, { post: SLUG })).toBeCloseTo(0.012);
	});

	it("should count nothing when the provider can't be reached, however often it runs", async () => {
		// GIVEN a post with audio, and a provider that can't be reached from this machine
		const { ctx, ports } = await ready(
			testContext(),
			fakeTranscriber(undefined, { answer: "unreachable" }),
		);

		// WHEN its audio is transcribed three times
		const errors = [
			await runFailure(transcribe(ctx), ports),
			await runFailure(transcribe(ctx), ports),
			await runFailure(transcribe(ctx), ports),
		];

		// THEN each run fails as a provider error
		expect(errors.map((error) => error.code)).toEqual(["provider", "provider", "provider"]);
		// AND nothing stays counted
		expect(spent(await ledgerOf(ctx), { post: SLUG })).toBe(0);
	});

	it("should keep a transcript it paid for when the ledger can't be closed", async () => {
		// GIVEN a post with audio, and a ledger damaged while the transcriber works
		const ctx = testContext();
		const base = fakeTranscriber();
		const transcriber = {
			...base,
			transcribe: (...args: Parameters<typeof base.transcribe>) =>
				damageLedger(ctx).pipe(Effect.andThen(base.transcribe(...args))),
		};
		const { ports } = await ready(ctx, transcriber);

		// WHEN its audio is transcribed
		const result = await run(transcribe(ctx), ports);

		// THEN the transcript is written and recorded on the post
		expect(result.words).toBe(2);
		expect((await Effect.runPromise(readPost(ctx, SLUG))).transcript).toBeDefined();
	});

	it("should refuse a language that isn't a two-letter code, before sending anything", async () => {
		// GIVEN a post with audio
		const { ctx, transcriber, ports } = await ready();

		// WHEN it is transcribed with the language "spanish"
		const error = await runFailure(
			audioTranscribe.run({ post: SLUG, language: "spanish", force: false }, ctx, MODE),
			ports,
		);

		// THEN it is a usage error, and nothing was sent or reserved
		expect(error.code).toBe("usage");
		expect(transcriber.calls).toHaveLength(0);
		expect(await ledgerOf(ctx)).toHaveLength(0);
	});

	it("should say which key to set before reserving anything", async () => {
		// GIVEN a provider that needs a key that isn't set
		const key = { env: "FAKE_EARS_KEY", keychain: "fake-ears" };
		const transcriber = fakeTranscriber(undefined, { keys: [key] });
		const { ctx, ports } = await ready(testContext(), transcriber);

		// WHEN its audio is transcribed
		const error = await runFailure(transcribe(ctx), ports);

		// THEN it names the key
		expect(error.code).toBe("missing-key");
		expect(error.message).toContain("FAKE_EARS_KEY");
		// AND the fix says to ask the user, and when a running MCP server sees the key
		expect(error.fix).toMatch(/^Ask the user to set FAKE_EARS_KEY/);
		expect(error.fix).toContain(keyFix(process.platform, process.env["SHELL"], key));
		expect(error.fix).toContain("restart");
		// AND the first step is the user's, with no tool
		expect(error.nextSteps[0]?.by).toBe("user");
		expect(error.nextSteps[0]?.tool).toBeUndefined();
		// AND nothing was reserved or sent
		expect(await ledgerOf(ctx)).toHaveLength(0);
		expect(transcriber.calls).toHaveLength(0);
	});

	it("should make the real run the next step after a dry run that fits", async () => {
		// GIVEN two minutes of speech and room under every cap
		const { ctx, ports } = await ready();

		// WHEN it is planned with a dry run
		const planned = await run(
			audioTranscribe.run({ post: SLUG, language: undefined, force: false }, ctx, {
				dryRun: true,
				confirmed: false,
			}),
			ports,
		);

		// THEN the budget fits, and the next step is the same call without dryRun
		expect(planned.budget?.fits).toBe(true);
		expect(planned.nextSteps[0]).toMatchObject({
			by: "agent",
			tool: "audio_transcribe",
			args: { post: SLUG },
		});
		// AND its text ends with that step
		expect(audioTranscribe.render?.(planned).split("\n").at(-1)).toBe(
			`Next: audio transcribe --post ${SLUG}`,
		);
	});

	it("should leave it to the user when a dry run doesn't fit the caps", async () => {
		// GIVEN two minutes of speech and a per-post cap below their price
		const { ctx, ports } = await ready(testContext({ config: { caps: { postUsd: 0.0001 } } }));

		// WHEN it is planned with a dry run
		const planned = await run(
			audioTranscribe.run({ post: SLUG, language: undefined, force: false }, ctx, {
				dryRun: true,
				confirmed: false,
			}),
			ports,
		);

		// THEN the next step is the user's, naming the cap, not a run that would be refused
		expect(planned.nextSteps[0]?.by).toBe("user");
		expect(planned.nextSteps[0]?.note).toContain("per-post cap");
		expect(planned.nextSteps[0]?.tool).toBeUndefined();
	});
});

describe("audio transcribe, matching its record", () => {
	const hashOfText = (text: string) => hashBytes(new TextEncoder().encode(text));
	const inPost = (ctx: Context, file: string) => join(postDir(ctx, SLUG), file);

	/** Imports a recording that holds `sound`, as the user's own. */
	const importSound = async (ctx: Context, sound: string) => {
		mkdirSync(ctx.paths.data, { recursive: true });
		const file = join(ctx.paths.data, "recording.m4a");
		writeFileSync(file, sound);
		await run(
			sourceImport.run({ post: SLUG, file, origin: "mine", kind: "speech" }, ctx, {
				dryRun: false,
				confirmed: true,
			}),
		);
	};

	/** A transcriber whose words are what the file holds once `before` has run. */
	const hearing = (before: () => Promise<void> = async () => {}): FakeTranscriber => {
		const fake = fakeTranscriber();
		return {
			...fake,
			transcribe: (_, file) =>
				Effect.promise(async () => {
					await before();
					const text = readFileSync(file, "utf8");
					return { language: "en", text, words: [{ text, start: 0, end: 1 }] };
				}),
		};
	};

	const wordsOf = async (ctx: Context) =>
		(await Effect.runPromise(readTranscript(ctx, SLUG))).words.map((word) => word.text);

	it("should hold the words of the audio it records, when other audio comes in meanwhile", async () => {
		// GIVEN a post with audio, whose transcription hears it only after other audio was imported
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		await importSound(ctx, "first");
		const transcriber = hearing(() => importSound(ctx, "second"));

		// WHEN its audio is transcribed
		const result = await run(transcribe(ctx), fakePorts({ transcriber }));

		// THEN the words and the audio it records are both the earlier audio's
		expect(await wordsOf(ctx)).toEqual(["first"]);
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect(post.transcript?.audioHash).toBe(hashOfText("first"));
		// AND the new audio still waits to be transcribed
		expect(result.nextSteps[0]).toMatchObject({ tool: "audio_transcribe" });
	});

	it("should keep the earlier words when the new ones can't be recorded", async () => {
		// GIVEN a transcribed post with new audio, whose lock another command then holds
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		await importSound(ctx, "first");
		await run(transcribe(ctx), fakePorts({ transcriber: hearing() }));
		await importSound(ctx, "second");
		writeFileSync(
			inPost(ctx, "post.json.lock"),
			JSON.stringify({ pid: process.pid, command: "beat set", since: new Date().toISOString() }),
		);

		// WHEN it's transcribed again, and the lock stays busy past the wait
		await failurePastLockWait(
			transcribe(ctx).pipe(Effect.provide(fakePorts({ transcriber: hearing() }))),
		);

		// THEN transcript.json is still the one post.json records
		expect(await wordsOf(ctx)).toEqual(["first"]);
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect(hashBytes(readFileSync(inPost(ctx, "transcript.json")))).toBe(post.transcript?.hash);
		// AND nothing half made is left beside it
		expect(readdirSync(postDir(ctx, SLUG)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
	});
});
