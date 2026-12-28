import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Post, Stage, stageOf } from "@shorts-studio/domain/post";
import { DateTime, Effect } from "effect";
import { describe, expect, it } from "vitest";
import { type Freshness, UP_TO_DATE } from "../manifest/freshness.ts";
import { postDir, readPost } from "../post-store.ts";
import { beatClip } from "../test/clip-tools.ts";
import { testContext } from "../test/context.ts";
import { fakePorts, run } from "../test/fakes.ts";
import { stepsOf } from "../test/post-status.ts";
import {
	approvedAsIs,
	handEdit,
	type PostFields,
	seedPost,
	seedUpToDate,
	withDraft,
} from "../test/posts.ts";
import { expectValidStep } from "../test/steps.ts";
import { imageGenerate } from "./image.ts";
import { postArchive } from "./lifecycle.ts";
import { nextText, postCreate } from "./post.ts";
import { postList, postShow } from "./post-show.ts";

const MODE = { dryRun: false, confirmed: true } as const;

describe("post create, checking the name", () => {
	const create = (post: string) =>
		Effect.gen(function* () {
			const ctx = testContext();
			const error = yield* Effect.flip(
				postCreate.run(
					{
						post,
						title: undefined,
						notes: undefined,
						mode: undefined,
						brand: undefined,
						world: undefined,
					},
					ctx,
					MODE,
				),
			);
			return {
				error,
				folders: existsSync(join(ctx.paths.posts, "mine"))
					? readdirSync(join(ctx.paths.posts, "mine"))
					: [],
			};
		}).pipe(Effect.provide(fakePorts()), Effect.runPromise);

	it.each(["", "2026-11-04-"])(
		"should refuse %j, which has no name, making no folder",
		async (name) => {
			// GIVEN no posts
			// WHEN a post is created with no name
			const { error, folders } = await create(name);

			// THEN it is a usage error, and no folder is made
			expect(error.code).toBe("usage");
			expect(folders).toEqual([]);
		},
	);

	it("should refuse a slug longer than 100 characters, saying how long it is", async () => {
		// GIVEN no posts
		// WHEN a post is created with a name of 120 characters
		const { error, folders } = await create("a".repeat(120));

		// THEN it is a usage error saying the limit, the date included, and this slug's length
		expect(error.code).toBe("usage");
		expect(error.message).toContain("at most 100 characters, the date included");
		expect(error.message).toContain("has 131");
		expect(folders).toEqual([]);
	});

	it("should refuse a slug that starts with a date that doesn't exist", async () => {
		// GIVEN no posts
		// WHEN a post is created as 2026-13-45-x
		const { error, folders } = await create("2026-13-45-x");

		// THEN it is a usage error naming the date, and no folder is made
		expect(error.code).toBe("usage");
		expect(error.message).toContain("2026-13-45");
		expect(folders).toEqual([]);
	});
});

describe("post create", () => {
	it("should put today's date in front of a slug that has none", async () => {
		// GIVEN today is 2026-11-04
		const ctx = testContext();

		// WHEN a post is created as "morning-routine"
		const created = await run(
			postCreate.run(
				{
					post: "morning-routine",
					title: undefined,
					notes: undefined,
					mode: undefined,
					brand: undefined,
					world: undefined,
				},
				ctx,
				MODE,
			),
		);

		// THEN its slug starts with today's date, and the result says so
		expect(created.slug).toBe("2026-11-04-morning-routine");
		expect(created.dateNote).toContain("Today's date went in front");
		// AND its first step imports a file, and names the way in for a link
		expect(created.nextSteps[0]).toMatchObject({
			tool: "source_import",
			note: expect.stringContaining(
				"shorts-studio source download --url <url> --post 2026-11-04-morning-routine",
			),
		});
	});

	it("should date a post made just after midnight by the local day", async () => {
		// GIVEN a machine in Madrid at 00:30 on 5 November, while UTC is still on 4 November
		const ctx = testContext({
			timeZone: DateTime.zoneMakeNamedUnsafe("Europe/Madrid"),
			now: () => new Date("2026-11-04T23:30:00Z"),
		});

		// WHEN a post is created as "morning-routine"
		const created = await run(
			postCreate.run(
				{
					post: "morning-routine",
					title: undefined,
					notes: undefined,
					mode: undefined,
					brand: undefined,
					world: undefined,
				},
				ctx,
				MODE,
			),
		);

		// THEN its slug starts with the local day
		expect(created.slug).toBe("2026-11-05-morning-routine");
	});

	it("should take the slug's date and createdAt from one reading of the clock", async () => {
		// GIVEN a clock that passes midnight while the post is made
		let reads = 0;
		const instants = ["2026-11-04T23:59:59.999Z", "2026-11-05T00:00:00.000Z"];
		const ctx = testContext({ now: () => new Date(instants[Math.min(reads++, 1)] ?? "") });

		// WHEN a post is created as "late"
		const created = await run(
			postCreate.run(
				{
					post: "late",
					title: undefined,
					notes: undefined,
					mode: undefined,
					brand: undefined,
					world: undefined,
				},
				ctx,
				MODE,
			),
		);

		// THEN its slug's date is the day of its createdAt
		const post = await Effect.runPromise(readPost(ctx, created.slug));
		expect(created.slug).toBe("2026-11-04-late");
		expect(post.createdAt).toBe("2026-11-04T23:59:59.999Z");
	});

	it("should keep a slug that already starts with a date", async () => {
		// GIVEN a context
		const ctx = testContext();

		// WHEN a post is created with a dated slug
		const created = await run(
			postCreate.run(
				{
					post: "2026-12-01-advent",
					title: undefined,
					notes: undefined,
					mode: undefined,
					brand: undefined,
					world: undefined,
				},
				ctx,
				MODE,
			),
		);

		// THEN the slug is used as given
		expect(created.slug).toBe("2026-12-01-advent");
		expect(created.dateNote).toBeUndefined();
	});
});

