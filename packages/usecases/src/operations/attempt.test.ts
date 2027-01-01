import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fail } from "@shorts-studio/kernel";
import { noOwnerPrompt } from "@shorts-studio/kernel/test";
import type { AttemptLine, Context, Post } from "@shorts-studio/manifest";
import { mapBeats, postDir, readPost, updatePost } from "@shorts-studio/manifest";
import { historyOf, sharedHistory, testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { type FakeImageMaker, fakeImageMaker, fakePorts, run, runFailure } from "../test/fakes.ts";
import { generateImages, type ImageFlags, leaveRequestSaved } from "../test/images.ts";
import { approveAsIs, readyForImages, seedPost, whileAsked } from "../test/posts.ts";
import { attemptPick, attemptReject, attemptReport } from "./attempt.ts";
import { postArchive } from "./lifecycle.ts";
import { postHistory } from "./post-history.ts";
import { postShow } from "./post-show.ts";

const SLUG = "2026-12-03-pick";
const MODE = { dryRun: false, confirmed: true } as const;

/** Beat 0's image made, then fake-fine tried beside it: two attempts, the first current. */
const triedOnce = async (
	ctx: Context = testContext(),
	maker: FakeImageMaker = fakeImageMaker(),
) => {
	await seedPost(ctx, SLUG, readyForImages());
	const ports = fakePorts({ imageMaker: maker });
	const generate = (flags: ImageFlags) => run(generateImages(ctx, SLUG, flags), ports);
	await generate({ beat: "0" });
	await generate({ beat: "0", model: "fake-fine", try: true });
	const [made, tried] = attempts(ctx);
	return { ctx, maker, ports, made: made as AttemptLine, tried: tried as AttemptLine };
};

const attempts = (ctx: Context): ReadonlyArray<AttemptLine> =>
	historyOf(postDir(ctx, SLUG)).filter((line): line is AttemptLine => line.type === "attempt");

const beat0 = async (ctx: Context) =>
	(await Effect.runPromise(readPost(ctx, SLUG))).beats?.items[0];

const pick = (ctx: Context, attempt: string) => attemptPick.run({ post: SLUG, attempt }, ctx, MODE);

describe("post history's way to pick", () => {
	/** A Mac that can ask its owner, and never does here. */
	const CAN_ASK = { ...noOwnerPrompt, available: Effect.succeed({ available: true as const }) };
	const pickStepsOf = async (ctx: Context) =>
		(await run(postHistory.run({ post: SLUG, beat: undefined }, ctx, MODE))).pickSteps;

	it("should be the page first while an image waits for a verdict, then the terminal alone", async () => {
		// GIVEN an image tried beside beat 0's own
		const { ctx, tried } = await triedOnce();
		const onMac = { ...ctx, ownerPrompt: CAN_ASK };

		// WHEN its history is asked for before and after the user rejects it
		const before = await pickStepsOf(onMac);
		await run(attemptReject.run({ post: SLUG, attempt: tried.id, reason: undefined }, ctx, MODE));
		const after = await pickStepsOf(onMac);

		// THEN the page takes it while nobody judged it, and the terminal any time
		const typedPick = { by: "user", decision: "attempt pick" };
		expect(before).toEqual([
			expect.objectContaining({
				tool: "review_serve",
				args: { post: SLUG },
				decision: "attempt pick",
			}),
			expect.objectContaining({ ...typedPick, or: true }),
		]);
		expect(after).toEqual([expect.objectContaining(typedPick)]);
		expect(after[0]?.or).toBeUndefined();
	});
});

describe("attempt pick", () => {
	it("should make the attempt the beat's image again and record that the user kept it", async () => {
		// GIVEN beat 0's image and a try beside it
		const { ctx, tried } = await triedOnce();

		// WHEN the user picks the try
		const result = await run(pick(ctx, tried.id));

		// THEN it's beat 0's image, marked as the user's choice, with its seed
		const beat = await beat0(ctx);
		expect(beat?.image).toMatchObject({
			attempt: tried.id,
			file: tried.file,
			model: "fake-fine",
			picked: true,
		});
		expect(beat?.seed).toBe(tried.seed);
		expect(result.file).toBe(join(postDir(ctx, SLUG), tried.file));
		// AND the history records the user kept it
		expect(historyOf(postDir(ctx, SLUG)).at(-1)).toMatchObject({
			type: "verdict",
			attempt: tried.id,
			verdict: "kept",
		});
	});

	it("should refuse in an agent's shell, recording nothing", async () => {
		// GIVEN a try beside beat 0's image
		const { ctx, tried } = await triedOnce();
		const lines = historyOf(postDir(ctx, SLUG)).length;

		// WHEN an agent runs attempt pick
		const error = await runFailure(pick({ ...ctx, agentShell: "CLAUDECODE" }, tried.id));

		// THEN it's the user's to run
		expect(error.code).toBe("needs-approval");
		expect(error.fix).toContain(`shorts-studio attempt pick --post ${SLUG} --attempt ${tried.id}`);
		expect(historyOf(postDir(ctx, SLUG))).toHaveLength(lines);
	});

	it("should name the post's history when the attempt isn't there, without asking the user", async () => {
		// GIVEN a post with attempts, and a person who'd be asked to confirm
		let asked = 0;
		const { ctx } = await triedOnce(
			testContext({
				confirmDecision: () =>
					Effect.promise(async () => {
						asked++;
						return "yes" as const;
					}),
			}),
		);

		// WHEN an id it doesn't have is picked, and then rejected
		const error = await runFailure(pick(ctx, "ffffffffffff"));
		const rejected = await runFailure(
			attemptReject.run({ post: SLUG, attempt: "ffffffffffff", reason: undefined }, ctx, MODE),
		);

		// THEN it's not found, and the next step shows the post's attempts
		expect(error.code).toBe("not-found");
		expect(error.nextSteps).toEqual([expect.objectContaining({ tool: "post_history" })]);
		expect(rejected.code).toBe("not-found");
		// AND the user wasn't asked to confirm either one
		expect(asked).toBe(0);
	});

	it("should refuse an attempt made from a prompt the beat no longer has", async () => {
		// GIVEN a try beside beat 0's image, then beat 0 given a new prompt the user approved
		const { ctx, tried } = await triedOnce();
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					...(post.beats && {
						beats: {
							...post.beats,
							items: post.beats.items.map((b) =>
								b.index === 0 ? { ...b, prompt: "a green door" } : b,
							),
						},
					}),
				}),
			),
		);
		await approveAsIs(ctx, SLUG);

		// WHEN the try is picked
		const error = await runFailure(pick(ctx, tried.id));

		// THEN it's refused, naming both prompts, and the beat keeps its image
		expect(error.code).toBe("conflict");
		expect(error.message).toContain('"a red door"');
		expect(error.message).toContain('"a green door"');
		expect((await beat0(ctx))?.image?.attempt).not.toBe(tried.id);
	});

	it("should refuse while the beat has a request paid for and not fetched", async () => {
		// GIVEN a try beside beat 0's image, then a reroll of beat 0 cut short
		const { ctx, maker, ports, tried } = await triedOnce();
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "0", reroll: true });

		// WHEN the try is picked
		const error = await runFailure(pick(ctx, tried.id), ports);

		// THEN it's refused, naming the free fetch
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain(`image generate --post ${SLUG} --beat 0`);
	});

	it("should refuse an attempt whose file is gone", async () => {
		// GIVEN a try beside beat 0's image, whose file was then removed
		const { ctx, tried } = await triedOnce();
		rmSync(join(postDir(ctx, SLUG), tried.file));

		// WHEN it's picked
		const error = await runFailure(pick(ctx, tried.id));

		// THEN it's not found, and the fix makes it again
		expect(error.code).toBe("not-found");
		expect(error.fix).toContain("--model fake-fine --try");
	});
});

