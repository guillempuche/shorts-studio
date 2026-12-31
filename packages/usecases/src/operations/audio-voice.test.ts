import {
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { VOICE } from "@shorts-studio/domain/audio/numbers";
import { SPEECH } from "@shorts-studio/domain/story/numbers";
import { hashBytes } from "@shorts-studio/kernel";
import type { Context, LibraryVoice, RunMode } from "@shorts-studio/manifest";
import {
	changesSinceApproval,
	type Post,
	postDir,
	readHistory,
	readPost,
	updatePost,
} from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect, Struct } from "effect";
import { describe, expect, it } from "vitest";
import { readLedger } from "../ledger.ts";
import { fakeVoiceMaker } from "../test/audio-makers.ts";
import { fakeMediaTools, fakePorts, run, runFailure } from "../test/fakes.ts";
import { seedPost } from "../test/posts.ts";
import { macThatSays } from "../test/signed.ts";
import { pageThenTerminal } from "../test/steps.ts";
import { attemptPick } from "./attempt.ts";
import { audioVoice } from "./audio-voice.ts";
import { postArchive } from "./lifecycle.ts";
import { postHistory } from "./post-history.ts";
import { postShow } from "./post-show.ts";
import { scriptApprove, scriptSet } from "./script.ts";

const SLUG = "2026-11-04-voice";
const REAL: RunMode = { dryRun: false, confirmed: true };
const DRY: RunMode = { dryRun: true, confirmed: false };

const DEEP: LibraryVoice = { provider: "fake-voices", voiceId: "v-deep", languages: ["en"] };
const BRIGHT: LibraryVoice = { provider: "fake-voices", voiceId: "v-bright", languages: ["en"] };

/** A context whose library has `deep-narrator` and `bright-young`. */
const withLibrary = (
	voices: Readonly<Record<string, LibraryVoice>> = {
		"deep-narrator": DEEP,
		"bright-young": BRIGHT,
	},
) => testContext({ brand: { voices } });

const TWO_SPEAKERS = [
	"voice: deep-narrator",
	"",
	"[moment: hook] You were told sleep is for the weak.",
	"[pause 0.5]",
	"[voice: bright-young] I believed it.",
].join("\n");

/** A post whose script, saved with script set, the user approved in their terminal. */
const approvedScript = async (ctx: Context, text = TWO_SPEAKERS) => {
	await seedPost(ctx, SLUG);
	await run(scriptSet.run({ post: SLUG, text, file: undefined, hook: undefined }, ctx, REAL));
	await run(scriptApprove.run({ post: SLUG }, ctx, REAL));
	const maker = fakeVoiceMaker();
	const media = fakeMediaTools();
	return { maker, media, ports: fakePorts({ voiceMaker: maker, mediaTools: media }) };
};

const voice = (ctx: Context, mode: RunMode = REAL) => audioVoice.run({ post: SLUG }, ctx, mode);
const postOf = (ctx: Context): Promise<Post> => Effect.runPromise(readPost(ctx, SLUG));

