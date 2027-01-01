import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { KeySpec } from "@shorts-studio/kernel";
import type { Context, PostPrice, RunMode } from "@shorts-studio/manifest";
import { postDir, updatePost } from "@shorts-studio/manifest";
import { BROKEN_CONFIG, testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { ledgerFile } from "./ledger.ts";
import { audioMusic } from "./operations/audio-music.ts";
import { audioVoice } from "./operations/audio-voice.ts";
import { beatSet } from "./operations/beat.ts";
import { imageGenerate } from "./operations/image.ts";
import { postFork } from "./operations/post-fork.ts";
import { postShow } from "./operations/post-show.ts";
import { scriptApprove, scriptSet } from "./operations/script.ts";
import { seedCharacter } from "./test/characters.ts";
import { fakeImageMaker, fakeMediaTools, fakePorts, run } from "./test/fakes.ts";
import { generateImages } from "./test/images.ts";
import { type PostFields, seedPost, seedUpToDate, withDraft } from "./test/posts.ts";
import { seedWorld } from "./test/worlds.ts";

const SLUG = "2026-12-29-price";
const REAL: RunMode = { dryRun: false, confirmed: true };

const studio = (more: Parameters<typeof testContext>[0] = {}) =>
	testContext({
		...more,
		brand: {
			voices: { narrator: { provider: "fake-voices", voiceId: "v-deep", languages: ["en"] } },
		},
	});

const saveScript = (ctx: Context, text: string) =>
	run(scriptSet.run({ post: SLUG, text, file: undefined, hook: undefined }, ctx, REAL));

const show = (ctx: Context, ports = fakePorts()) =>
	run(postShow.run({ post: SLUG }, ctx, REAL), ports);

const APPROVAL = `shorts-studio script approve --post ${SLUG}`;

type Shown = Awaited<ReturnType<typeof show>>;
const approvalNote = (shown: Pick<Shown, "nextSteps">) =>
	shown.nextSteps.find((step) => step.cli === APPROVAL)?.note ?? "";

/** The user's own music with two beats cut from it, both with prompts: only the approval is left. */
const recorded = (more: PostFields = {}): PostFields => ({
	script: { file: "script.md", hash: "s" },
	audio: {
		file: "audio/audio.m4a",
		hash: "a",
		origin: "mine",
		kind: "music",
		durationSec: 4,
		source: "song.m4a",
	},
	beats: {
		inputHash: "b",
		items: [
			{ index: 0, start: 0, end: 2, text: "one", prompt: "a red door" },
			{ index: 1, start: 2, end: 4, text: "two", prompt: "a blue sky" },
		],
	},
	...more,
});

/** Two beats with prompts, to put on a post. */
const withBeats = () => {
	const { beats } = recorded();
	return beats === undefined ? {} : { beats };
};

const image = (index: number) => ({
	file: `images/beat-0${index}.jpg`,
	hash: `i${index}`,
	inputHash: `h${index}`,
	provider: "import",
	model: "none",
	seed: 0,
	source: "imported" as const,
});

/** What a dry run of the post's images gives, asked for as an agent asks for it. */
const dryRun = (ctx: Context, ports = fakePorts()) =>
	run(
		imageGenerate.run(
			{
				post: SLUG,
				beat: undefined,
				reroll: false,
				model: undefined,
				try: false,
				world: undefined,
				experiment: undefined,
			},
			ctx,
			{ dryRun: true, confirmed: false, beforeApproval: true },
		),
		ports,
	);

describe("the price with the approval step", () => {
	it("should give the pictures' price, the dry run's own, without calling a provider", async () => {
		// GIVEN a post that waits only for the user's approval
		const ctx = studio();
		await seedUpToDate(ctx, SLUG, recorded());
		const imageMaker = fakeImageMaker();

		// WHEN it's shown
		const shown = await show(ctx, fakePorts({ imageMaker }));

		// THEN the price is there as data, equal to the dry run's
		expect(shown.price).toEqual({
			now: [{ what: "2 pictures with fake-fast", usd: 0.02 }],
			usd: (await dryRun(ctx)).estimateUsd,
			later: [],
			fits: true,
		});
		// AND the approval's step says it, and that approving isn't a yes to paying
		expect(approvalNote(shown)).toBe(
			"the user's morning check, in their terminal. First tell them the price: about $0.02 for 2 pictures with fake-fast, within their spending limits. Approving spends nothing: before each payment, show its price again and ask, since the story may have changed.",
		);
		expect(shown.next).toContain("about $0.02");
		// AND no provider was called
		expect(imageMaker.submits.length + imageMaker.results).toBe(0);
	});

	it("should keep the log lines of the plan it's priced from out of the command's log", async () => {
		// GIVEN a beat with an image paid for, that can't be made again: it shows a character, and
		// the model takes no reference pictures
		const ctx = studio();
		seedCharacter(ctx, "maria", "front");
		const pending = {
			provider: "fake-images",
			model: "fake-fast",
			inputHash: "h",
			requestId: "r",
			statusUrl: "https://images.example/r/status",
			responseUrl: "https://images.example/r",
			seed: 1,
			ledgerId: "l",
		};
		const beat = { index: 0, start: 0, end: 4, text: "one", prompt: "a door" };
		await seedUpToDate(
			ctx,
			SLUG,
			recorded({
				beats: { inputHash: "b", items: [{ ...beat, characters: ["maria"], pending }] },
			}),
		);
		const logged: Array<string> = [];
		const logging = { ...ctx, log: (line: string) => void logged.push(line) };

		// WHEN its dry run is asked for, then the post is shown
		await dryRun(logging);
		const byDryRun = logged.splice(0);
		const shown = await show(logging);

		// THEN only the dry run says that the image paid for is all it fetches
		expect(byDryRun.join()).toContain("only its saved request is fetched");
		expect(shown.price).toMatchObject({ now: [], fits: true });
		expect(logged).toEqual([]);
	});

	it("should come with beat set and script set too", async () => {
		// GIVEN a post whose beat 1 has no prompt
		const ctx = studio();
		const fields = recorded();
		await seedUpToDate(ctx, SLUG, {
			...fields,
			beats: {
				inputHash: "b",
				items: (fields.beats?.items ?? []).map(({ prompt, ...beat }) =>
					beat.index === 1 || prompt === undefined ? beat : { ...beat, prompt },
				),
			},
		});

		// WHEN its prompt is written, then its script saved again
		const beats = await run(
			beatSet.run(
				{
					post: SLUG,
					beats: undefined,
					beat: 1,
					prompt: "a blue sky",
					moment: undefined,
					motion: undefined,
					characters: undefined,
					world: undefined,
					continues: undefined,
					from: undefined,
				},
				ctx,
				REAL,
			),
		);
		const script = await saveScript(ctx, "A story told in pictures.");

		// THEN both lead to the approval with the price of both pictures
		for (const result of [beats, script]) {
			expect(approvalNote(result)).toContain("about $0.02 for 2 pictures with fake-fast");
			expect(result.price).toMatchObject({ usd: 0.02 });
		}
	});

	it("should give an AI voice's price now, and what comes after it for later", async () => {
		// GIVEN a script an AI voice reads, not approved
		const ctx = studio();
		await seedPost(ctx, SLUG);

		// WHEN it's saved
		const saved = await saveScript(ctx, "voice: narrator\nHello there.");

		// THEN the voice-over is priced, and its transcript and the pictures come later
		expect(saved.price).toMatchObject({
			now: [{ what: "reading the script aloud", usd: 0.0012 }],
			later: [
				{ what: "timing its words for the captions", per: "a minute" },
				{ what: "pictures", usd: 0.01, per: "each" },
			],
		});
		expect(approvalNote(saved)).toContain(
			"about $0.0012 for reading the script aloud, within their spending limits. Not in that yet: ",
		);
		expect(approvalNote(saved)).toContain(
			"pictures, about $0.01 each (how many is known once the audio is there).",
		);
	});

	it("should price music asked for alone, and music under a voice by the minute", async () => {
		// GIVEN two scripts, one asking only for music and one for music under its voice
		const ctx = studio();
		await seedPost(ctx, SLUG);

		// WHEN each is saved
		const alone = await saveScript(ctx, "music: slow warm piano\nA story told in pictures.");
		const under = await saveScript(ctx, "voice: narrator\nmusic: soft strings\nHello there.");

		// THEN the first is priced at the 30 s the next step suggests, for them to change
		expect(alone.price).toMatchObject({
			now: [{ what: "30 s of music", usd: 0.1 }],
			later: [{ what: "pictures" }],
		});
		expect(approvalNote(alone)).toContain("about $0.10 for 30 s of music (they choose how long)");
		// AND the second's music comes later, by the minute, since its voice isn't made
		expect(under.price).toMatchObject({
			now: [{ what: "reading the script aloud" }],
			later: [
				{ what: "timing its words for the captions" },
				{ what: "music under the voice-over", usd: 0.2, per: "a minute" },
				{ what: "pictures" },
			],
		});
	});

	it("should never say a story to be recorded costs nothing", async () => {
		// GIVEN a script that names no voice and no music
		const ctx = studio();
		await seedPost(ctx, SLUG);

		// WHEN it's saved
		const saved = await saveScript(ctx, "A story I'll read myself.");

		// THEN it gives a transcript's and a picture's price for later
		expect(saved.price).toMatchObject({
			now: [],
			later: [{ what: "timing its words for the captions" }, { what: "pictures", usd: 0.01 }],
		});
		expect(approvalNote(saved)).toContain("Nothing is left to pay for yet. Not in that yet: ");
	});

	it("should not count images whose beats new audio will cut again", async () => {
		// GIVEN a voice-over read from an earlier script, with beats cut from it
		const ctx = studio();
		const fields = recorded();
		await seedUpToDate(ctx, SLUG, {
			...fields,
			audio: {
				file: "audio/voice-1.m4a",
				hash: "a",
				origin: "ai",
				kind: "speech",
				durationSec: 4,
				source: "voice",
				attempt: "voice-1",
				fromScript: "an-earlier-script",
			},
		});

		// WHEN the script is saved for the user to record, or for the voice to read
		const toRecord = await saveScript(ctx, "A story I'll read myself.");
		const toSpeak = await saveScript(ctx, "voice: narrator\nHello there.");

		// THEN neither says how many images there will be, only what one costs
		const later = [{ what: "timing its words for the captions" }, { what: "pictures", usd: 0.01 }];
		expect(toRecord.price).toMatchObject({ now: [], later });
		expect(toSpeak.price).toMatchObject({ now: [{ what: "reading the script aloud" }], later });
	});

	it("should keep counting images when only what isn't read aloud changed", async () => {
		// GIVEN a voice-over made and kept, its beats prompted, and music then added to the script
		const ctx = studio();
		await seedPost(ctx, SLUG);
		await saveScript(ctx, "voice: narrator\nHello there.");
		await run(scriptApprove.run({ post: SLUG }, ctx, REAL));
		await run(audioVoice.run({ post: SLUG }, ctx, REAL));
		await run(updatePost(ctx, SLUG, "test", (now) => Effect.succeed({ ...now, ...withBeats() })));

		// WHEN the script is saved with a music: line
		const saved = await saveScript(ctx, "voice: narrator\nmusic: soft strings\nHello there.");

		// THEN the voice-over stays, so its images are counted and its music has a price now
		expect(saved.price).toMatchObject({
			now: [{ what: "the music under the voice-over" }, { what: "2 pictures with fake-fast" }],
			later: [],
		});
	});

	it("should keep counting pictures when the script asks for the same music", async () => {
		// GIVEN music made from the script, its beats prompted
		const ctx = studio();
		const ports = fakePorts({ mediaTools: fakeMediaTools({ durationSec: 30 }) });
		await seedPost(ctx, SLUG);
		await saveScript(ctx, "music: slow warm piano\nA story told in pictures.");
		await run(scriptApprove.run({ post: SLUG }, ctx, REAL));
		await run(
			audioMusic.run({ post: SLUG, under: false, seconds: 30, model: undefined }, ctx, REAL),
			ports,
		);
		await run(updatePost(ctx, SLUG, "test", (now) => Effect.succeed({ ...now, ...withBeats() })));

		// WHEN only the story changes, then the music it asks for
		const sameMusic = await saveScript(ctx, "music: slow warm piano\nAnother story in pictures.");
		const newMusic = await saveScript(ctx, "music: fast drums\nAnother story in pictures.");

		// THEN the same music stays, so its pictures are counted
		expect(sameMusic.price).toMatchObject({
			now: [{ what: "2 pictures with fake-fast" }],
			later: [],
		});
		// AND new music, as long as the old, will cut the beats again
		expect(newMusic.price).toMatchObject({
			now: [{ what: "30 s of music", note: "as long as the track it replaces" }],
			later: [{ what: "pictures" }],
		});
	});

	it("should say that a flagged image needs a new paid one", async () => {
		// GIVEN a post whose images the provider's safety checker flagged, then a new script
		const ctx = studio();
		await seedUpToDate(ctx, SLUG, recorded());
		await saveScript(ctx, "A story told in pictures.");
		await run(scriptApprove.run({ post: SLUG }, ctx, REAL));
		const imageMaker = fakeImageMaker();
		imageMaker.answer = "flagged";
		await run(generateImages(ctx, SLUG), fakePorts({ imageMaker }));

		// WHEN the script is saved again
		const saved = await saveScript(ctx, "Another story, the same pictures.");

		// THEN each flagged beat has a price for later, and nothing says there's no cost
		expect(saved.price).toMatchObject({
			now: [],
			later: [
				{ what: "a new picture for beat 0, which the safety checker flagged", usd: 0.01 },
				{ what: "a new picture for beat 1, which the safety checker flagged", usd: 0.01 },
			],
		});
		expect(approvalNote(saved)).not.toContain("Nothing is left to pay for.");
	});

	it("should say the look may change the price of a storyteller's images", async () => {
		// GIVEN a storyteller's post with no audio yet, so no look to pick yet
		const ctx = studio();
		await seedPost(ctx, SLUG, { mode: "storyteller" });

		// WHEN a script for an AI voice is saved
		const saved = await saveScript(ctx, "voice: narrator\nHello there.");

		// THEN the looks to draw are priced, and the picture's price comes with that
		expect(saved.price).toMatchObject({
			later: [
				{ what: "timing its words for the captions" },
				{ what: "the opening drawn in 2 or 3 looks for them to pick from", usd: 0.01, per: "each" },
				{ what: "pictures", usd: 0.01 },
			],
		});
		expect(approvalNote(saved)).toContain("the look they pick may change it");
	});

	it("should price no voice-over for a post with audio of its own", async () => {
		// GIVEN the user's own audio, and a script that names a voice
		const ctx = studio();
		await seedUpToDate(ctx, SLUG, recorded());

		// WHEN it's saved
		const saved = await saveScript(ctx, "voice: narrator\nHello there.");

		// THEN only the images are priced: audio voice would refuse this post
		expect(saved.price).toMatchObject({ now: [{ what: "2 pictures with fake-fast" }], later: [] });
	});

	it("should say when nothing is left to pay for", async () => {
		// GIVEN a post whose every beat has an image of the user's
		const ctx = studio();
		const fields = recorded();
		await seedUpToDate(ctx, SLUG, {
			...fields,
			beats: {
				inputHash: "b",
				items: (fields.beats?.items ?? []).map((beat) => ({ ...beat, image: image(beat.index) })),
			},
		});

		// WHEN it's shown
		const shown = await show(ctx);

		// THEN approving leads to no cost
		expect(shown.price).toMatchObject({ now: [], usd: 0, later: [] });
		expect(approvalNote(shown)).toContain("Nothing is left to pay for.");
	});

	it("should name the cap a price passes", async () => {
		// GIVEN a daily cap below the images' price
		const ctx = studio({ config: { caps: { dailyUsd: 0.015 } } });
		await seedUpToDate(ctx, SLUG, recorded());

		// WHEN the post is shown
		const shown = await show(ctx);

		// THEN the step says it doesn't fit, and why, of all that's left and not of one call
		expect(shown.price).toMatchObject({ usd: 0.02, fits: false });
		expect(approvalNote(shown)).toContain(
			"which can't go ahead now: What this post needs now (~$0.02) would pass today's cap",
		);
	});

	it.each<{
		readonly what: string;
		readonly more: Parameters<typeof testContext>[0];
		readonly keys: ReadonlyArray<KeySpec>;
		readonly says: string;
		/** The agent's own steps between the user's fix and the approval. */
		readonly agentSteps: ReadonlyArray<string>;
	}>([
		{
			what: "a cap",
			more: { config: { caps: { dailyUsd: 0.015 } } },
			keys: [],
			says: "caps.dailyUsd",
			agentSteps: [],
		},
		{
			what: "a setting",
			more: { settingsIssues: [BROKEN_CONFIG] },
			keys: [],
			says: "setting",
			agentSteps: ["config_check"],
		},
		{
			what: "a missing key",
			more: {},
			keys: [{ env: "FAKE_KEY", keychain: "fake" }],
			says: "FAKE_KEY",
			agentSteps: [],
		},
	])("should put what clears $what before the approval, as the dry run does", async (given) => {
		// GIVEN a post that waits for the approval, and what would stop its paid run
		const ctx = studio(given.more);
		await seedUpToDate(ctx, SLUG, recorded());
		const ports = fakePorts({ imageMaker: fakeImageMaker({ keys: given.keys }) });

		// WHEN it's shown, and its pictures' dry run asked for
		const shown = await show(ctx, ports);
		const priced = await dryRun(ctx, ports);

		// THEN both ask the user to clear it first, then for the approval
		for (const { nextSteps } of [shown, priced]) {
			expect(nextSteps[0]).toMatchObject({ by: "user" });
			expect(nextSteps[0]?.note).toContain(given.says);
			expect(nextSteps.slice(1).map((step) => step.tool ?? step.cli)).toEqual([
				...given.agentSteps,
				APPROVAL,
			]);
			expect(nextSteps.at(-1)?.note).toContain("Approving spends nothing");
		}
		expect(shown.price).toMatchObject({ usd: 0.02, fits: false });
	});

	it("should come with a fork", async () => {
		// GIVEN a post that waits for the approval
		const ctx = studio();
		await seedUpToDate(ctx, SLUG, recorded());
		mkdirSync(join(postDir(ctx, SLUG), "audio"), { recursive: true });
		writeFileSync(join(postDir(ctx, SLUG), "audio", "audio.m4a"), "a song");
		writeFileSync(join(postDir(ctx, SLUG), "script.md"), "A story told in pictures.");

		// WHEN it's forked
		const forked = await run(
			postFork.run({ from: SLUG, post: "another", world: undefined }, ctx, REAL),
		);

		// THEN the fork's approval step says the price
		expect(forked.price).toMatchObject({ usd: 0.02, fits: true });
		expect(forked.next).toContain("about $0.02 for 2 pictures with fake-fast");
	});
});

describe("a storyteller with no look left to pick", () => {
	it.each<{ readonly what: string; readonly of: () => PostFields }>([
		{
			what: "the opening already has an image",
			of: () => {
				const post = recorded({ mode: "storyteller" });
				const items = (post.beats?.items ?? []).map((beat) =>
					beat.index === 0 ? { ...beat, image: image(0) } : beat,
				);
				return post.beats === undefined ? post : { ...post, beats: { ...post.beats, items } };
			},
		},
		{
			what: "the post is a fork",
			of: () => recorded({ mode: "storyteller", forkedFrom: "2026-12-28-source" }),
		},
	])("should say the price when $what", async ({ of }) => {
		// GIVEN such a post, its prompts written and nobody having picked a look
		const ctx = studio();
		await seedUpToDate(ctx, SLUG, of());

		// WHEN it's shown
		const shown = await show(ctx);

		// THEN the approval is next, with its price, and nothing says a look may change it
		expect(shown.price).toMatchObject({ fits: true });
		expect(approvalNote(shown)).toContain("First tell them the price");
		expect(approvalNote(shown)).not.toContain("the look they pick");
	});
});

describe("posts that get no price", () => {
	it.each<{ readonly what: string; readonly fields: PostFields; readonly gone?: true }>([
		{
			what: "is final",
			fields: {
				...withDraft(),
				script: { file: "script.md", hash: "new" },
				final: { file: "final.mp4", hash: "f", at: "2026-12-29T10:00:00.000Z" },
			},
		},
		{ what: "is archived", fields: recorded({ archivedAt: "2026-12-29T10:00:00.000Z" }) },
		{ what: "waits for a look", fields: recorded({ mode: "storyteller" }) },
		{ what: "lost its brand", fields: recorded(), gone: true },
	])("should give none when the post $what", async ({ fields, gone }) => {
		// GIVEN a post not approved, whose next step isn't the approval
		const ctx = studio();
		await seedUpToDate(ctx, SLUG, fields);

		// WHEN it's shown
		const shown = await show(
			gone === true
				? { ...ctx, brandProfile: { name: "acme", file: "brands/acme.json", gone: true } }
				: ctx,
		);

		// THEN there's no price, and no approval step to say it
		expect(shown.price).toBeUndefined();
		expect(approvalNote(shown)).toBe("");
	});

	it("should give none once the user approved it, and lead to a dry run again", async () => {
		// GIVEN a post whose price was shown
		const ctx = studio();
		await seedUpToDate(ctx, SLUG, recorded());
		await saveScript(ctx, "A story told in pictures.");
		await show(ctx);

		// WHEN the user approves it
		const approved = await run(scriptApprove.run({ post: SLUG }, ctx, REAL));

		// THEN the next step is a dry run, never the paid run
		expect(approved.nextSteps[0]).toMatchObject({
			tool: "image_generate",
			args: { post: SLUG, dryRun: true },
		});
		expect((await show(ctx)).price).toBeUndefined();
	});
});

const problemIn = (price: PostPrice | undefined) =>
	price !== undefined && "problem" in price ? price.problem : undefined;

describe("a price that can't be worked out", () => {
	it.each<{
		readonly what: string;
		readonly fields: PostFields;
		readonly break: (ctx: Context) => void;
		readonly says: string;
	}>([
		{
			what: "the ledger can't be read",
			fields: recorded(),
			break: (ctx) => {
				mkdirSync(ctx.paths.data, { recursive: true });
				writeFileSync(ledgerFile(ctx), "not json\n{}\n");
			},
			says: "ledger",
		},
		{
			what: "a character has no pictures",
			fields: recorded({
				beats: {
					inputHash: "b",
					items: [
						{ index: 0, start: 0, end: 4, text: "one", prompt: "a door", characters: ["maria"] },
					],
				},
			}),
			break: () => {},
			says: "character add --name maria",
		},
		{
			what: "the model takes no pictures",
			fields: recorded({
				beats: {
					inputHash: "b",
					items: [
						{ index: 0, start: 0, end: 4, text: "one", prompt: "a door", characters: ["maria"] },
					],
				},
			}),
			break: (ctx) => void seedCharacter(ctx, "maria", "front"),
			says: "fake-cast",
		},
	])("should still show the post, and say why, when $what", async ({ fields, says, ...given }) => {
		// GIVEN a post that waits for the approval, and what keeps its price from being worked out
		const ctx = studio();
		await seedUpToDate(ctx, SLUG, fields);
		given.break(ctx);

		// WHEN it's shown
		const shown = await show(ctx);

		// THEN the problem stands in for the price
		expect(problemIn(shown.price)).toContain(says);
		// AND its fix comes first, as the agent's own step, with the approval left for after it
		expect(shown.nextSteps[0]).toMatchObject({ by: "agent" });
		expect(shown.next.indexOf(says)).toBeLessThan(shown.next.indexOf(APPROVAL));
		expect(approvalNote(shown)).toContain("Ask for it once the price is known");
	});

	it("should lead to choosing a voice the brand doesn't have, before the approval", async () => {
		// GIVEN a post whose script names a voice nobody saved
		const ctx = studio();
		await seedPost(ctx, SLUG);

		// WHEN the script is saved
		const saved = await saveScript(ctx, "voice: grandma\nlanguage: en\nHello there.");

		// THEN finding and saving the voice come first, as calls, then the approval
		expect(problemIn(saved.price)).toContain("grandma");
		expect(saved.nextSteps).toMatchObject([
			{ by: "agent", tool: "voice_search", args: { language: "en" } },
			{ by: "agent", tool: "voice_add", args: { name: "grandma", languages: "en" } },
			{ by: "user", cli: APPROVAL },
		]);
		// AND an agent on a running MCP server hears why the voice it saves isn't there yet
		expect(saved.nextSteps[1]?.note).toContain("restarts the MCP server");
	});

	it("should give no price for a voice-over that audio voice would refuse", async () => {
		// GIVEN AI music made from the script
		const ctx = studio();
		await seedPost(ctx, SLUG);
		await saveScript(ctx, "music: slow warm piano\nA story told in pictures.");
		await run(scriptApprove.run({ post: SLUG }, ctx, REAL));
		await run(
			audioMusic.run({ post: SLUG, under: false, seconds: 30, model: undefined }, ctx, REAL),
		);

		// WHEN the script names a voice instead
		const saved = await saveScript(ctx, "voice: narrator\nHello there.");

		// THEN the refusal stands in for the price
		expect(problemIn(saved.price)).toContain("so no voice-over was made");
	});

	it("should say to save a script edited by hand again, whatever is paid for", async () => {
		// GIVEN an unapproved script whose file changed since it was saved
		const ctx = studio();
		await seedPost(ctx, SLUG);
		await saveScript(ctx, "voice: narrator\nHello there.");
		writeFileSync(join(postDir(ctx, SLUG), "script.md"), "voice: narrator\nSomething else.");

		// WHEN the post is shown
		const shown = await show(ctx);

		// THEN that's the problem named, and saving it comes before the approval
		expect(problemIn(shown.price)).toContain("script.md changed since it was saved");
		expect(shown.nextSteps).toMatchObject([
			{ by: "agent", tool: "script_set", args: { post: SLUG } },
			{ by: "user", cli: APPROVAL },
		]);
	});

	it("should not name the approval itself as what keeps the price unknown", async () => {
		// GIVEN beat 0's image paid for with a provider that's no longer the one in use
		const ctx = studio();
		const fields = recorded();
		await seedUpToDate(ctx, SLUG, {
			...fields,
			beats: {
				inputHash: "b",
				items: (fields.beats?.items ?? []).map((beat) =>
					beat.index === 0
						? {
								...beat,
								pending: {
									provider: "another",
									model: "m",
									inputHash: "h",
									requestId: "r",
									statusUrl: "https://images.example/r/status",
									responseUrl: "https://images.example/r",
									seed: 1,
									ledgerId: "l",
								},
							}
						: beat,
				),
			},
		});

		// WHEN the post is shown
		const shown = await show(ctx);

		// THEN it says what's in the way, not only that the approval is
		expect(problemIn(shown.price)).toContain("Beat 0 has a request already paid for with another");
		expect(problemIn(shown.price)).not.toContain("isn't approved");
		// AND the approval is what clears it, so nothing comes before it
		expect(shown.nextSteps).toHaveLength(1);
		expect(approvalNote(shown)).toContain("Its price can't be worked out yet");
	});

	it("should still show the post when its world can't be read", async () => {
		// GIVEN a post in a world whose file misspells `style`, so it isn't valid
		const ctx = studio();
		seedWorld(ctx, "dream", { stile: "pastel haze" });
		await seedUpToDate(ctx, SLUG, recorded({ world: "dream" }));

		// WHEN it's shown
		const shown = await show(ctx);

		// THEN it's shown, with no amount
		expect(shown.slug).toBe(SLUG);
		expect(shown.price === undefined || problemIn(shown.price) !== undefined).toBe(true);
	});

	it("should still show the post when working it out throws", async () => {
		// GIVEN an image provider whose models throw when they're read
		const ctx = studio();
		await seedUpToDate(ctx, SLUG, recorded());
		const broken = Object.defineProperty(fakeImageMaker(), "models", {
			get: () => {
				throw new Error("a bug");
			},
		});
		const logged: Array<string> = [];

		// WHEN it's shown
		const shown = await show(
			{ ...ctx, log: (line) => void logged.push(line) },
			fakePorts({ imageMaker: broken }),
		);

		// THEN the post and its approval step are there, and the log says what threw
		expect(problemIn(shown.price)).toBe("An error in shorts-studio, not in the post.");
		expect(logged.join()).toContain("a bug");
		expect(approvalNote(shown)).not.toBe("");
	});
});
