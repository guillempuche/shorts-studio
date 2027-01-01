import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Beat, Brand, Context, Post } from "@shorts-studio/manifest";
import {
	mapBeats,
	postDir,
	readPost,
	stageOf,
	updatePost,
	worldFile,
} from "@shorts-studio/manifest";
import { tempDir, testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { NO_HINTS } from "../draft-hints.ts";
import { withPostBrand } from "../post-brand.ts";
import { draftInputHash } from "../render/freshness.ts";
import { fakeBrands } from "../test/brands.ts";
import { seedCharacter } from "../test/characters.ts";
import { fakePorts, run, runFailure } from "../test/fakes.ts";
import {
	approveAsIs,
	blockManifest,
	type PostFields,
	SAVED_SCRIPT,
	seedPost,
	whileAsked,
} from "../test/posts.ts";
import { expectValidStep } from "../test/steps.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { scriptApprove, scriptSet } from "./script.ts";

const SLUG = "2026-11-07-approve";
const MODE = { dryRun: false, confirmed: true } as const;

/** A post with audio, a script and two prompted beats, waiting for the user's approval. */
const waitingForApproval = (ctx: Context, more: PostFields = {}) =>
	seedPost(ctx, SLUG, {
		script: SAVED_SCRIPT,
		audio: {
			file: "audio/audio.m4a",
			hash: "a",
			origin: "mine",
			kind: "speech",
			durationSec: 4,
			source: "voice.m4a",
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

const postOf = (ctx: Context) => Effect.runPromise(readPost(ctx, SLUG));

describe("script approve", () => {
	it("should record the script, the audio and every prompt the user approved", async () => {
		// GIVEN a post waiting for approval
		const ctx = testContext();
		await waitingForApproval(ctx);

		// WHEN the user approves it in their terminal
		await run(scriptApprove.run({ post: SLUG }, ctx, MODE));

		// THEN the approval names what images will be made from
		const script = (await postOf(ctx)).script;
		expect(script?.approvedHash).toBe(SAVED_SCRIPT.hash);
		expect(script?.approvedAudio).toBe("a");
		expect(script?.approvedPrompts).toEqual(["a red door", "a blue sky"]);
		expect(stageOf(await postOf(ctx))).toBe("assets");
	});

	it("should approve nothing when no one is at a terminal, since the decision is the user's", async () => {
		// GIVEN a post waiting for approval, and a command run from an agent's shell
		const ctx = testContext({ interactive: false });
		await waitingForApproval(ctx);

		// WHEN the script is approved
		const error = await runFailure(scriptApprove.run({ post: SLUG }, ctx, MODE));

		// THEN it stays unapproved, and the user is asked to run it themselves
		expect(error.code).toBe("needs-approval");
		expect(error.fix).toContain("terminal");
		expect((await postOf(ctx)).script?.approvedHash).toBeUndefined();
		// AND the step is the user's, with the command and no tool
		expect(error.nextSteps[0]).toMatchObject({
			by: "user",
			cli: `shorts-studio script approve --post ${SLUG}`,
		});
		expect(error.nextSteps[0]?.tool).toBeUndefined();
	});

	it("should approve nothing in an agent's shell, even when it has a terminal", async () => {
		// GIVEN a post waiting for approval, and an agent's pseudo-terminal that carries its marker
		const ctx = testContext({ interactive: true, agentShell: "CLAUDECODE" });
		await waitingForApproval(ctx);

		// WHEN the script is approved
		const error = await runFailure(scriptApprove.run({ post: SLUG }, ctx, MODE));

		// THEN it stays unapproved, and the user is asked to use a terminal outside the agent
		expect(error.code).toBe("needs-approval");
		expect(error.fix).toContain("outside the agent");
		expect((await postOf(ctx)).script?.approvedHash).toBeUndefined();
	});

	it("should ask the person to confirm, and approve nothing when they decline", async () => {
		// GIVEN a post waiting for approval, at a terminal, and a person who declines when asked
		const asked: Array<string> = [];
		const ctx = testContext({
			confirmDecision: (question) =>
				Effect.promise(async () => {
					asked.push(question);
					return "no" as const;
				}),
		});
		await waitingForApproval(ctx);

		// WHEN the script is approved
		const error = await runFailure(scriptApprove.run({ post: SLUG }, ctx, MODE));

		// THEN they were asked about this very command
		expect(asked).toHaveLength(1);
		expect(asked[0]).toContain(`script approve --post ${SLUG}`);
		// AND it stays unapproved, waiting on the user
		expect(error.code).toBe("needs-approval");
		expect(error.message).toContain("wasn't confirmed");
		expect((await postOf(ctx)).script?.approvedHash).toBeUndefined();
	});
});

describe("script approve, when something changes while it asks", () => {
	const change = (ctx: Context, to: (post: Post) => Post) =>
		Effect.runPromise(updatePost(ctx, SLUG, "test", (post) => Effect.succeed(to(post))));
	/** Gives beat `index` these fields. */
	const changeBeat = (ctx: Context, index: number, fields: Partial<Beat>) =>
		change(ctx, (post) =>
			mapBeats(post, (beat) => (beat.index === index ? { ...beat, ...fields } : beat)),
		);
	const saveScript = (ctx: Context, text: string, hook?: string) =>
		run(scriptSet.run({ post: SLUG, text, file: undefined, hook }, ctx, MODE));
	const approve = (ctx: Context) => scriptApprove.run({ post: SLUG }, ctx, MODE);

	/** The post above in the world daylight, whose beat 1 shows maria, each with a picture. */
	const withPictures = async () => {
		const ctx = testContext();
		seedWorld(ctx, "daylight", { style: "soft daylight" });
		seedWorld(ctx, "dream", { style: "pastel haze" });
		seedWorldPictures(ctx, "daylight", "window");
		seedCharacter(ctx, "maria", "front");
		seedCharacter(ctx, "joan", "front");
		await waitingForApproval(ctx, { world: "daylight" });
		await changeBeat(ctx, 1, { characters: ["maria"] });
		return ctx;
	};

	it.each<{ what: string; says: string; to: (ctx: Context) => unknown }>([
		{
			what: "the script is saved again",
			says: "the script",
			to: (ctx) => saveScript(ctx, "Another story.\n"),
		},
		{
			what: "a prompt changes",
			says: "the prompt of beat 1",
			to: (ctx) => changeBeat(ctx, 1, { prompt: "a wolf" }),
		},
		{
			what: "the audio is replaced",
			says: "the audio",
			to: (ctx) =>
				change(ctx, (post) =>
					post.audio === undefined ? post : { ...post, audio: { ...post.audio, hash: "b" } },
				),
		},
		{
			what: "a beat moves to another world",
			says: "the world of beat 0",
			to: (ctx) => changeBeat(ctx, 0, { world: "dream" }),
		},
		{
			what: "a beat names someone else",
			says: "the characters of beat 1",
			to: (ctx) => changeBeat(ctx, 1, { characters: ["joan"] }),
		},
		{
			what: "a beat carries on from the one before",
			says: "whether beat 1 continues from the beat before",
			to: (ctx) => changeBeat(ctx, 1, { continues: true }),
		},
		{
			what: "a character gets another picture",
			says: "maria's pictures",
			to: (ctx) => seedCharacter(ctx, "maria", "side"),
		},
		{
			what: "a world gets another picture",
			says: "the pictures of world daylight",
			to: (ctx) => seedWorldPictures(ctx, "daylight", "door"),
		},
		{
			what: "the hook changes",
			says: "the hook",
			to: (ctx) => saveScript(ctx, "The story.\n", "You never saw this"),
		},
	])("should approve nothing when $what", async ({ says, to }) => {
		// GIVEN a post waiting for approval
		const ctx = await withPictures();

		// WHEN that changes while the user is asked, and they say yes
		const error = await runFailure(approve(whileAsked(ctx, async () => to(ctx))));

		// THEN nothing is approved, and only what changed is named
		expect(error.code).toBe("stale");
		expect(error.message).toBe(
			`${SLUG} changed (${says}) while you were asked, so nothing was recorded.`,
		);
		expect((await postOf(ctx)).script?.approvedHash).toBeUndefined();
		// AND they're told where to read it, and the command to decide again
		expect(error.fix).toContain(`review serve --post ${SLUG}`);
		expect(error.nextSteps).toMatchObject([
			{ by: "user", cli: `shorts-studio script approve --post ${SLUG}` },
		]);
	});

	/** narrator as the voice `voiceId`. */
	const narrator = (voiceId: string): Brand => ({
		voices: { narrator: { provider: "fake-voices", voiceId, languages: ["en"] } },
	});

	it.each([
		["brand.json", undefined],
		["the post's brand profile", "north"],
	])("should approve nothing when a voice it names changes in %s", async (_, profile) => {
		// GIVEN a script read by narrator, in a brand whose file is read again each time
		let voiceId = "v1";
		const ctx = testContext({
			...(profile === undefined ? { brand: narrator("v1") } : {}),
			brandNow: () => ({ brand: profile === undefined ? narrator(voiceId) : {}, issues: [] }),
		});
		const brands = {
			...fakeBrands(),
			load: (dataDir: string, name: string) =>
				fakeBrands({ north: { brand: narrator(voiceId) } }).load(dataDir, name),
		};
		await waitingForApproval(ctx, profile === undefined ? {} : { brand: profile });
		await saveScript(ctx, "voice: narrator\nThe story.");

		// WHEN narrator becomes another voice while the user is asked
		const asking = whileAsked(ctx, async () => {
			voiceId = "v2";
		});
		const error = await runFailure(
			withPostBrand(scriptApprove).run({ post: SLUG }, asking, MODE),
			fakePorts({ brands }),
		);

		// THEN nothing is approved, and the voice is named
		expect(error.code).toBe("stale");
		expect(error.message).toContain("(the voice narrator)");
		expect((await postOf(ctx)).script?.approvedHash).toBeUndefined();
	});

	it("should name only what changed during the question, not since the last approval", async () => {
		// GIVEN an approved post whose beat 0 got another prompt since
		const ctx = await withPictures();
		await run(approve(ctx));
		await changeBeat(ctx, 0, { prompt: "a green door" });

		// WHEN beat 1's prompt changes while they're asked to approve it again
		const error = await runFailure(
			approve(whileAsked(ctx, () => changeBeat(ctx, 1, { prompt: "a wolf" }))),
		);

		// THEN only beat 1 is named, and the first approval is kept as it was
		expect(error.message).toContain("(the prompt of beat 1)");
		expect((await postOf(ctx)).script?.approvedPrompts).toEqual(["a red door", "a blue sky"]);
	});

	it("should not send the user to the page for an approved script the page doesn't list", async () => {
		// GIVEN an approved post
		const ctx = await withPictures();
		await run(approve(ctx));

		// WHEN only its hook changes while they approve it again, which leaves the approval in place
		const error = await runFailure(
			approve(whileAsked(ctx, () => saveScript(ctx, "The story.\n", "You never saw this"))),
		);

		// THEN they're told to see the post itself, since the page shows nothing to approve
		expect(error.message).toContain("(the hook)");
		expect(error.fix).toContain(`post show --post ${SLUG} --json`);
		expect(error.fix).not.toContain("review serve");
	});

	it("should approve nothing when script.md is edited by hand meanwhile", async () => {
		// GIVEN a post waiting for approval
		const ctx = await withPictures();
		const file = join(postDir(ctx, SLUG), "script.md");

		// WHEN its file is edited while the user is asked
		const error = await runFailure(
			approve(whileAsked(ctx, async () => writeFileSync(file, "Another story.\n"))),
		);

		// THEN nothing is approved, and the file is saved first, then approved
		expect(error.code).toBe("stale");
		expect(error.nextSteps).toMatchObject([
			{ by: "agent", tool: "script_set", args: { post: SLUG, file } },
			{ by: "user", cli: `shorts-studio script approve --post ${SLUG}` },
		]);
		expect((await postOf(ctx)).script?.approvedHash).toBeUndefined();
	});

	it("should approve nothing on a post archived meanwhile", async () => {
		// GIVEN a post waiting for approval
		const ctx = await withPictures();

		// WHEN it's archived while the user is asked
		const error = await runFailure(
			approve(
				whileAsked(ctx, () => change(ctx, (post) => ({ ...post, archivedAt: "2026-11-07" }))),
			),
		);

		// THEN it's refused as any archived post is
		expect(error.code).toBe("conflict");
		expect((await postOf(ctx)).script?.approvedHash).toBeUndefined();
	});

	it("should say a world is gone rather than that something changed", async () => {
		// GIVEN a post in the world daylight
		const ctx = await withPictures();

		// WHEN daylight's file is removed while the user is asked
		const error = await runFailure(
			approve(whileAsked(ctx, async () => rmSync(worldFile(ctx, "daylight")))),
		);

		// THEN the refusal is the world's own, with what restores it
		expect(error.code).toBe("not-found");
		expect(error.message).toContain("No world daylight");
		expect((await postOf(ctx)).script?.approvedHash).toBeUndefined();
	});

	it("should approve when only a note and the copy changed", async () => {
		// GIVEN a post waiting for approval
		const ctx = await withPictures();

		// WHEN a note from the page and the copy arrive while the user is asked
		const approved = await run(
			approve(
				whileAsked(ctx, () =>
					change(ctx, (post) => ({
						...post,
						waitingNotes: { draft: [{ id: "n", at: "x", frame: 0, draftHash: "d", text: "dark" }] },
						copy: { tiktok: { description: "A walk at dawn" } },
					})),
				),
			),
		);

		// THEN the script is approved, with the pictures they were asked about
		expect(approved.characters).toEqual([{ name: "maria", pictures: 1 }]);
		expect(stageOf(await postOf(ctx))).toBe("assets");
		// AND the copy saved meanwhile is kept
		expect((await postOf(ctx)).copy?.tiktok?.description).toBe("A walk at dawn");
	});
});

describe("script approve, refused before it asks", () => {
	it.each<{ what: string; code: string; spoil: (ctx: Context) => unknown }>([
		{
			what: "the post has no script",
			code: "not-found",
			spoil: (ctx) =>
				Effect.runPromise(
					updatePost(ctx, SLUG, "test", ({ script: _, ...post }) => Effect.succeed(post)),
				),
		},
		{
			what: "script.md was edited by hand",
			code: "stale",
			spoil: (ctx) => writeFileSync(join(postDir(ctx, SLUG), "script.md"), "Another story.\n"),
		},
		{
			what: "script.md is gone",
			code: "stale",
			spoil: (ctx) => rmSync(join(postDir(ctx, SLUG), "script.md")),
		},
		{
			what: "a beat names a character without pictures",
			code: "usage",
			spoil: (ctx) =>
				Effect.runPromise(
					updatePost(ctx, SLUG, "test", (post) =>
						Effect.succeed(mapBeats(post, (beat) => ({ ...beat, characters: ["maria"] }))),
					),
				),
		},
	])("should not ask the user when $what", async ({ code, spoil }) => {
		// GIVEN a post that can't be approved as it is, and a person at the terminal
		let questions = 0;
		const ctx = testContext({
			confirmDecision: () =>
				Effect.sync(() => {
					questions++;
					return "yes";
				}),
		});
		await waitingForApproval(ctx);
		await spoil(ctx);

		// WHEN they approve it
		const error = await runFailure(scriptApprove.run({ post: SLUG }, ctx, MODE));

		// THEN it's refused without asking them, with a step that can be followed
		expect(error.code).toBe(code);
		expect(questions).toBe(0);
		for (const step of error.nextSteps) expectValidStep(step, "the refusal");
		expect((await postOf(ctx)).script?.approvedHash).toBeUndefined();
	});
});

describe("script set", () => {
	it("should fail with a fix, not crash, when the path given is a folder", async () => {
		// GIVEN a post, and a folder passed where the script file goes
		const ctx = testContext();
		await waitingForApproval(ctx);
		const folder = tempDir();

		// WHEN the script is set from it
		const error = await runFailure(
			scriptSet.run({ post: SLUG, text: undefined, file: folder, hook: undefined }, ctx, MODE),
		);

		// THEN it is a usage error naming the folder
		expect(error.code).toBe("usage");
		expect(error.message).toBe(`${folder} is a folder.`);
	});
});

describe("script set, inline or from a file", () => {
	const set = (
		ctx: Context,
		input: { readonly text?: string; readonly file?: string; readonly hook?: string },
	) =>
		scriptSet.run({ post: SLUG, text: input.text, file: input.file, hook: input.hook }, ctx, MODE);
	const scriptFile = (ctx: Context) => join(postDir(ctx, SLUG), "script.md");

	it("should save a script passed inline", async () => {
		// GIVEN a post
		const ctx = testContext();
		await waitingForApproval(ctx);

		// WHEN its script is passed as text
		await run(set(ctx, { text: "# Morning\nA story.\n" }));

		// THEN script.md holds that text
		expect(readFileSync(scriptFile(ctx), "utf8")).toBe("# Morning\nA story.\n");
	});

	it("should keep the script and its approval as they were when post.json can't be written", async () => {
		// GIVEN an approved post whose post.json can't be written
		const ctx = testContext();
		await waitingForApproval(ctx);
		await approveAsIs(ctx, SLUG);
		const before = await postOf(ctx);
		const unblock = blockManifest(ctx, SLUG);

		// WHEN another script is saved
		const error = await runFailure(set(ctx, { text: "Another story.\n" }));
		unblock();

		// THEN it fails, and the file is still the text the approval counts for
		expect(error.code).toBe("failed");
		expect(readFileSync(scriptFile(ctx), "utf8")).toBe("The story.\n");
		expect(await postOf(ctx)).toEqual(before);
		// AND no copy of the new text is left in the post's folder
		expect(readdirSync(postDir(ctx, SLUG)).filter((name) => name.startsWith("script"))).toEqual([
			"script.md",
		]);
	});

	it("should leave no script behind when a post's first one can't be recorded", async () => {
		// GIVEN a post with no script, whose post.json can't be written
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const unblock = blockManifest(ctx, SLUG);

		// WHEN a script is saved
		const error = await runFailure(set(ctx, { text: "The story.\n" }));
		unblock();

		// THEN it fails, and there's no script file
		expect(error.code).toBe("failed");
		expect(readdirSync(postDir(ctx, SLUG)).filter((name) => name.startsWith("script"))).toEqual([]);
	});

	it("should refuse the text and a file together, saving nothing", async () => {
		// GIVEN a post, and a script file
		const ctx = testContext();
		await waitingForApproval(ctx);
		const file = join(tempDir(), "script.md");
		writeFileSync(file, "# From a file\n");

		// WHEN both are given
		const error = await runFailure(set(ctx, { text: "# Inline\n", file }));

		// THEN it is a usage error, and the script is kept as it was
		expect(error.code).toBe("usage");
		expect(readFileSync(scriptFile(ctx), "utf8")).toBe("The story.\n");
	});

	it("should refuse no script at all, naming both forms", async () => {
		// GIVEN a post
		const ctx = testContext();
		await waitingForApproval(ctx);

		// WHEN neither the text nor a file is given
		const error = await runFailure(set(ctx, {}));

		// THEN it is a usage error whose fix names both forms
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--text <script>");
		expect(error.fix).toContain("--file <script.md>");
	});

	it("should name the full path of a relative file that isn't there", async () => {
		// GIVEN a post
		const ctx = testContext();
		await waitingForApproval(ctx);

		// WHEN its script is read from a relative path with no file
		const error = await runFailure(set(ctx, { file: "missing.md" }));

		// THEN it is not found, naming the full path it looked at
		expect(error.code).toBe("not-found");
		expect(error.message).toBe(`No file at ${resolve("missing.md")}.`);
	});

	it("should refuse an empty script, saving nothing", async () => {
		// GIVEN a post
		const ctx = testContext();
		await waitingForApproval(ctx);

		// WHEN its script is only blank lines
		const error = await runFailure(set(ctx, { text: " \n\n" }));

		// THEN it is a usage error, and the script is kept as it was
		expect(error.code).toBe("usage");
		expect(readFileSync(scriptFile(ctx), "utf8")).toBe("The story.\n");
	});

	it("should refuse a hook of more than seven words", async () => {
		// GIVEN a post
		const ctx = testContext();
		await waitingForApproval(ctx);

		// WHEN the hook has nine words
		const error = await runFailure(
			set(ctx, { text: "# A\n", hook: "one two three four five six seven eight nine" }),
		);

		// THEN it is a usage error saying 3 to 7 words
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("3 to 7 words");
	});

	it("should remove the hook when given an empty one", async () => {
		// GIVEN a post with a hook
		const ctx = testContext();
		await waitingForApproval(ctx);
		await run(set(ctx, { text: "# A\n", hook: "Wake up before the sun" }));

		// WHEN the hook is set to ""
		await run(set(ctx, { text: "# A\n", hook: "" }));

		// THEN the post has no hook
		expect((await postOf(ctx)).script?.hook).toBeUndefined();
	});

	it("should keep the approval when only the hook changes, and make the draft out of date", async () => {
		// GIVEN an approved post with a hook
		const ctx = testContext();
		await waitingForApproval(ctx);
		await run(set(ctx, { text: "# A\n", hook: "Wake up before the sun" }));
		await approveAsIs(ctx, SLUG);
		const before = draftInputHash(await postOf(ctx), 1, NO_HINTS);

		// WHEN only the hook changes
		const result = await run(set(ctx, { text: "# A\n", hook: "The sun waits for nobody" }));

		// THEN the script stays approved
		expect(result.approved).toBe(true);
		// AND the draft's inputs changed, so the next render makes it again
		expect(draftInputHash(await postOf(ctx), 1, NO_HINTS)).not.toBe(before);
	});
});

describe("script set, against the platforms' limits", () => {
	/** `count` words in a script, with a voice-over if `voice` names one. */
	const scriptOf = (count: number, voice?: string) =>
		`${voice === undefined ? "" : `voice: ${voice}\n\n`}${Array.from({ length: count }, () => "word").join(" ")}`;
	const set = (ctx: Context, text: string) =>
		run(scriptSet.run({ post: SLUG, text, file: undefined, hook: undefined }, ctx, MODE));

	it("should warn that a 600-word voice-over would run past 180 s, as an estimate the agent fixes", async () => {
		// GIVEN a new post, and a voice-over script of 600 words: about 225 s at 160 a minute
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN the script is saved
		const result = await set(ctx, scriptOf(600, "narrator"));

		// THEN it warns for YouTube and Instagram, about 45 s over, marked as estimated
		const [warning] = result.lengthWarnings ?? [];
		expect(warning).toMatchObject({ platform: "instagram", overSec: 45, estimated: true });
		// AND the fix is the agent's to take now: save a script about 120 words shorter
		expect(warning?.fix).toMatchObject({ by: "agent", tool: "script_set", fill: ["file"] });
		expect(warning?.fix.note).toContain("Cut about 120 words");
		expectValidStep(warning?.fix ?? { by: "user" }, "script set's fix");
		expect(scriptSet.render?.(result)).toContain("about 45 s over");
	});

	it("should leave shortening an approved script to the user", async () => {
		// GIVEN a 600-word voice-over script the user approved
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const text = scriptOf(600, "narrator");
		await set(ctx, text);
		await approveAsIs(ctx, SLUG);

		// WHEN the same script is saved again
		const result = await set(ctx, text);

		// THEN it stays approved, and the fix is to ask the user: there's nothing new to approve yet
		expect(result.approved).toBe(true);
		const fix = result.lengthWarnings?.[0]?.fix;
		expect(fix).toMatchObject({ by: "user", note: expect.stringContaining("approve it again") });
		expect(fix?.cli).toBeUndefined();
	});

	it("should give no length warning to a short voice-over", async () => {
		// GIVEN a voice-over script of 100 words, under 40 s
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN the script is saved
		// THEN nothing warns
		expect((await set(ctx, scriptOf(100, "narrator"))).lengthWarnings).toBeUndefined();
	});

	it("should guess no length for a script with no voice-over", async () => {
		// GIVEN 600 words with no voice: line, a script nobody reads aloud as it is
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN the script is saved
		// THEN nothing warns
		expect((await set(ctx, scriptOf(600))).lengthWarnings).toBeUndefined();
	});
});