describe("audio voice", () => {
	it("should estimate each line in its voice without sending or reserving anything", async () => {
		// GIVEN an approved script in two voices
		const ctx = withLibrary();
		const { maker, ports } = await approvedScript(ctx);

		// WHEN its dry run runs
		const result = await run(voice(ctx, DRY), ports);

		// THEN it plans each voice's piece, priced by its characters, with the pause between
		expect(result.pieces.map((piece) => [piece.voice, piece.characters])).toEqual([
			["deep-narrator", 36],
			["bright-young", 14],
		]);
		expect(result.pauses).toBe(1);
		expect(result.estimateUsd).toBeCloseTo((36 + 14) * 0.0001);
		// AND nothing was sent or reserved
		expect(maker.spoken).toHaveLength(0);
		expect(await Effect.runPromise(readLedger(ctx))).toHaveLength(0);
	});

	it("should speak each line in its voice, the hook faster, and make it the post's audio", async () => {
		// GIVEN an approved script in two voices
		const ctx = withLibrary();
		const { maker, media, ports } = await approvedScript(ctx);

		// WHEN the voice-over is made
		const result = await run(voice(ctx), ports);

		// THEN each line was spoken in its voice, the hook at its moment's speed
		expect(maker.spoken.map((s) => [s.voiceId, s.speed])).toEqual([
			["v-deep", SPEECH.speedByMoment.hook],
			["v-bright", 1],
		]);
		// AND the pieces were joined with the pause, at the voice-over's loudness
		expect(
			media.joins[0]?.parts.map((part) => ("file" in part ? "piece" : part.silenceSec)),
		).toEqual(["piece", 0.5, "piece"]);
		expect(media.joins[0]?.lufs).toBe(VOICE.lufs);
		// AND it's the post's audio: AI speech, kept as a voice attempt
		const post = await postOf(ctx);
		expect(post.audio).toMatchObject({ origin: "ai", kind: "speech", source: "audio voice" });
		const [line] = await run(readHistory(ctx, SLUG), ports);
		expect(line).toMatchObject({ type: "attempt", job: "voice", id: post.audio?.attempt });
		expect(readFileSync(join(postDir(ctx, SLUG), post.audio?.file ?? ""), "utf8")).toContain(
			"I believed it.",
		);
		// AND it doesn't count as a change to approve again: it's the approved script, read aloud
		expect(changesSinceApproval(post)).toEqual([]);
		// AND each request was reserved and settled
		expect((await Effect.runPromise(readLedger(ctx))).map((e) => e.type)).toEqual([
			"reserve",
			"settle",
			"reserve",
			"settle",
		]);
		// AND transcription comes next
		expect(result.nextSteps[0]).toMatchObject({ tool: "audio_transcribe" });
	});

	it("should pay again only for the pieces a stopped run didn't get back", async () => {
		// GIVEN an approved script whose second request dropped the first time
		const ctx = withLibrary();
		const { maker, ports } = await approvedScript(ctx);
		maker.drop.add(2);
		await runFailure(voice(ctx), ports);

		// WHEN it runs again
		const result = await run(voice(ctx), ports);

		// THEN only the missing piece was spoken again, and the dry-run price counts only it
		expect(maker.spoken.map((s) => s.voiceId)).toEqual(["v-deep", "v-bright", "v-bright"]);
		expect(result.pieces.map((piece) => piece.cached)).toEqual([true, false]);
	});

	it("should make nothing new when the script is read again unchanged", async () => {
		// GIVEN a voice-over made once
		const ctx = withLibrary();
		const { maker, ports } = await approvedScript(ctx);
		await run(voice(ctx), ports);

		// WHEN it's made again
		const again = await run(voice(ctx), ports);

		// THEN nothing was spoken or paid, and no second attempt was recorded
		expect(maker.spoken).toHaveLength(2);
		expect(again.estimateUsd).toBe(0);
		expect(await run(readHistory(ctx, SLUG), ports)).toHaveLength(1);
	});

	it("should refuse a script the user didn't approve, as theirs to approve", async () => {
		// GIVEN a script saved but not approved
		const ctx = withLibrary();
		await seedPost(ctx, SLUG);
		await run(
			scriptSet.run(
				{ post: SLUG, text: TWO_SPEAKERS, file: undefined, hook: undefined },
				ctx,
				REAL,
			),
		);

		// WHEN the voice-over is made
		const error = await runFailure(voice(ctx), fakePorts());

		// THEN it's the user's step
		expect(error.code).toBe("needs-approval");
		expect(error.nextSteps?.[0]).toMatchObject({ by: "user" });
	});

	it("should need approving again when a voice changes in the library after approval", async () => {
		// GIVEN an approved script, then deep-narrator pointed at another voice
		const ctx = withLibrary();
		const { ports } = await approvedScript(ctx);
		const changed = {
			...ctx,
			brand: {
				voices: { "deep-narrator": { ...DEEP, voiceId: "v-other" }, "bright-young": BRIGHT },
			},
		};

		// WHEN the voice-over is made
		const error = await runFailure(voice(changed), ports);

		// THEN the user approves it again first
		expect(error.code).toBe("needs-approval");
		expect(error.message).toContain("deep-narrator");
		expect(error.nextSteps).toEqual([expect.objectContaining({ by: "user" })]);
		// AND on a Mac, on the review page
		const onMac = { ...changed, ownerPrompt: macThatSays({ answer: "yes" }).ownerPrompt };
		const there = await runFailure(voice(onMac), ports);
		expect(there.nextSteps).toEqual(pageThenTerminal(SLUG));
	});

	it("should have the agent save a script saved before voices were read, then ask", async () => {
		// GIVEN an approved script whose voices post.json doesn't record
		const ctx = withLibrary();
		const { ports } = await approvedScript(ctx);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					post.script === undefined
						? post
						: { ...post, script: Struct.omit(post.script, ["spoken", "approvedVoices"]) },
				),
			),
		);

		// WHEN the voice-over is made
		const error = await runFailure(voice(ctx), ports);

		// THEN saving it comes first, from its own file
		expect(error.nextSteps).toEqual([
			expect.objectContaining({
				by: "agent",
				tool: "script_set",
				args: { post: SLUG, file: join(postDir(ctx, SLUG), "script.md") },
			}),
			expect.objectContaining({ by: "user" }),
		]);
	});

	it.each([
		["a voice the library doesn't have", { "deep-narrator": DEEP }, "voice add"],
		[
			"a voice that doesn't list the script's language",
			{ "deep-narrator": DEEP, "bright-young": { ...BRIGHT, languages: ["es"] } },
			"doesn't list en",
		],
	])("should refuse %s before spending", async (_, voices, fix) => {
		// GIVEN a script in English, and that library
		const ctx = withLibrary(voices as Record<string, LibraryVoice>);
		const { maker, ports } = await approvedScript(ctx, `language: en\n${TWO_SPEAKERS}`);

		// WHEN the voice-over is made
		const error = await runFailure(voice(ctx), ports);

		// THEN it's refused, saying why, and nothing was spoken
		expect(error.code).toBe("usage");
		expect(`${error.message} ${error.fix}`).toContain(fix);
		expect(maker.spoken).toHaveLength(0);
	});

	it("should refuse a script.md changed by hand since it was saved, as the user didn't approve it", async () => {
		// GIVEN an approved script, then its file rewritten without script set
		const ctx = withLibrary();
		const { maker, ports } = await approvedScript(ctx);
		writeFileSync(
			join(postDir(ctx, SLUG), "script.md"),
			`${TWO_SPEAKERS}\nA line nobody approved.`,
		);

		// WHEN the voice-over is made
		const error = await runFailure(voice(ctx), ports);

		// THEN it's the user's to approve again, and nothing was spoken
		expect(error.code).toBe("needs-approval");
		expect(error.fix).toContain("script set");
		expect(maker.spoken).toHaveLength(0);
	});

	it("should refuse a script with no voice, naming the line to add", async () => {
		// GIVEN an approved script that names no voice
		const ctx = withLibrary();
		const { ports } = await approvedScript(ctx, "Just a story.");

		// WHEN the voice-over is made
		const error = await runFailure(voice(ctx), ports);

		// THEN it says to name one at the top
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("voice: <name>");
	});
});