describe("post list", () => {
	it("should list every post it can read, and name the one it can't, whatever the stage", async () => {
		// GIVEN three posts, one of whose post.json isn't JSON
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a");
		await seedPost(ctx, "2026-11-04-b");
		await seedPost(ctx, "2026-11-04-c");
		writeFileSync(join(postDir(ctx, "2026-11-04-b"), "post.json"), "{ cut off");

		// WHEN posts are listed, then listed by stage
		const all = await run(postList.run({ stage: undefined }, ctx, MODE));
		const ideas = await run(postList.run({ stage: "idea" }, ctx, MODE));

		// THEN both list the two others, and name the damaged one with its error and fix
		for (const listed of [all, ideas]) {
			expect(listed.posts.map((post) => post.slug)).toEqual(["2026-11-04-c", "2026-11-04-a"]);
			expect(listed.unreadable?.map((post) => post.slug)).toEqual(["2026-11-04-b"]);
			expect(listed.unreadable?.[0]?.error.fix).toContain("restore it");
		}
		// AND the text lists it last
		const lines = postList.render?.(all).split("\n") ?? [];
		expect(lines[2]).toContain("2026-11-04-b");
	});

	it("should list posts newest first, with their stage and title", async () => {
		// GIVEN an older post with a script and a newer one with a title
		const ctx = testContext();
		await seedPost(ctx, "2026-11-03-older", { script: { file: "script.md", hash: "h" } });
		await seedPost(ctx, "2026-11-04-newer", { brief: { title: "Newer" } });

		// WHEN posts are listed
		const { posts } = await run(postList.run({ stage: undefined }, ctx, MODE));

		// THEN the newer comes first, and each shows its stage
		expect(posts).toEqual([
			{ slug: "2026-11-04-newer", stage: "idea", title: "Newer" },
			{ slug: "2026-11-03-older", stage: "script-ready" },
		]);
	});

	it("should hide archived posts unless asked for that stage", async () => {
		// GIVEN one archived post and one in progress
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-done");
		await seedPost(ctx, "2026-11-04-doing");
		await run(postArchive.run({ post: "2026-11-04-done" }, ctx, MODE));

		// WHEN posts are listed, then listed by stage archived
		const all = await run(postList.run({ stage: undefined }, ctx, MODE));
		const archived = await run(postList.run({ stage: "archived" }, ctx, MODE));

		// THEN the plain list leaves the archived post out
		expect(all.posts.map((p) => p.slug)).toEqual(["2026-11-04-doing"]);
		// AND the archived list shows only it
		expect(archived.posts.map((p) => p.slug)).toEqual(["2026-11-04-done"]);
	});
});

describe("a post with keys no field takes", () => {
	const SLUG = "2026-11-04-keys";

	it("should be listed with its stage, naming the key under it", async () => {
		// GIVEN two posts, one with a misspelt key added by hand
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a");
		await seedPost(ctx, "2026-11-04-b", { brief: { title: "B" } });
		handEdit(ctx, "2026-11-04-b", (json) => ({ ...json, brief: { title: "B", titles: "C" } }));

		// WHEN posts are listed
		const listed = await run(postList.run({ stage: undefined }, ctx, MODE));

		// THEN both are listed, and only the edited one names its key
		expect(listed.posts).toEqual([
			{
				slug: "2026-11-04-b",
				stage: "idea",
				title: "B",
				unknownKeys: [{ path: "brief.titles", closest: "brief.title" }],
			},
			{ slug: "2026-11-04-a", stage: "idea" },
		]);
		// AND the text names it under its post
		expect(postList.render?.(listed).split("\n")[1]).toBe(
			"  ! brief.titles isn't a field; the closest is brief.title.",
		);
	});

	it("should be shown with the key, a warning, and the user's fix as next", async () => {
		// GIVEN a post with a key that looks like no field
		const ctx = testContext();
		await seedPost(ctx, SLUG, approvedAsIs({ script: { file: "script.md", hash: "s" } }));
		handEdit(ctx, SLUG, (json) => ({ ...json, zzz: 1 }));

		// WHEN it is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN it names the key with the fields the file has
		expect(shown.unknownKeys?.map((key) => key.path)).toEqual(["zzz"]);
		expect(postShow.render?.(shown)).toContain("  warning: zzz isn't a field; the file has ");
		// AND the next step is the user's fix, not a command that would refuse it
		expect(shown.nextSteps).toEqual([
			{
				by: "user",
				note: "the user's: rename or remove zzz in post.json, or, if a newer shorts-studio wrote it, update this one",
			},
		]);
	});

	it("should list an archived post's keys without asking the user to fix them", async () => {
		// GIVEN an archived post with a key added by hand, which no write can drop any more
		const ctx = testContext();
		await seedPost(ctx, SLUG, { archivedAt: "2026-11-05T09:00:00.000Z" });
		handEdit(ctx, SLUG, (json) => ({ ...json, zzz: 1 }));

		// WHEN it is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN the key is listed, but next isn't the fix
		expect(shown.unknownKeys?.map((key) => key.path)).toEqual(["zzz"]);
		expect(shown.next).not.toContain("rename or remove");
	});

	it("should show a post written by commands as before", async () => {
		// GIVEN a post only commands wrote
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN it is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN it names no keys, and next is a command
		expect(shown.unknownKeys).toBeUndefined();
		expect(shown.nextSteps[0]?.by).toBe("agent");
	});
});