describe("attempt pick, when the post changes while the terminal asks", () => {
	it("should refuse a picture of the user's own whose beat was cut again", async () => {
		// GIVEN an imported picture of beat 0 with no prompt, and beat 0 cut again while they're asked
		const { ctx, made, tried } = await triedOnce();
		const { prompt: _, ...unprompted } = tried;
		const own: AttemptLine = { ...unprompted, id: "aaaaaaaaaaaa", source: "imported" };
		sharedHistory.lines.get(postDir(ctx, SLUG))?.push(own);
		const asking = whileAsked(ctx, () =>
			Effect.runPromise(
				updatePost(ctx, SLUG, "test", (post) =>
					Effect.succeed(mapBeats(post, (b) => (b.index === 0 ? { ...b, end: 1 } : b))),
				),
			),
		);

		// WHEN they pick it and say yes
		const error = await runFailure(pick(asking, own.id));

		// THEN nothing is picked, and it says why
		expect(error.code).toBe("stale");
		expect(error.message).toContain("cut again while you were asked");
		expect((await beat0(ctx))?.image?.attempt).toBe(made.id);
		expect(historyOf(postDir(ctx, SLUG)).at(-1)?.type).toBe("attempt");
	});

	it.each([
		[
			"is gone",
			(post: Post): Post => {
				const beats = post.beats as NonNullable<Post["beats"]>;
				return { ...post, beats: { ...beats, items: beats.items.filter((b) => b.index !== 0) } };
			},
			"no longer has",
		],
		[
			"was cut again with a new prompt",
			(post: Post) =>
				mapBeats(post, (b) => (b.index === 0 ? { ...b, end: 1, prompt: "a green door" } : b)),
			"was made from the prompt",
		],
	])("should say why the attempt can't be picked any more when its beat %s", async (_, to, why) => {
		// GIVEN a try for beat 0, whose beat changes while the user is asked
		const { ctx, tried } = await triedOnce();
		const asking = whileAsked(ctx, () =>
			Effect.runPromise(updatePost(ctx, SLUG, "test", (post) => Effect.succeed(to(post)))),
		);

		// WHEN they pick it and say yes
		const error = await runFailure(pick(asking, tried.id));

		// THEN it says why, instead of asking for the same pick again, which would be refused too
		expect(error.code).toBe("conflict");
		expect(error.message).toContain(why);
		expect(error.fix).not.toContain("attempt pick");
		expect(historyOf(postDir(ctx, SLUG)).at(-1)?.type).toBe("attempt");
	});

	it("should pick the attempt when the beat got another image, keeping that one in the history", async () => {
		// GIVEN a try, and another image made for the beat while the user is asked
		const { ctx, tried, ports } = await triedOnce();
		const asking = whileAsked(ctx, () =>
			run(generateImages(ctx, SLUG, { beat: "0", reroll: true }), ports),
		);

		// WHEN they pick the try and say yes
		await run(pick(asking, tried.id), ports);

		// THEN the beat shows the try, and the new image is still there to pick
		expect((await beat0(ctx))?.image?.attempt).toBe(tried.id);
		expect(attempts(ctx)).toHaveLength(3);
		expect(existsSync(join(postDir(ctx, SLUG), attempts(ctx)[2]?.file ?? ""))).toBe(true);
	});
});