describe("a voice-over after the script changes", () => {
	it("should offer the voice-over again once the user approves a changed script, then move on", async () => {
		// GIVEN a voice-over, then a line changed with script set and approved again
		const ctx = withLibrary();
		const { maker, ports } = await approvedScript(ctx);
		await run(voice(ctx), ports);
		await run(
			scriptSet.run(
				{
					post: SLUG,
					text: TWO_SPEAKERS.replace("I believed it.", "I believed it once."),
					file: undefined,
					hook: undefined,
				},
				ctx,
				REAL,
			),
		);
		await run(scriptApprove.run({ post: SLUG }, ctx, REAL));

		// WHEN the post is shown, then the voice-over is made again
		const before = await run(postShow.run({ post: SLUG }, ctx, REAL), ports);
		await run(voice(ctx), ports);
		const after = await run(postShow.run({ post: SLUG }, ctx, REAL), ports);

		// THEN it offered the voice-over first, which spoke only the changed line
		expect(before.nextSteps[0]).toMatchObject({ tool: "audio_voice" });
		expect(maker.spoken.at(-1)?.text).toBe("I believed it once.");
		// AND then it moves on to transcribing it
		expect(after.nextSteps[0]).toMatchObject({ tool: "audio_transcribe" });
	});

	it("should make nothing new for a change outside what's spoken, and not ask for it again", async () => {
		// GIVEN a voice-over, then only a note added to the script, approved again
		const ctx = withLibrary();
		const { maker, ports } = await approvedScript(ctx);
		await run(voice(ctx), ports);
		await run(
			scriptSet.run(
				{
					post: SLUG,
					text: `${TWO_SPEAKERS}\n<!-- a note for the user -->`,
					file: undefined,
					hook: undefined,
				},
				ctx,
				REAL,
			),
		);
		await run(scriptApprove.run({ post: SLUG }, ctx, REAL));

		// WHEN the voice-over is made again
		await run(voice(ctx), ports);

		// THEN nothing was spoken, and the post moves on to transcription
		expect(maker.spoken).toHaveLength(2);
		const { nextSteps } = await run(postShow.run({ post: SLUG }, ctx, REAL), ports);
		expect(nextSteps[0]).toMatchObject({ tool: "audio_transcribe" });
	});
});