describe("next steps", () => {
	const SLUG = "2026-11-04-steps";
	const audio = {
		file: "audio/audio.m4a",
		hash: "a",
		origin: "mine",
		kind: "speech",
		durationSec: 4,
		source: "recording.m4a",
	} as const;
	const transcript = {
		file: "transcript.json",
		hash: "t",
		inputHash: "ti",
		provider: "fake-transcriber",
		model: "fake",
		language: "en",
	};
	const script = { file: "script.md", hash: "s" };
	const beats = {
		inputHash: "b",
		items: [
			{ index: 0, start: 0, end: 2, text: "one", prompt: "a red door" },
			{ index: 1, start: 2, end: 4, text: "two", prompt: "a blue sky" },
		],
	};
	const show = async (fields: PostFields) => {
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, fields);
		return { ctx, shown: await run(postShow.run({ post: SLUG }, ctx, MODE)) };
	};

	it("should name the agent's tool and its arguments next to the command", async () => {
		// GIVEN a post with audio but no transcript
		// WHEN it is shown
		const { shown } = await show({ audio });

		// THEN `next` is the dry run's command, and the first step is the same call as an MCP tool
		expect(shown.next).toBe(`audio transcribe --post ${SLUG} --dry-run`);
		expect(shown.nextSteps[0]).toEqual({
			by: "agent",
			cli: `audio transcribe --post ${SLUG} --dry-run`,
			tool: "audio_transcribe",
			args: { post: SLUG, dryRun: true },
		});
	});

	it("should send a post ready for images to a dry run first", async () => {
		// GIVEN an approved script, transcribed audio and beats with prompts but no images
		// WHEN it is shown
		const { shown } = await show(approvedAsIs({ script, audio, transcript, beats }));

		// THEN the next step is the dry run, as a command and as a tool call
		expect(shown.next).toBe(`image generate --post ${SLUG} --dry-run`);
		expect(shown.nextSteps[0]).toMatchObject({
			by: "agent",
			tool: "image_generate",
			args: { post: SLUG, dryRun: true },
		});
	});

	it("should make the real run the next step after a dry run of images", async () => {
		// GIVEN a post ready for images
		const { ctx } = await show(approvedAsIs({ script, audio, transcript, beats }));

		// WHEN images are planned with a dry run
		const planned = await run(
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
				{
					dryRun: true,
					confirmed: false,
				},
			),
		);

		// THEN the next step is the same call without dryRun, which needs --yes on the CLI
		expect(planned.nextSteps[0]).toMatchObject({
			by: "agent",
			tool: "image_generate",
			args: { post: SLUG },
			cli: `image generate --post ${SLUG} --yes`,
		});
	});

	it("should leave the next step to the user after a dry run that won't fit", async () => {
		// GIVEN a post ready for images, and a daily cap below what they cost
		const ctx = testContext({ config: { caps: { dailyUsd: 0.001 } } });
		await seedUpToDate(ctx, SLUG, approvedAsIs({ script, audio, transcript, beats }));

		// WHEN images are planned with a dry run
		const planned = await run(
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
				{
					dryRun: true,
					confirmed: false,
				},
			),
		);

		// THEN the next step is the user's, naming the cap, not a real run that would be refused
		expect(planned.nextSteps[0]?.by).toBe("user");
		expect(planned.nextSteps[0]?.note).toContain("today's cap");
	});

	it("should quote an argument the shell would split", async () => {
		// GIVEN a post ready for images
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, approvedAsIs({ script, audio, transcript, beats }));

		// WHEN two beats are planned, written with a space after the comma
		const planned = await run(
			imageGenerate.run(
				{
					post: SLUG,
					beat: "0, 1",
					reroll: false,
					model: undefined,
					try: false,
					world: undefined,
					experiment: undefined,
				},
				ctx,
				{
					dryRun: true,
					confirmed: false,
				},
			),
		);

		// THEN the real run's command keeps the list as one word
		expect(planned.nextSteps[0]?.cli).toBe(`image generate --post ${SLUG} --beat '0, 1' --yes`);
	});

	it("should leave the user's approval to the user, with no tool to call", async () => {
		// GIVEN a post whose script waits for approval
		// WHEN it is shown
		const { shown } = await show({ script, audio, transcript, beats });

		// THEN the step is the user's, a command for their terminal and no MCP tool
		const [step] = shown.nextSteps;
		expect(step).toMatchObject({ by: "user", cli: `shorts-studio script approve --post ${SLUG}` });
		expect(step?.tool).toBeUndefined();
	});
});

describe("nextStepsOf", () => {
	const transcript = {
		file: "transcript.json",
		hash: "t",
		inputHash: "ti",
		provider: "fake-transcriber",
		model: "fake",
		language: "en",
	};
	const script = { file: "script.md", hash: "s" };
	const beats = (prompted: boolean) => ({
		inputHash: "b",
		items: [0, 1].map((index) => ({
			index,
			start: index * 2,
			end: index * 2 + 2,
			text: "words",
			...(prompted ? { prompt: "a red door" } : {}),
		})),
	});
	const { draft: _, ...imagesNoDraft } = withDraft();
	const drafted = { ...withDraft(), transcript };
	const reviewed = (decision: "approve" | "fix" | "reject") => ({
		...drafted,
		review: { decision, at: "2026-11-04T20:00:00.000Z", draftHash: "d1" },
	});
	const final = { file: "final.mp4", hash: "f", at: "2026-11-05T09:00:00.000Z" };
	const posted = [
		{ platform: "instagram", url: "https://x", at: "2026-11-05T10:00:00.000Z" },
	] as const;
	const audio = {
		file: "audio/audio.m4a",
		hash: "a",
		origin: "mine",
		kind: "speech",
		durationSec: 4,
		source: "recording.m4a",
	} as const;
	const FIXTURES: ReadonlyArray<PostFields> = [
		{},
		{ audio },
		{ audio, transcript },
		{ audio, transcript, beats: beats(false) },
		{ audio, transcript, beats: beats(true) },
		{ script, audio, transcript, beats: beats(true) },
		approvedAsIs({ script }),
		approvedAsIs({ script, audio, transcript, beats: beats(true) }),
		{ ...imagesNoDraft, transcript },
		drafted,
		reviewed("fix"),
		reviewed("reject"),
		reviewed("approve"),
		{ ...reviewed("approve"), final },
		{ ...reviewed("approve"), final, published: posted },
		{ ...reviewed("approve"), final, published: posted, archivedAt: "2026-11-06T09:00:00.000Z" },
	];
	const postOf = (fields: PostFields): Post => ({
		manifestVersion: 1,
		slug: "2026-11-04-walk",
		createdAt: "2026-11-04T09:00:00.000Z",
		revision: 1,
		...fields,
	});

	it("should cover every stage", () => {
		// GIVEN posts recorded at each point of the loop
		// WHEN their stages are worked out
		const stages = new Set(FIXTURES.map((fields) => stageOf(postOf(fields))));

		// THEN every stage is among them, so the next check walks them all
		expect([...stages].sort()).toEqual([...Stage.literals].sort());
	});

	/** Each kind of out-of-date output, one at a time. */
	const FRESHNESS: ReadonlyArray<readonly [string, Freshness]> = [
		["up to date", UP_TO_DATE],
		["transcript from other audio", { ...UP_TO_DATE, transcript: "other-audio" }],
		["no transcript", { ...UP_TO_DATE, transcript: "none" }],
		["stale beats", { ...UP_TO_DATE, beats: "stale" }],
		["re-cut beats", { ...UP_TO_DATE, recut: true }],
		...(["none", "changed", "pending", "file-gone"] as const).map(
			(why): readonly [string, Freshness] => [
				`an image ${why}`,
				{ ...UP_TO_DATE, images: [{ beat: 1, imported: false, why }] },
			],
		),
		[
			"an imported image gone",
			{ ...UP_TO_DATE, images: [{ beat: 0, imported: true, why: "file-gone" }] },
		],
		["a stale draft", { ...UP_TO_DATE, draft: "stale", exportMatches: false }],
		...(["gone", "broken", "unopenable"] as const).map((why): readonly [string, Freshness] => [
			`a world ${why}`,
			{
				...UP_TO_DATE,
				unreadableWorlds: [
					{ why, name: "dream", file: "dream.json", problem: "a typo", beats: [0] },
				],
			},
		]),
	];

	it("should only name MCP tools the server offers, with their own fields and command", () => {
		for (const fields of FIXTURES) {
			for (const [what, freshness] of FRESHNESS) {
				// GIVEN a post at each stage, with each kind of out-of-date output
				const post = postOf(fields);
				// WHEN its next steps are worked out
				for (const step of stepsOf(post, freshness)) {
					// THEN each is the user's or a note, or names a tool the server offers, with that
					// tool's fields, its command, and a placeholder for each value to fill in
					expectValidStep(step, `${stageOf(post)}, ${what}: ${step.cli ?? step.note}`);
				}
			}
		}
	});

	it("should catch a step that names a tool the server doesn't offer", () => {
		// GIVEN a step naming a tool that doesn't exist
		const step = { by: "agent" as const, tool: "image_paint", cli: "image paint", args: {} };

		// WHEN it is checked
		// THEN the check fails on it
		expect(() => expectValidStep(step, "made up")).toThrow();
	});
});