describe("attempt reject", () => {
	it("should say whether the beat shows the attempt as it is after the question", async () => {
		// GIVEN a try that becomes beat 0's image while the user is asked
		const { ctx, tried } = await triedOnce();
		const asking = whileAsked(ctx, () => run(pick(ctx, tried.id)));

		// WHEN they reject it and say yes
		const result = await run(
			attemptReject.run({ post: SLUG, attempt: tried.id, reason: undefined }, asking, MODE),
		);

		// THEN the answer says it's the beat's image now
		expect(result.current).toBe(true);
	});

	it("should record nothing on a post archived while the user is asked", async () => {
		// GIVEN a try, and the post archived meanwhile
		const { ctx, tried } = await triedOnce();
		const asking = whileAsked(ctx, () => run(postArchive.run({ post: SLUG }, ctx, MODE)));

		// WHEN they reject the try and say yes
		const error = await runFailure(
			attemptReject.run({ post: SLUG, attempt: tried.id, reason: undefined }, asking, MODE),
		);

		// THEN it's refused, and the history holds no verdict
		expect(error.code).toBe("conflict");
		expect(historyOf(postDir(ctx, SLUG)).some((line) => line.type === "verdict")).toBe(false);
	});

	it("should record the user's reason and leave the image as it is", async () => {
		// GIVEN beat 0's image and a try beside it
		const { ctx, made } = await triedOnce();
		const image = (await beat0(ctx))?.image;

		// WHEN the user rejects the current image, saying why
		const result = await run(
			attemptReject.run({ post: SLUG, attempt: made.id, reason: "too dark" }, ctx, MODE),
		);

		// THEN the history records it, and the beat still shows it
		expect(historyOf(postDir(ctx, SLUG)).at(-1)).toMatchObject({
			type: "verdict",
			attempt: made.id,
			verdict: "rejected",
			reason: "too dark",
		});
		expect(result.current).toBe(true);
		expect((await beat0(ctx))?.image).toEqual(image);
	});

	it("should refuse when no one is at a terminal", async () => {
		// GIVEN a try beside beat 0's image
		const { ctx, tried } = await triedOnce();

		// WHEN attempt reject runs with no terminal
		const error = await runFailure(
			attemptReject.run(
				{ post: SLUG, attempt: tried.id, reason: undefined },
				{ ...ctx, interactive: false },
				MODE,
			),
		);

		// THEN it's the user's to run
		expect(error.code).toBe("needs-approval");
	});
});