describe("voice-overs in the history", () => {
	/** Two voice-overs: the first, then one of a script changed and approved again. */
	const twoVoiceOvers = async (ctx: Context) => {
		const { ports } = await approvedScript(ctx);
		await run(voice(ctx), ports);
		const first = (await postOf(ctx)).audio?.attempt ?? "";
		await run(
			scriptSet.run(
				{ post: SLUG, text: `${TWO_SPEAKERS}\nOne more line.`, file: undefined, hook: undefined },
				ctx,
				REAL,
			),
		);
		await run(scriptApprove.run({ post: SLUG }, ctx, REAL));
		await run(voice(ctx), ports);
		return { ports, first };
	};

	it("should offer the voice-over when the approved script names a voice and there's no audio", async () => {
		// GIVEN an approved script with a voice, and no audio yet
		const ctx = withLibrary();
		await approvedScript(ctx);

		// WHEN the post is shown
		const { nextSteps } = await run(postShow.run({ post: SLUG }, ctx, REAL));

		// THEN its next step is the voice-over's dry run
		expect(nextSteps[0]).toMatchObject({ tool: "audio_voice", args: { post: SLUG, dryRun: true } });
	});

	it("should put an earlier voice-over back when the user picks it", async () => {
		// GIVEN two voice-overs
		const ctx = withLibrary();
		const { ports, first } = await twoVoiceOvers(ctx);

		// WHEN the user picks the first
		await run(attemptPick.run({ post: SLUG, attempt: first }, ctx, REAL), ports);

		// THEN it's the post's audio again
		expect((await postOf(ctx)).audio?.attempt).toBe(first);
	});

	it("should keep the current voice-over when the post is archived, and remove the other", async () => {
		// GIVEN two voice-overs, the second current
		const ctx = withLibrary();
		const { ports } = await twoVoiceOvers(ctx);
		const history = await run(postHistory.run({ post: SLUG, beat: undefined }, ctx, REAL), ports);

		// WHEN the post is archived
		await run(postArchive.run({ post: SLUG }, ctx, REAL), ports);

		// THEN the history listed both, the second current, and only its file is left
		expect(history.audio.map((a) => [a.job, a.current])).toEqual([
			["voice", false],
			["voice", true],
		]);
		expect(history.audio.map((a) => existsSync(a.file))).toEqual([false, true]);
	});
});