describe("nextStepsOf, following what's out of date", () => {
	const SLUG = "2026-11-04-fresh";
	const audio = {
		file: "audio/audio.m4a",
		hash: "a",
		origin: "mine",
		kind: "speech",
		durationSec: 4,
		source: "recording.m4a",
	} as const;
	const transcript = {
		file: "transcript.json",
		hash: "t",
		inputHash: "ti",
		provider: "fake-transcriber",
		model: "fake",
		language: "en",
	};
	const script = { file: "script.md", hash: "s" };
	const beatsWith = (fields: { prompt?: boolean; moment?: boolean } = {}) => ({
		inputHash: "b",
		items: [0, 1].map((index) => ({
			index,
			start: index * 2,
			end: index * 2 + 2,
			text: "words",
			...(fields.prompt ? { prompt: `prompt ${index}` } : {}),
			...(fields.moment ? { moment: index === 0 ? ("hook" as const) : ("payoff" as const) } : {}),
		})),
	});
	const postOf = (fields: PostFields): Post => ({
		manifestVersion: 1,
		slug: SLUG,
		createdAt: "2026-11-04T09:00:00.000Z",
		revision: 1,
		...fields,
	});
	const review = (decision: "approve" | "fix" | "reject", extra = {}) => ({
		review: { decision, at: "2026-11-04T20:00:00.000Z", draftHash: "d1", ...extra },
	});
	const withImages = approvedAsIs({
		script,
		audio,
		transcript,
		beats: beatsWith({ prompt: true }),
	});

	it("should send new audio after the beats to a transcription dry run", () => {
		// GIVEN a post whose transcript was made from other audio than the new one
		const post = postOf({ audio, transcript, beats: beatsWith({ prompt: true }) });

		// WHEN its steps are worked out
		const [step] = stepsOf(post, { ...UP_TO_DATE, transcript: "other-audio" });

		// THEN the first is the transcription's dry run
		expect(step).toMatchObject({ tool: "audio_transcribe", args: { post: SLUG, dryRun: true } });
	});

	it("should plan beats cut from an earlier transcript again, saying how many prompts it drops", () => {
		// GIVEN beats with two prompts cut from an earlier transcript
		const post = postOf({ audio, transcript, beats: beatsWith({ prompt: true }) });

		// WHEN its steps are worked out
		const [step] = stepsOf(post, { ...UP_TO_DATE, beats: "stale" });

		// THEN the first plans again with force, and its note counts the prompts it drops
		expect(step).toMatchObject({ tool: "beat_plan", args: { post: SLUG, force: true } });
		expect(step?.note).toContain("drops their 2 prompts");
	});

	it("should send a music post to beat plan, with no step that transcribes it", () => {
		// GIVEN a music post without a transcript or beats
		const post = postOf({ audio: { ...audio, kind: "music" } });

		// WHEN its steps are worked out
		const steps = stepsOf(post, { ...UP_TO_DATE, transcript: "none", beats: "none" });

		// THEN the next step is beat plan, and nothing transcribes
		expect(nextText(steps)).toBe(`beat plan --post ${SLUG}`);
		expect(steps.some((step) => step.tool === "audio_transcribe")).toBe(false);
	});

	it("should offer the re-cut by moment when beats have moments and no prompts", () => {
		// GIVEN beats with story moments and no prompts, not re-cut yet
		const post = postOf({ audio, transcript, beats: beatsWith({ moment: true }) });

		// WHEN its steps are worked out
		const steps = stepsOf(post, UP_TO_DATE);

		// THEN the re-cut comes first, and writing the prompts is the alternative
		expect(steps[0]).toMatchObject({ tool: "beat_plan", args: { post: SLUG, byMoment: true } });
		expect(steps[1]).toMatchObject({ tool: "beat_set", or: true });
		// AND once re-cut, only the prompts are left
		expect(stepsOf(post, { ...UP_TO_DATE, recut: true })[0]?.tool).toBe("beat_set");
	});

	it("should pass the beats inline when they have no moments and no prompts", () => {
		// GIVEN beats with no moments and no prompts
		const post = postOf({ audio, transcript, beats: beatsWith() });

		// WHEN its steps are worked out
		const [step] = stepsOf(post, UP_TO_DATE);

		// THEN the step is beat_set with the beats to fill in, and no file to write first
		expect(step).toMatchObject({ tool: "beat_set", args: { post: SLUG, beats: "<beats>" } });
		expect(step?.fill).toEqual(["beats"]);
		// AND its note names the beats to fill and the shape of each item
		expect(step?.note).toContain("beats 0, 1");
		expect(step?.note).toContain('{"beat": 0, "moment": "hook", "prompt": ');
		expectValidStep(step ?? { by: "agent" }, "beat_set");
	});

	it("should pass the script inline once every beat has a prompt", () => {
		// GIVEN beats that all have prompts, and no script
		const post = postOf({ audio, transcript, beats: beatsWith({ prompt: true }) });

		// WHEN its steps are worked out
		const [step] = stepsOf(post, UP_TO_DATE);

		// THEN the step is script_set with the text to fill in
		expect(step).toMatchObject({ tool: "script_set", args: { post: SLUG, text: "<script>" } });
		expect(step?.fill).toEqual(["text"]);
		expectValidStep(step ?? { by: "agent" }, "script_set");
	});

	it("should name only the beat whose prompt changed after its image", () => {
		// GIVEN an approved post whose beat 1's prompt changed after its image
		const post = postOf(withImages);

		// WHEN its steps are worked out
		const steps = stepsOf(post, {
			...UP_TO_DATE,
			images: [{ beat: 1, imported: false, why: "changed" }],
		});

		// THEN the next step is the images dry run for beat 1
		expect(nextText(steps)).toBe(`image generate --post ${SLUG} --beat 1 --dry-run`);
	});

	it("should name a beat with a request in flight, and one whose file is gone", () => {
		// GIVEN an approved post whose beat 0 has a request in flight, then one whose file is gone
		const post = postOf(withImages);
		const stepFor = (why: "pending" | "file-gone", beat: number) =>
			stepsOf(post, { ...UP_TO_DATE, images: [{ beat, imported: false, why }] })[0];

		// THEN each first step is the images dry run for that beat alone
		expect(stepFor("pending", 0)).toMatchObject({
			tool: "image_generate",
			args: { post: SLUG, beat: "0", dryRun: true },
		});
		expect(stepFor("file-gone", 1)).toMatchObject({
			tool: "image_generate",
			args: { post: SLUG, beat: "1", dryRun: true },
		});
	});

	it("should name image import for an imported image whose file is gone", () => {
		// GIVEN an approved post whose beat 1's imported image file is gone
		const post = postOf(withImages);

		// WHEN its steps are worked out
		const steps = stepsOf(post, {
			...UP_TO_DATE,
			images: [{ beat: 1, imported: true, why: "file-gone" }],
		});

		// THEN the step is a note naming image import for beat 1, and nothing generates
		expect(steps).toHaveLength(1);
		expect(steps[0]?.note).toContain(`image import --post ${SLUG} --beat 1`);
		expect(steps[0]?.tool).toBeUndefined();
	});

	it("should go from the approved script straight to the draft when every beat has a clip", () => {
		// GIVEN an approved post whose beats have clips and no prompts or images
		const beats = beatsWith();
		const post = postOf(
			approvedAsIs({
				script,
				audio,
				transcript,
				beats: { ...beats, items: beats.items.map((b) => ({ ...b, clip: beatClip() })) },
			}),
		);

		// WHEN its steps are worked out
		// THEN no prompt or image is asked for: the next step renders the draft
		expect(stepsOf(post, UP_TO_DATE).map((step) => step.tool)).toEqual(["draft_render"]);
	});

	it("should name clip import for a clip that can't be shown, before anything else", () => {
		// GIVEN an approved post whose beat 1 clip's copy is gone
		const beats = beatsWith({ prompt: true });
		const post = postOf(
			approvedAsIs({
				script,
				audio,
				transcript,
				beats: { ...beats, items: beats.items.map((b) => ({ ...b, clip: beatClip() })) },
			}),
		);

		// WHEN its steps are worked out
		const steps = stepsOf(post, { ...UP_TO_DATE, clips: [{ beat: 1, why: "file-gone" }] });

		// THEN the step is a note naming clip import for beat 1, and the draft waits
		expect(steps).toHaveLength(1);
		expect(steps[0]?.note).toContain(`clip import --post ${SLUG} --beat 1`);
		expect(steps[0]?.tool).toBeUndefined();
	});

	it("should say a re-plan may drop clips, and not offer the re-cut by moment over them", () => {
		// GIVEN beats with moments and clips, cut from an earlier transcript, then the same up to date
		const beats = beatsWith({ moment: true });
		const withClips = { ...beats, items: beats.items.map((b) => ({ ...b, clip: beatClip() })) };
		const post = postOf({ script, audio, transcript, beats: withClips });

		// WHEN their steps are worked out
		const [stale] = stepsOf(post, { ...UP_TO_DATE, beats: "stale" });
		const current = stepsOf(post, UP_TO_DATE);

		// THEN planning again says clips stay only where beats still start, without forcing it
		expect(stale).toMatchObject({ tool: "beat_plan", args: { post: SLUG } });
		expect(stale?.args).not.toHaveProperty("force");
		expect(stale?.note).toContain("beat plan names any it would drop");
		// AND no re-cut by moment is offered over them
		expect(current.some((step) => step.tool === "beat_plan")).toBe(false);
	});

	it("should render a draft out of date before its review, then leave the review to the user", () => {
		// GIVEN a draft whose beats changed before the user reviewed it
		const post = postOf(withDraft());

		// WHEN its steps are worked out
		const steps = stepsOf(post, { ...UP_TO_DATE, draft: "stale", exportMatches: false });

		// THEN the draft is rendered first, and the user's review comes after
		expect(steps[0]?.tool).toBe("draft_render");
		expect(steps.at(-1)).toMatchObject({
			by: "user",
			cli: expect.stringContaining("shorts-studio post review"),
		});
	});

	it("should render an approved draft whose beats changed, not export it", () => {
		// GIVEN an approved draft whose beats changed after the approval
		const post = postOf({ ...withDraft(), ...review("approve") });

		// WHEN its steps are worked out
		const steps = stepsOf(post, { ...UP_TO_DATE, draft: "stale", exportMatches: false });

		// THEN the first step renders it, and nothing exports
		expect(steps[0]?.tool).toBe("draft_render");
		expect(steps.some((step) => step.tool === "capcut_export")).toBe(false);
	});

	it("should put each of the user's notes first when they asked for fixes", () => {
		// GIVEN a review asking for fixes, with notes on beats 1 and 3
		const post = postOf({
			...withDraft(),
			...review("fix", {
				beatNotes: [
					{ beat: 1, note: "too dark" },
					{ beat: 3, note: "wrong face" },
				],
			}),
		});

		// WHEN its steps are worked out
		const steps = stepsOf(post, UP_TO_DATE);

		// THEN the first steps are the agent's, one per note, each naming its beat, note and tools
		expect(steps[0]).toMatchObject({ by: "agent" });
		expect(steps[0]?.note).toContain('beat 1: "too dark"');
		expect(steps[0]?.note).toContain("image generate");
		expect(steps[1]?.note).toContain('beat 3: "wrong face"');
		// AND, while nothing has changed, a note says to render the draft once the fixes are made,
		// since rendering now would do nothing
		expect(steps[2]?.tool).toBeUndefined();
		expect(steps[2]?.note).toContain(`draft render --post ${SLUG}`);
		// AND once a fix changed the draft's inputs, draft render comes after the notes
		const fixed = stepsOf(post, { ...UP_TO_DATE, draft: "stale", exportMatches: false });
		expect(fixed[2]?.tool).toBe("draft_render");
	});

	it("should keep the notes in front of the images dry run after a fix", () => {
		// GIVEN a review asking for fixes, and beat 1's prompt changed and approved since
		const post = postOf({
			...withDraft(),
			...review("fix", { beatNotes: [{ beat: 1, note: "too dark" }] }),
		});

		// WHEN its steps are worked out
		const steps = stepsOf(post, {
			...UP_TO_DATE,
			images: [{ beat: 1, imported: false, why: "changed" }],
		});

		// THEN the note comes first, then the images dry run
		expect(steps[0]?.note).toContain('beat 1: "too dark"');
		expect(steps[1]).toMatchObject({ tool: "image_generate", args: { beat: "1", dryRun: true } });
	});

	it("should render a new caption look only before the user's review", () => {
		// GIVEN drafts whose caption look alone changed: one waiting for review, one approved, one
		// the user asked to fix, and one the user rejected
		const lookOnly = { ...UP_TO_DATE, draft: "look" as const };
		const waiting = stepsOf(postOf(withDraft()), lookOnly);
		const approved = stepsOf(postOf({ ...withDraft(), ...review("approve") }), lookOnly);
		const fix = postOf({
			...withDraft(),
			...review("fix", { beatNotes: [{ beat: 1, note: "too dark" }] }),
		});
		const rejected = stepsOf(postOf({ ...withDraft(), ...review("reject") }), lookOnly);

		// WHEN their steps are worked out
		// THEN only the one waiting for review is rendered again
		expect(waiting[0]?.tool).toBe("draft_render");
		// AND the approved one is exported, as it was approved
		expect(approved[0]?.tool).toBe("capcut_export");
		// AND the rejection, and the notes on a draft from before the look was recorded, stay with
		// no render that would clear them
		expect(stepsOf(fix, lookOnly)).toEqual(stepsOf(fix, UP_TO_DATE));
		// AND a fix whose look changed since the review (the look may be the fix) renders after the notes
		const lookFixed = postOf({
			...withDraft(),
			...review("fix", { beatNotes: [{ beat: 1, note: "bigger captions" }] }),
		});
		const recorded = {
			...lookFixed,
			draft: {
				...(lookFixed.draft as NonNullable<typeof lookFixed.draft>),
				look: { text: "ass" as const, textVersion: "x", hash: "old" },
			},
		};
		expect(stepsOf(recorded, lookOnly).map((step) => step.tool)).toContain("draft_render");
		expect(rejected).toEqual(stepsOf(postOf({ ...withDraft(), ...review("reject") }), UP_TO_DATE));
	});

	it("should leave a rejected draft to the user, to rework or archive", () => {
		// GIVEN a draft the user rejected
		const post = postOf({ ...withDraft(), ...review("reject") });

		// WHEN its steps are worked out
		const steps = stepsOf(post, UP_TO_DATE);

		// THEN the user is asked first whether to rework or archive, with nothing to type
		expect(steps).toHaveLength(2);
		expect(steps[0]).toEqual({ by: "user", note: expect.stringContaining("rework") });
		// AND archiving is the agent's to run, only if they chose it
		expect(steps[1]).toMatchObject({
			by: "agent",
			tool: "post_archive",
			args: { post: SLUG },
			note: expect.stringContaining("only if the user chose"),
		});
	});

	it("should still offer to archive a rejected draft while a carousel is in progress, saying what stops", () => {
		// GIVEN a draft the user rejected, in a post whose carousel is still being made
		const carousel = { platforms: ["tiktok"], slides: [] } as const;
		const post = postOf({ ...withDraft(), ...review("reject"), carousel });

		// WHEN its steps are worked out
		const steps = stepsOf(post);

		// THEN the question names the carousel, and archiving is there to run if they choose it
		expect(steps[0]?.note).toContain("carousel");
		expect(steps.slice(0, 2).map((step) => [step.by, step.tool])).toEqual([
			["user", undefined],
			["agent", "post_archive"],
		]);
	});

	it("should not offer to archive a finished post while a carousel is in progress", () => {
		// GIVEN a published post whose carousel is still being made
		const post = postOf({
			...withDraft(),
			...review("approve"),
			final: { file: "final.mp4", hash: "f", at: "2026-11-05T09:00:00.000Z" },
			published: [{ platform: "instagram", url: "https://x", at: "2026-11-05T10:00:00.000Z" }],
			carousel: { platforms: ["tiktok"], slides: [] },
		});

		// WHEN its steps are worked out
		const tools = stepsOf(post).map((step) => step.tool);

		// THEN the video's and the carousel's steps are there, and archiving isn't
		expect(tools).toEqual(
			expect.arrayContaining(["post_publish", "post_stats", "carousel_render"]),
		);
		expect(tools).not.toContain("post_archive");
	});

	it("should offer publishing elsewhere, recording its numbers or archiving a published post, whatever is out of date before", () => {
		// GIVEN a published post whose beat 1's image no longer matches its prompt
		const post = postOf({
			...withDraft(),
			...review("approve"),
			final: { file: "final.mp4", hash: "f", at: "2026-11-05T09:00:00.000Z" },
			published: [{ platform: "instagram", url: "https://x", at: "2026-11-05T10:00:00.000Z" }],
		});

		// WHEN its steps are worked out
		const steps = stepsOf(post, {
			...UP_TO_DATE,
			images: [{ beat: 1, imported: false, why: "changed" }],
		});

		// THEN they're publishing on another platform, recording its numbers, or archiving
		expect(steps.map((step) => step.tool)).toEqual(["post_publish", "post_stats", "post_archive"]);
	});

	it("should have no steps for an archived post, and say it's archived", () => {
		// GIVEN an archived post
		const post = postOf({ ...withDraft(), archivedAt: "2026-11-06T09:00:00.000Z" });

		// WHEN its steps are worked out
		const steps = stepsOf(post, { ...UP_TO_DATE, draft: "stale" });

		// THEN there are none, and the text says the post is archived
		expect(steps).toEqual([]);
		expect(nextText(steps)).toContain("archived");
	});

	it("should print the user's review in post show's text", async () => {
		// GIVEN a review asking for fixes, with "too dark" on beat 1
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, {
			...withDraft(),
			...review("fix", { beatNotes: [{ beat: 1, note: "too dark" }] }),
		});

		// WHEN it is shown as text
		const text = postShow.render?.(await run(postShow.run({ post: SLUG }, ctx, MODE))) ?? "";

		// THEN the text shows the decision, and beat 1's note
		expect(text).toContain("review: fix");
		expect(text).toContain("beat 1: too dark");
	});

	it("should name beats whose clip is someone else's video in post show", async () => {
		// GIVEN beat 1's clip came from someone else's reel
		const ctx = testContext();
		const fields = withDraft();
		const items = (fields.beats?.items ?? []).map((b) =>
			b.index === 1 ? { ...b, clip: beatClip({ origin: "others" }) } : b,
		);
		await seedUpToDate(ctx, SLUG, { ...fields, beats: { inputHash: "b", items } });

		// WHEN it is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN the result and the text name beat 1 as someone else's video
		expect(shown.clipsFromOthers).toEqual([1]);
		expect(postShow.render?.(shown)).toContain("someone else's video on beat 1");
	});

	it("should keep images up to date after config.json names another image model", async () => {
		// GIVEN a post whose images were made with fake-fast, and config.json naming fake-fine
		const ctx = testContext({ config: { image: { model: "fake-fine" } } });
		const { draft: _, ...noDraft } = withDraft();
		await seedUpToDate(ctx, SLUG, noDraft);

		// WHEN it is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN the next step renders the draft, not images
		expect(shown.next).toBe(`draft render --post ${SLUG}`);
	});
});