describe("attempt report", () => {
	it("should count attempts, kept ones and cost per kept by model", async () => {
		// GIVEN beat 0's image made with fake-fast, then a fake-fine try the user picked
		const { ctx, tried } = await triedOnce();
		await run(pick(ctx, tried.id));

		// WHEN the report runs
		const report = await run(
			attemptReport.run({ by: "model", post: undefined, experiment: undefined }, ctx, MODE),
		);

		// THEN each model has its counts, and the picked one its cost per kept
		expect(report.rows).toEqual([
			{
				job: "image",
				model: "fake-fast",
				attempts: 1,
				kept: 0,
				spentUsd: 0.01,
				unknownCost: 0,
			},
			{
				job: "image",
				model: "fake-fine",
				attempts: 1,
				kept: 1,
				spentUsd: 0.05,
				usdPerKept: 0.05,
				unknownCost: 0,
			},
		]);
		expect(report.unreadable).toEqual([]);
	});

	it("should list apart a post whose history can't be read, and count the rest", async () => {
		// GIVEN two posts with attempts, the second's history damaged by a hand edit
		const { ctx } = await triedOnce();
		const other = "2026-12-03-other";
		await seedPost(ctx, other, readyForImages());
		const damaged = postDir(ctx, other);
		const ports = fakePorts({
			history: {
				...sharedHistory,
				read: (dir, options) =>
					dir === damaged
						? Effect.fail(fail("failed", "history.jsonl line 2 is corrupt", "The user's decision."))
						: sharedHistory.read(dir, options),
			},
		});

		// WHEN the report runs
		const report = await run(
			attemptReport.run({ by: "model", post: undefined, experiment: undefined }, ctx, MODE),
			ports,
		);

		// THEN the first post is counted, and the second listed apart with its fix
		expect(report.rows.map((row) => row.attempts)).toEqual([1, 1]);
		expect(report.unreadable).toEqual([
			{ slug: other, message: "history.jsonl line 2 is corrupt", fix: "The user's decision." },
		]);
	});

	it("should fail as other commands do on a post that isn't there", async () => {
		// GIVEN no posts
		const ctx = testContext();

		// WHEN the report is asked for a post by name
		const error = await runFailure(
			attemptReport.run({ by: undefined, post: "nope", experiment: undefined }, ctx, MODE),
		);

		// THEN the post isn't found
		expect(error.code).toBe("not-found");
	});
});

