import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@shorts-studio/manifest";
import { postDir } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { fakeMediaTools, fakePorts, run, runFailure } from "../test/fakes.ts";
import { seedPost } from "../test/posts.ts";
import { expectValidStep } from "../test/steps.ts";
import { sourceImport } from "./source.ts";

const SLUG = "2026-11-04-source";
const MODE = { dryRun: false, confirmed: true } as const;

/** A file of the user's, outside the posts folder. */
const userFile = (ctx: Context, name: string): string => {
	mkdirSync(ctx.paths.data, { recursive: true });
	writeFileSync(join(ctx.paths.data, name), "sound");
	return join(ctx.paths.data, name);
};

const manifestOf = (ctx: Context) => readFileSync(join(postDir(ctx, SLUG), "post.json"), "utf8");

const importFile = (ctx: Context, file: string) =>
	sourceImport.run({ post: SLUG, file, origin: "mine", kind: "speech" }, ctx, MODE);

const AUDIO = {
	file: "audio/audio.m4a",
	hash: "a",
	durationSec: 10,
	origin: "mine",
	kind: "speech",
	source: "source import",
} as const;

describe("source import", () => {
	it("should import audio it can hear", async () => {
		// GIVEN a post and a recording
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN it is imported
		const result = await run(importFile(ctx, userFile(ctx, "voice.m4a")));

		// THEN the post's audio is saved
		expect(result.file).toBe(join(postDir(ctx, SLUG), "audio", "audio.m4a"));
	});

	it("should answer a link with a question first, and the download last, in a terminal", async () => {
		// GIVEN a post, and a reel's link with characters a shell reads
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const before = manifestOf(ctx);
		const link = "https://example.com/reel/1/?a=1&b=$(id)";

		// WHEN the link is given as the file
		const error = await runFailure(
			sourceImport.run({ post: SLUG, file: link, origin: "others", kind: "music" }, ctx, MODE),
		);

		// THEN it is a usage error saying it's a link
		expect(error.code).toBe("usage");
		expect(error.message).toBe(`${link} is a link, and source import takes a file.`);
		// AND it asks what they liked, then a new script, or the file they saved, or the download, with
		// the link quoted and what was said about the audio kept
		const command = `shorts-studio source download --url '${link}' --post ${SLUG} --origin others --kind music`;
		expect(error.fix).toMatch(/^Ask what they liked/);
		expect(error.fix).toContain(command);
		expect(error.nextSteps).toEqual([
			{ by: "user", note: expect.stringContaining("What do they like") },
			expect.objectContaining({ tool: "script_set", args: { post: SLUG, text: "<script>" } }),
			expect.objectContaining({
				or: true,
				tool: "source_import",
				args: { post: SLUG, file: "<saved-file>", origin: "others", kind: "music" },
				note: expect.stringContaining("the CapCut export leaves it out"),
			}),
			expect.objectContaining({ by: "user", or: true, cli: command }),
		]);
		for (const step of error.nextSteps ?? []) expectValidStep(step, "a link");
		expect(manifestOf(ctx)).toBe(before);
	});

	it("should leave the terminal command out of a link's answer over MCP", async () => {
		// GIVEN a post
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN an agent passes on a link as the user's own video
		const input = { post: SLUG, file: "https://example.com/reel/1/", origin: "mine" } as const;
		const error = await runFailure(
			sourceImport.run({ ...input, kind: "speech" }, ctx, { ...MODE, via: "mcp" }),
		);

		// THEN nothing names the download, and the file step says what to do if it isn't theirs
		expect(JSON.stringify([error.fix, error.nextSteps])).not.toContain("source download");
		expect(error.nextSteps?.at(-1)).toMatchObject({
			tool: "source_import",
			note: expect.stringContaining("use origin others if it isn't theirs"),
		});
	});

	it.each([
		["a script", { script: { file: "script.md", hash: "s" } }],
		["audio", { audio: AUDIO }],
	] as const)("should start another post for a link when this one has %s", async (_, has) => {
		// GIVEN a post with its story
		const ctx = testContext();
		await seedPost(ctx, SLUG, has);

		// WHEN a link is given as the file
		const error = await runFailure(importFile(ctx, "https://example.com/reel/1/"));

		// THEN something new goes in a post of its own, and no step replaces this one's script
		const tools = error.nextSteps?.map((step) => step.tool);
		expect(tools).toEqual([undefined, "post_create", "source_import", undefined]);
		for (const step of error.nextSteps ?? []) expectValidStep(step, "a link");
	});

	it("should keep someone else's sound out of a storyteller's post", async () => {
		// GIVEN a storyteller's post, whose approved draft is the finished video
		const ctx = testContext();
		await seedPost(ctx, SLUG, { mode: "storyteller" });

		// WHEN a link is given as the file
		const error = await runFailure(importFile(ctx, "https://example.com/reel/1/"));

		// THEN the fix has them add the sound when posting, and the file step is for their own video only
		expect(error.fix).toContain("add it in the app when posting");
		expect(error.nextSteps?.find((step) => step.tool === "source_import")?.note).toMatch(
			/^only for a video of their own.*Someone else's sound would stay in/,
		);
	});

	it("should not name the download in its description, which agents read first", () => {
		// GIVEN the tool's description, as an MCP client lists it
		// THEN it says what to ask, and names no terminal command
		expect(sourceImport.description).toContain("first ask what they liked");
		expect(sourceImport.description).not.toContain("source download");
	});

	it("should say the post isn't there before how to download a link into it", async () => {
		// GIVEN no post
		// WHEN a link is given as the file
		const error = await runFailure(importFile(testContext(), "https://example.com/reel/1/"));

		// THEN the post isn't found
		expect(error.code).toBe("not-found");
	});

	it.each([
		[
			"a file ffmpeg can't read",
			{ audioStreams: { "notes.txt": undefined } },
			"notes.txt",
			"isn't audio or video",
		],
		[
			"a video with no sound",
			{ audioStreams: { "silent-film.mp4": 0 } },
			"silent-film.mp4",
			"has no audio track",
		],
		["silence from start to end", { peakDb: { "room.wav": -91 } }, "room.wav", "is silent"],
	] as const)("should refuse %s, naming it and changing nothing", async (_, media, name, says) => {
		// GIVEN a post and that file
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const file = userFile(ctx, name);
		const before = manifestOf(ctx);

		// WHEN it is imported
		const error = await runFailure(
			importFile(ctx, file),
			fakePorts({ mediaTools: fakeMediaTools(media) }),
		);

		// THEN it is a usage error naming the file given, never the temporary one
		expect(error.code).toBe("usage");
		expect(error.message).toContain(file);
		expect(error.message).toContain(says);
		expect(error.message).not.toContain("audio.tmp.m4a");
		// AND post.json is as it was, with no file left behind
		expect(manifestOf(ctx)).toBe(before);
		expect(existsSync(join(postDir(ctx, SLUG), "audio", "audio.tmp.m4a"))).toBe(false);
	});

	it("should refuse a folder, naming it", async () => {
		// GIVEN a post and a folder
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const folder = join(ctx.paths.data, "exports");
		mkdirSync(folder, { recursive: true });

		// WHEN the folder is imported
		const error = await runFailure(importFile(ctx, folder));

		// THEN it is a usage error naming the folder
		expect(error.code).toBe("usage");
		expect(error.message).toContain(folder);
	});
});