describe("next steps around an imported image", () => {
	it("should ask no prompt for a beat whose image was imported", () => {
		// GIVEN beats with prompts, but beat 1 has an imported image and no prompt
		const post: Post = {
			manifestVersion: 1,
			slug: "2026-11-04-imported",
			createdAt: "2026-11-04T09:00:00.000Z",
			revision: 1,
			audio: {
				file: "audio/audio.m4a",
				hash: "a",
				origin: "mine",
				kind: "music",
				durationSec: 4,
				source: "x.m4a",
			},
			beats: {
				inputHash: "b",
				items: [
					{ index: 0, start: 0, end: 2, text: "", prompt: "a red door" },
					{
						index: 1,
						start: 2,
						end: 4,
						text: "",
						image: {
							file: "images/beat-01-imported.png",
							hash: "i",
							inputHash: "i",
							provider: "import",
							model: "none",
							seed: 0,
							source: "imported",
						},
					},
				],
			},
		};

		// WHEN its steps are worked out
		const [step] = stepsOf(post, UP_TO_DATE);

		// THEN the next step is the script, not another prompt
		expect(step?.tool).toBe("script_set");
	});
});

describe("post show, against the platforms' limits", () => {
	const SLUG = "2026-12-06-long";
	const audio = (durationSec: number) => ({
		file: "audio/audio.m4a",
		hash: "a",
		origin: "mine" as const,
		kind: "speech" as const,
		durationSec,
		source: "talk.m4a",
	});
	const show = (ctx: ReturnType<typeof testContext>) =>
		run(postShow.run({ post: SLUG }, ctx, MODE));

	it("should warn about 200 s of audio, keeping the same next step", async () => {
		// GIVEN the same post twice: with 60 s of audio, and with 200 s
		const short = testContext();
		await seedPost(short, SLUG, { audio: audio(60) });
		const ctx = testContext();
		await seedPost(ctx, SLUG, { audio: audio(200) });

		// WHEN each is shown
		const within = await show(short);
		const shown = await show(ctx);

		// THEN it warns for YouTube and Instagram, in its data and its text
		expect(shown.lengthWarnings?.map((warning) => warning.platform)).toEqual([
			"instagram",
			"youtube",
		]);
		expect(postShow.render?.(shown)).toContain(
			"  warning: Instagram doesn't recommend Reels over 180 s to new audiences: 20 s over.",
		);
		// AND the warning doesn't change what comes next
		expect(within.lengthWarnings).toBeUndefined();
		expect(shown.next).toBe(within.next);
	});

	it("should give no length warning once the post is published, since it can't change", async () => {
		// GIVEN a 200 s final video, published on YouTube
		const ctx = testContext();
		await seedPost(ctx, SLUG, {
			audio: audio(200),
			final: { file: "final.mp4", hash: "f", at: "2026-12-06T00:00:00.000Z", durationSec: 200 },
			published: [
				{
					platform: "youtube",
					url: "https://youtube.com/shorts/x",
					at: "2026-12-06T00:00:00.000Z",
				},
			],
		});

		// WHEN it is shown
		// THEN nothing warns
		expect((await show(ctx)).lengthWarnings).toBeUndefined();
	});

	it("should make shorter AI music only once the user wants it, since it costs again", async () => {
		// GIVEN a post whose whole audio is 200 s of AI music
		const ctx = testContext();
		await seedPost(ctx, SLUG, {
			audio: { ...audio(200), origin: "ai", kind: "music", source: "audio music" },
		});

		// WHEN it is shown
		const [warning] = (await show(ctx)).lengthWarnings ?? [];

		// THEN the fix is a dry run of shorter music, after asking the user
		expect(warning?.fix).toMatchObject({
			by: "agent",
			tool: "audio_music",
			args: { post: SLUG, seconds: 180, dryRun: true },
			note: expect.stringContaining("ask them first"),
		});
	});

	it("should go by the final video once there is one, trimmed or not", async () => {
		// GIVEN 200 s of audio, finalized as a 175 s cut
		const ctx = testContext();
		await seedPost(ctx, SLUG, {
			audio: audio(200),
			final: { file: "final.mp4", hash: "f", at: "2026-12-06T00:00:00.000Z", durationSec: 175 },
		});

		// WHEN it is shown
		const shown = await show(ctx);

		// THEN the cut is within every limit, so nothing warns
		expect(shown.lengthWarnings).toBeUndefined();
	});

	it("should record a too-long final video again once the user trimmed it in CapCut", async () => {
		// GIVEN a 190 s final video
		const ctx = testContext();
		await seedPost(ctx, SLUG, {
			audio: audio(190),
			final: { file: "final.mp4", hash: "f", at: "2026-12-06T00:00:00.000Z", durationSec: 190 },
		});

		// WHEN it is shown
		const [warning] = (await show(ctx)).lengthWarnings ?? [];

		// THEN the agent records the trimmed file, which the user makes first
		expect(warning?.fix).toMatchObject({
			by: "agent",
			tool: "post_finalize",
			args: { post: SLUG, file: "<final.mp4>" },
			fill: ["file"],
			note: expect.stringMatching(/once the user has trimmed .* CapCut/iu),
		});
	});

	it("should give no length warning to a post with no audio", async () => {
		// GIVEN a new post
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN it is shown
		// THEN nothing warns
		expect((await show(ctx)).lengthWarnings).toBeUndefined();
	});
});