describe("audio voice, against the platforms' limits", () => {
	/** 600 words in one voice: about 225 s at the voices' own pace. */
	const LONG = [
		"voice: deep-narrator",
		"",
		Array.from({ length: 600 }, () => "word").join(" "),
	].join("\n");

	it("should estimate on the dry run that a 600-word script runs past 180 s, before anything is spoken", async () => {
		// GIVEN an approved 600-word script
		const ctx = withLibrary();
		const { maker, ports } = await approvedScript(ctx, LONG);

		// WHEN the voice-over is estimated
		const estimate = await run(voice(ctx, DRY), ports);

		// THEN nothing is spoken, and it warns, as an estimate, for YouTube and Instagram
		expect(maker.spoken).toEqual([]);
		expect(estimate.lengthWarnings?.map((w) => [w.platform, w.estimated])).toEqual([
			["instagram", true],
			["youtube", true],
		]);
		// AND the fix is the user's, since a shorter script needs approving again
		expect(estimate.lengthWarnings?.[0]?.fix).toMatchObject({
			by: "user",
			cli: `shorts-studio script approve --post ${SLUG}`,
		});
	});

	it("should warn on the voice-over it made, measured", async () => {
		// GIVEN an approved script, read aloud as 200 s
		const ctx = withLibrary();
		await approvedScript(ctx);
		const long = fakePorts({
			voiceMaker: fakeVoiceMaker(),
			mediaTools: fakeMediaTools({ durationSec: 200 }),
		});

		// WHEN the voice-over is made
		const result = await run(voice(ctx), long);

		// THEN it warns, measured rather than estimated, 20 s over
		expect(result.lengthWarnings?.[0]).toMatchObject({ platform: "instagram", overSec: 20 });
		expect(result.lengthWarnings?.[0]?.estimated).toBeUndefined();
		expect(audioVoice.render?.(result)).toContain("Warning: YouTube");
	});

	it("should warn when the user picks back a voice-over that's too long", async () => {
		// GIVEN a 200 s voice-over in the post's history
		const ctx = withLibrary();
		await approvedScript(ctx);
		const long = fakePorts({
			voiceMaker: fakeVoiceMaker(),
			mediaTools: fakeMediaTools({ durationSec: 200 }),
		});
		await run(voice(ctx), long);
		const made = (await postOf(ctx)).audio?.attempt ?? "";

		// WHEN the user picks it
		const picked = await run(attemptPick.run({ post: SLUG, attempt: made }, ctx, REAL), long);

		// THEN the pick warns too
		expect(picked.lengthWarnings).toHaveLength(2);
	});
});

