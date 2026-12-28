import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { stageOf } from "@shorts-studio/domain/post";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { NO_HINTS } from "../draft-hints.ts";
import { postDir, readPost } from "../post-store.ts";
import { draftInputHash } from "../render/freshness.ts";
import { tempDir, testContext } from "../test/context.ts";
import { run, runFailure } from "../test/fakes.ts";
import { approveAsIs, seedPost } from "../test/posts.ts";
import { expectValidStep } from "../test/steps.ts";
import { scriptApprove, scriptSet } from "./script.ts";

const SLUG = "2026-11-07-approve";
const MODE = { dryRun: false, confirmed: true } as const;

/** A post with audio, a script and two prompted beats, waiting for the user's approval. */
const waitingForApproval = (ctx: Context) =>
	seedPost(ctx, SLUG, {
		script: { file: "script.md", hash: "s" },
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
		expect(script?.approvedHash).toBe("s");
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
			confirmDecision: async (question) => {
				asked.push(question);
				return "no";
			},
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

	it("should refuse the text and a file together, saving nothing", async () => {
		// GIVEN a post, and a script file
		const ctx = testContext();
		await waitingForApproval(ctx);
		const file = join(tempDir(), "script.md");
		writeFileSync(file, "# From a file\n");

		// WHEN both are given
		const error = await runFailure(set(ctx, { text: "# Inline\n", file }));

		// THEN it is a usage error, and no script is saved
		expect(error.code).toBe("usage");
		expect(existsSync(scriptFile(ctx))).toBe(false);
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

		// THEN it is a usage error, and no script is saved
		expect(error.code).toBe("usage");
		expect(existsSync(scriptFile(ctx))).toBe(false);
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

		// THEN it stays approved, and the fix is the user's: a shorter script needs approving again
		expect(result.approved).toBe(true);
		expect(result.lengthWarnings?.[0]?.fix).toMatchObject({
			by: "user",
			cli: `shorts-studio script approve --post ${SLUG}`,
		});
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