describe("the AI label", () => {
	const SLUG = "2026-12-06-label";
	const postOf = (fields: PostFields): Post => ({
		manifestVersion: 1,
		slug: SLUG,
		createdAt: "2026-12-06T09:00:00.000Z",
		revision: 1,
		...fields,
	});
	const approved = { review: { decision: "approve" as const, at: "x", draftHash: "d1" } };
	const final = { file: "final.mp4", hash: "f", at: "2026-12-06T10:00:00.000Z" };
	/** `withDraft()` with imported images: nothing in it is made by AI. */
	const ownImages = (): PostFields => {
		const fields = withDraft();
		const items = (fields.beats?.items ?? []).map((beat) =>
			beat.image === undefined
				? beat
				: { ...beat, image: { ...beat.image, source: "imported" as const } },
		);
		return { ...fields, beats: { inputHash: "b", items } };
	};

	it("should remind the user about the label while polishing an approved post of generated images", () => {
		// GIVEN an approved draft of generated images
		const post = postOf({ ...withDraft(), ...approved });

		// WHEN its steps are worked out
		const steps = stepsOf(post, UP_TO_DATE);

		// THEN the user's polish step, before any upload, names the platform's AI label
		expect(steps.find((step) => step.by === "user")?.note).toContain("AI label");
	});

	it.each([
		["final", { final }],
		[
			"posted",
			{ final, published: [{ platform: "instagram" as const, url: "https://x", at: "y" }] },
		],
	])("should ask for the label decision in the publish step of a %s post", (_, extra) => {
		// GIVEN a post of generated images at that stage
		const post = postOf({ ...withDraft(), ...approved, ...extra });

		// WHEN its steps are worked out
		const steps = stepsOf(post, UP_TO_DATE);

		// THEN its publish step names the AI label and takes --ai-label as a value to fill
		const publish = steps.find((step) => step.tool === "post_publish");
		expect(publish?.note).toContain("AI label");
		expect(publish?.cli).toContain("--ai-label <on|off>");
		expect(publish?.fill).toContain("aiLabel");
	});

	it("should leave the label out of the steps of a post nothing AI made", () => {
		// GIVEN an approved post, and a finished one, of imported images and the user's own audio
		// WHEN their steps are worked out
		const polishing = stepsOf(postOf({ ...ownImages(), ...approved }), UP_TO_DATE);
		const finished = stepsOf(postOf({ ...ownImages(), ...approved, final }), UP_TO_DATE);

		// THEN no step mentions the label
		expect(JSON.stringify([...polishing, ...finished])).not.toContain("AI label");
	});

	it("should list what AI made and each platform's label in post show", async () => {
		// GIVEN a post of generated images published on instagram with the label on, and on tiktok
		// before the label was recorded
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, {
			...withDraft(),
			...approved,
			final,
			published: [
				{ platform: "instagram", url: "https://x.com/1", at: "y", aiLabel: "on" },
				{ platform: "tiktok", url: "https://x.com/2", at: "y" },
			],
		});

		// WHEN it is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));
		const text = postShow.render?.(shown) ?? "";

		// THEN the result lists beats 0–1 as made by AI, and the text each platform's label
		expect(shown.aiParts?.images).toEqual([0, 1]);
		expect(text).toContain("made by AI: generated images on beats 0–1");
		expect(text).toContain("instagram: https://x.com/1, AI label on");
		expect(text).toContain("tiktok: https://x.com/2, AI label not recorded");
	});

	it("should list no AI parts in post show for a post nothing AI made", async () => {
		// GIVEN imported images and the user's own audio
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, ownImages());

		// WHEN it is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN there are none
		expect(shown.aiParts).toBeUndefined();
		expect(postShow.render?.(shown)).not.toContain("made by AI");
	});
});