describe("post history", () => {
	it("should list each beat's attempts, with which one is current", async () => {
		// GIVEN beat 0's image and a try beside it
		const { ctx, made, tried } = await triedOnce();

		// WHEN the post's history is shown for beat 0
		const result = await run(postHistory.run({ post: SLUG, beat: "0" }, ctx, MODE));

		// THEN beat 0 lists both, the first current and the try beside it, each with its cost
		expect(result.beats).toHaveLength(1);
		expect(result.beats[0]?.attempts).toEqual([
			expect.objectContaining({ id: made.id, current: true, tried: false, usd: 0.01 }),
			expect.objectContaining({ id: tried.id, current: false, tried: true, usd: 0.05 }),
		]);
		expect(result.beats[0]?.attempts.every((a) => a.fileThere)).toBe(true);
		// AND it says how the user picks one
		expect(result.pick).toBe(`shorts-studio attempt pick --post ${SLUG} --attempt <id>`);
	});

	it("should be counted by post show", async () => {
		// GIVEN beat 0's image and a try beside it
		const { ctx } = await triedOnce();

		// WHEN the post is shown
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));

		// THEN it counts both attempts, and its text names post history
		expect(shown.attempts).toBe(2);
		expect(postShow.render?.(shown) ?? "").toContain(`attempts: 2 (post history --post ${SLUG})`);
	});
});

describe("post archive, with attempts", () => {
	const archive = (ctx: Context, ports = fakePorts()) =>
		run(postArchive.run({ post: SLUG }, ctx, MODE), ports);

	it("should keep only the image the beat shows, and every line of the history", async () => {
		// GIVEN beat 0's image made, then rerolled twice: three attempts
		const ctx = testContext();
		await seedPost(ctx, SLUG, readyForImages());
		await run(generateImages(ctx, SLUG, { beat: "0" }));
		await run(generateImages(ctx, SLUG, { beat: "0", reroll: true }));
		await run(generateImages(ctx, SLUG, { beat: "0", reroll: true }));
		const [first, second, third] = attempts(ctx);

		// WHEN the post is archived
		const result = await archive(ctx);

		// THEN only the current image's file remains
		const there = (a: AttemptLine | undefined) =>
			existsSync(join(postDir(ctx, SLUG), a?.file ?? ""));
		expect([there(first), there(second), there(third)]).toEqual([false, false, true]);
		expect(result.removed).toEqual([first?.file, second?.file]);
		// AND the history still lists all three
		expect(attempts(ctx)).toHaveLength(3);
	});

	it("should keep an attempt the user picked, even after it was replaced", async () => {
		// GIVEN a try the user picked, then beat 0 rerolled
		const { ctx, made, tried } = await triedOnce();
		await run(pick(ctx, tried.id));
		await run(generateImages(ctx, SLUG, { beat: "0", reroll: true }));

		// WHEN the post is archived
		await archive(ctx);

		// THEN the picked try's file stays, and the first image's goes
		expect(existsSync(join(postDir(ctx, SLUG), tried.file))).toBe(true);
		expect(existsSync(join(postDir(ctx, SLUG), made.file))).toBe(false);
	});

	it("should refuse while an image is paid for and not fetched, archiving nothing", async () => {
		// GIVEN beat 0's reroll cut short after its request was sent
		const { ctx, maker, ports, made } = await triedOnce();
		await leaveRequestSaved(ctx, SLUG, maker, ports, { beat: "0", reroll: true });

		// WHEN the post is archived
		const error = await runFailure(postArchive.run({ post: SLUG }, ctx, MODE), ports);

		// THEN it's refused, naming the free fetch, and nothing was removed
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain(`image generate --post ${SLUG} --beat 0`);
		expect((await Effect.runPromise(readPost(ctx, SLUG))).archivedAt).toBeUndefined();
		expect(existsSync(join(postDir(ctx, SLUG), made.file))).toBe(true);
	});
});