describe("source import, against the platforms' limits", () => {
	const importLasting = async (ctx: Context, durationSec: number) =>
		run(
			importFile(ctx, userFile(ctx, "talk.m4a")),
			fakePorts({ mediaTools: fakeMediaTools({ durationSec }) }),
		);

	it("should import a 200-second recording, warning that YouTube and Instagram stop at 180 s", async () => {
		// GIVEN a post with no copy yet, and a 200 s recording
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN it is imported
		const result = await importLasting(ctx, 200);

		// THEN it succeeds and warns, 20 s over, for each platform past its limit
		expect(
			result.lengthWarnings?.map(({ platform, limitSec, overSec }) => [
				platform,
				limitSec,
				overSec,
			]),
		).toEqual([
			["instagram", 180, 20],
			["youtube", 180, 20],
		]);
		// AND the fix is the user's: only they choose to cut their recording
		for (const warning of result.lengthWarnings ?? []) {
			expect(warning.fix.by).toBe("user");
			expectValidStep(warning.fix, warning.platform);
		}
		// AND the text says so
		expect(sourceImport.render?.(result)).toContain(
			"Warning: YouTube counts a vertical video as a Short up to 180 s: 20 s over.",
		);
	});

	it("should give no length warning for a 60-second recording", async () => {
		// GIVEN a post and a 60 s recording
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN it is imported
		const result = await importLasting(ctx, 60);

		// THEN there's no length warning
		expect(result.lengthWarnings).toBeUndefined();
	});

	it("should check only the platforms the post has copy for", async () => {
		// GIVEN a post with copy for TikTok only, and a 200 s recording
		const ctx = testContext();
		await seedPost(ctx, SLUG, { copy: { tiktok: { description: "a story" } } });

		// WHEN it is imported
		const result = await importLasting(ctx, 200);

		// THEN TikTok's 600 s isn't reached, so there's no warning
		expect(result.lengthWarnings).toBeUndefined();
	});
});

describe("source import, of someone else's sound", () => {
	const importAs = (ctx: Context, origin: "mine" | "others" | "ai") =>
		run(
			sourceImport.run(
				{ post: SLUG, file: userFile(ctx, "reel.mp4"), origin, kind: "speech" },
				ctx,
				MODE,
			),
		);

	it("should warn, in its data and its text, and import it all the same", async () => {
		// GIVEN a post
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN someone else's sound is imported
		const result = await importAs(ctx, "others");

		// THEN it's there, with a warning about it
		expect(JSON.parse(manifestOf(ctx)).audio.origin).toBe("others");
		expect(result.soundWarning).toContain("someone else's sound");
		expect(sourceImport.render?.(result)).toContain("Warning: This video plays someone else");
	});

	it.each(["mine", "ai"] as const)("should say nothing of audio with origin %s", async (origin) => {
		// GIVEN a post
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN that audio is imported
		const result = await importAs(ctx, origin);

		// THEN there's no warning about whose it is
		expect(result.soundWarning).toBeUndefined();
	});
});