describe("audio voice, never replacing a file", () => {
	const saveScript = async (ctx: Context, text: string) => {
		await run(scriptSet.run({ post: SLUG, text, file: undefined, hook: undefined }, ctx, REAL));
		await run(scriptApprove.run({ post: SLUG }, ctx, REAL));
	};
	const inPost = (ctx: Context, file: string) => join(postDir(ctx, SLUG), file);
	const voiceFiles = (ctx: Context) =>
		readdirSync(inPost(ctx, "audio")).filter((name) => name.endsWith(".m4a"));

	/** A voice that never says a line the same way twice, as a real one doesn't. */
	const livelyVoice = () => {
		const maker = fakeVoiceMaker();
		return {
			...maker,
			speak: (...args: Parameters<typeof maker.speak>) =>
				maker
					.speak(...args)
					.pipe(
						Effect.map((bytes) =>
							new TextEncoder().encode(
								`${new TextDecoder().decode(bytes)} (take ${maker.spoken.length})`,
							),
						),
					),
		};
	};

	it("should leave a voice-over's file alone when it's made again from the same pieces", async () => {
		// GIVEN voice-over A, its file last written long ago, then voice-over B
		const ctx = withLibrary();
		const { ports } = await approvedScript(ctx, "voice: deep-narrator\nHello.");
		const a = (await run(voice(ctx), ports)).file ?? "";
		const longAgo = new Date("2026-01-01T00:00:00.000Z");
		utimesSync(a, longAgo, longAgo);
		await saveScript(ctx, "voice: deep-narrator\nGoodbye.");
		await run(voice(ctx), ports);

		// WHEN A is made again
		await saveScript(ctx, "voice: deep-narrator\nHello.");
		const again = await run(voice(ctx), ports);

		// THEN the post plays A's file, which wasn't written again
		expect(again.file).toBe(a);
		expect(statSync(a).mtime).toEqual(longAgo);
	});

	it("should keep no voice-over that came back silent", async () => {
		// GIVEN an approved script, and a voice-over with nothing to hear
		const ctx = withLibrary();
		const { maker } = await approvedScript(ctx);
		const media = { ...fakeMediaTools(), peakDb: () => Effect.succeed(-91) };

		// WHEN it's made
		const error = await runFailure(voice(ctx), fakePorts({ voiceMaker: maker, mediaTools: media }));

		// THEN it's refused, with no track left in the folder and none on the post
		expect(error.message).toContain("came back silent");
		expect(voiceFiles(ctx)).toEqual([]);
		expect((await postOf(ctx)).audio).toBeUndefined();
	});

	it("should offer the newest take of a voice-over made again, once its earlier file is gone", async () => {
		// GIVEN a voice-over, the audio folder lost, as on another computer, and it made again
		const ctx = withLibrary();
		await approvedScript(ctx, "voice: deep-narrator\nHello.");
		const ports = fakePorts({ voiceMaker: livelyVoice() });
		await run(voice(ctx), ports);
		const id = (await postOf(ctx)).audio?.attempt ?? "";
		rmSync(inPost(ctx, "audio"), { recursive: true });
		await run(voice(ctx), ports);
		// AND another voice-over in its place
		await saveScript(ctx, "voice: deep-narrator\nGoodbye.");
		await run(voice(ctx), ports);

		// WHEN the user looks at the history and picks the first again
		const history = await run(postHistory.run({ post: SLUG, beat: undefined }, ctx, REAL), ports);
		await run(attemptPick.run({ post: SLUG, attempt: id }, ctx, REAL), ports);

		// THEN it's listed once, with its file there
		expect(history.audio.filter((a) => a.id === id).map((a) => a.fileThere)).toEqual([true]);
		// AND the post plays the take that's there, and records it truly
		const audio = (await postOf(ctx)).audio;
		const bytes = readFileSync(inPost(ctx, audio?.file ?? ""));
		expect(audio?.attempt).toBe(id);
		expect(audio?.hash).toBe(hashBytes(bytes));
	});

	it("should play the take just paid for, though the earlier one is still there", async () => {
		// GIVEN a voice-over whose pieces were deleted, its joined file still there
		const ctx = withLibrary();
		await approvedScript(ctx, "voice: deep-narrator\nHello.");
		const ports = fakePorts({ voiceMaker: livelyVoice() });
		const first = (await run(voice(ctx), ports)).file ?? "";
		rmSync(inPost(ctx, "audio/voice-parts"), { recursive: true });

		// WHEN it's made again, which pays for its piece again
		const second = (await run(voice(ctx), ports)).file ?? "";

		// THEN the post plays the new take, and the earlier one is as it was
		expect(readFileSync(second, "utf8")).toContain("(take 2)");
		expect(readFileSync(first, "utf8")).toContain("(take 1)");
	});
});
