import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { failurePastLockWait } from "@shorts-studio/kernel/test";
import type { Context, HistoryLine, Post } from "@shorts-studio/manifest";
import {
	AttemptHistory,
	draftBeatsOf,
	mapBeats,
	postDir,
	readPost,
	stageOf,
	updatePost,
} from "@shorts-studio/manifest";
import { NOW, testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { addDraftNote } from "../review-page/notes.ts";
import { fakeMediaTools, fakePorts, run, runFailure } from "../test/fakes.ts";
import {
	blockManifest,
	placeDraft,
	seedPost,
	seedUpToDate,
	whileAsked,
	withDraft,
} from "../test/posts.ts";
import { postArchive } from "./lifecycle.ts";
import { postFinalize, postPublish } from "./post-publish.ts";
import { postReview } from "./post-review.ts";
import { postShow } from "./post-show.ts";

const SLUG = "2026-11-05-life";
const MODE = { dryRun: false, confirmed: true } as const;

const review = (
	ctx: Context,
	decision: "approve" | "fix" | "reject",
	extra: {
		readonly beatNotes?: string;
		readonly animate?: string;
		readonly noteAt?: string;
	} = {},
) =>
	postReview.run(
		{
			post: SLUG,
			decision,
			note: undefined,
			beatNotes: extra.beatNotes,
			animate: extra.animate,
			noteAt: extra.noteAt,
		},
		ctx,
		MODE,
	);

const postOf = (ctx: Context) => Effect.runPromise(readPost(ctx, SLUG));

/** The finished video, exported from CapCut outside the posts folder. */
const finishedVideo = (ctx: Context): string => {
	mkdirSync(ctx.paths.data, { recursive: true });
	const file = join(ctx.paths.data, "export.mp4");
	writeFileSync(file, "final cut");
	return file;
};

describe("post review", () => {
	it("should record nothing when no one is at a terminal, since the decision is the user's", async () => {
		// GIVEN a post with a draft, and a command run from an agent's shell, which has no terminal
		const ctx = testContext({ interactive: false });
		await seedPost(ctx, SLUG, withDraft());

		// WHEN the draft is approved
		const error = await runFailure(review(ctx, "approve"));

		// THEN no review is recorded, and the user is asked to run it themselves
		expect(error.code).toBe("needs-approval");
		expect(error.fix).toContain("terminal");
		expect((await postOf(ctx)).review).toBeUndefined();
	});

	it("should move an approved draft to approved, keeping notes and beats to animate", async () => {
		// GIVEN a post with a draft
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());

		// WHEN the user approves it, with a note on beat 0 and beat 1 marked for animation
		const result = await run(review(ctx, "approve", { beatNotes: "0:warmer light", animate: "1" }));

		// THEN the post is approved
		expect(result.stage).toBe("approved");
		// AND the review keeps the notes for the draft it was made on
		const saved = (await postOf(ctx)).review;
		expect(saved?.draftHash).toBe("d1");
		expect(saved?.beatNotes).toEqual([{ beat: 0, note: "warmer light" }]);
		// AND beat 1 is marked by its first and last frame, apart from the review
		expect((await postOf(ctx)).marks).toEqual([
			{ beat: 1, firstFrame: 60, lastFrame: 119, at: NOW.toISOString() },
		]);
	});

	it("should keep marks from an earlier review, and one mark for a beat marked twice", async () => {
		// GIVEN a draft whose review marked beat 0
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "fix", { animate: "0" }));

		// WHEN a later review marks beats 0 and 1
		await run(review(ctx, "approve", { animate: "0,1" }));

		// THEN both beats are marked, beat 0 once
		const marks = (await postOf(ctx)).marks ?? [];
		expect(marks.map((mark) => mark.beat).sort()).toEqual([0, 1]);
	});

	it("should refuse notes for a beat that doesn't exist", async () => {
		// GIVEN a post with beats 0 and 1
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());

		// WHEN a note names beat 7
		const error = await runFailure(review(ctx, "fix", { beatNotes: "7:too dark" }));

		// THEN it is a usage error
		expect(error.code).toBe("usage");
		// AND nothing is recorded
		expect((await postOf(ctx)).review).toBeUndefined();
	});

	it.each([
		["no beat number", "too dark"],
		["no colon", "11"],
		["a beat that isn't a number", "1x:too dark"],
		["a beat that isn't whole", "1.5:too dark"],
		["a negative beat", "-1:too dark"],
		["nothing before the colon", ":too dark"],
		["nothing after the colon", "1:"],
		["only spaces after the colon", "1:   "],
		["one good note and one unreadable", "0:too dark;11"],
	])("should refuse a beat note with %s, recording nothing", async (_, beatNotes) => {
		// GIVEN a post with beats 0 and 1
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());

		// WHEN the notes are given in that form
		const error = await runFailure(review(ctx, "fix", { beatNotes }));

		// THEN it is a usage error that shows the expected form
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("3:too dark;5:wrong face");
		// AND nothing is recorded
		expect((await postOf(ctx)).review).toBeUndefined();
	});

	it("should put each note on its beat, allowing spaces, empty parts and colons in the note", async () => {
		// GIVEN a post with beats 0 and 1
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());

		// WHEN the notes have spaces around the colon, an empty part, and a colon inside a note
		await run(review(ctx, "fix", { beatNotes: " 0 : too dark ;; 1:crop to 16:9;" }));

		// THEN each note is on its beat, the text after the first colon kept whole
		expect((await postOf(ctx)).review?.beatNotes).toEqual([
			{ beat: 0, note: "too dark" },
			{ beat: 1, note: "crop to 16:9" },
		]);
	});

	it("should refuse to review a post that has no draft yet", async () => {
		// GIVEN a post with no draft
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN it is reviewed
		const error = await runFailure(review(ctx, "approve"));

		// THEN there is nothing to review
		expect(error.code).toBe("not-found");
	});
});

describe("post review, with notes from the review page", () => {
	/** A post whose 4 s draft `hash` recorded beat 0 on frames 0–59 and beat 1 on 60–119. */
	const seedDraft = async (ctx: Context) => {
		const fields = withDraft();
		const beats = draftBeatsOf(fields.beats?.items ?? []);
		await seedPost(ctx, SLUG, {
			...fields,
			draft: { ...(fields.draft as NonNullable<typeof fields.draft>), beats },
		});
	};
	const note = (ctx: Context, seconds: number, text: string, draftHash = "d1") =>
		Effect.runPromise(addDraftNote(ctx, SLUG, { seconds, text, draftHash }));
	const renderAgain = (ctx: Context, hash: string) =>
		Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					draft: { ...(post.draft as NonNullable<typeof post.draft>), hash },
				}),
			),
		);
	/** A context whose log lines are kept, as the user reads them on stderr. */
	const logged = () => {
		const lines: Array<string> = [];
		return { ctx: testContext({ log: (line) => lines.push(line) }), lines };
	};

	it("should take in two notes on the current draft with their beats, leaving none waiting", async () => {
		// GIVEN two notes taken on the current draft
		const { ctx, lines } = logged();
		await seedDraft(ctx);
		await note(ctx, 0.5, "warmer light");
		await note(ctx, 3, "cut sooner");

		// WHEN the user asks for a fix
		await run(review(ctx, "fix"));

		// THEN the notes were listed before the review was recorded
		expect(lines).toEqual([
			"Taking in 2 notes from the review page:",
			"  0:00.5 beat 0: warmer light",
			"  0:03.0 beat 1: cut sooner",
		]);
		// AND the review records both with their beats, and no note on the draft is left waiting
		const post = await postOf(ctx);
		expect(post.review?.notes?.map((n) => [n.beat, n.text])).toEqual([
			[0, "warmer light"],
			[1, "cut sooner"],
		]);
		expect(post.waitingNotes).toBeUndefined();
		expect(stageOf(post)).toBe("needs-fix");
		// AND post show gives the agent each note, with the preview that shows its moment
		const { nextSteps } = await run(postShow.run({ post: SLUG }, ctx, MODE));
		expect(nextSteps.map((step) => step.note)).toContain(
			`the user's note at 0:03.0 beat 1: cut sooner: see the moment with draft preview --post ${SLUG} --at 90f`,
		);
	});

	it("should ask the user only once the notes are listed, showing them, and record nothing when declined", async () => {
		// GIVEN a note from the review page, and a person who declines
		const events: Array<string> = [];
		const ctx = testContext({
			log: (line) => events.push(`log ${line}`),
			confirmDecision: (question, options) =>
				Effect.promise(async () => {
					events.push(`asked alone=${options?.alone === true}: ${question}`);
					return "no" as const;
				}),
		});
		await seedDraft(ctx);
		await note(ctx, 3, "cut sooner");

		// WHEN the user asks for a fix
		const error = await runFailure(review(ctx, "fix"));

		// THEN the note was listed before the question, which shows it and stands on its own
		const asked = events.findIndex((event) => event.startsWith("asked"));
		expect(events.slice(0, asked)).toContain("log   0:03.0 beat 1: cut sooner");
		expect(events[asked]).toContain("alone=true");
		expect(events[asked]).toContain("0:03.0 beat 1: cut sooner");
		// AND nothing was recorded, and the note still waits
		expect(error.code).toBe("needs-approval");
		const post = await postOf(ctx);
		expect(post.review).toBeUndefined();
		expect(post.waitingNotes?.draft).toHaveLength(1);
	});

	it("should list a note from an earlier draft as such, and keep it marked with that draft's hash", async () => {
		// GIVEN a note taken on draft d1, then the draft rendered again as d2
		const { ctx, lines } = logged();
		await seedDraft(ctx);
		await note(ctx, 1, "too dark");
		await renderAgain(ctx, "d2");

		// WHEN the user asks for a fix
		await run(review(ctx, "fix"));

		// THEN the output lists that note as being about an earlier draft
		expect(lines).toContain("  0:01.0 beat 0 (an earlier draft): too dark");
		// AND the review keeps it marked with d1
		const reviewed = (await postOf(ctx)).review;
		expect(reviewed?.draftHash).toBe("d2");
		expect(reviewed?.notes).toEqual([
			expect.objectContaining({ draftHash: "d1", earlier: true, text: "too dark" }),
		]);
	});

	it("should record --note-at notes the same way, on the beat on screen then", async () => {
		// GIVEN a draft whose beat 1 starts at 0:02
		const ctx = testContext();
		await seedDraft(ctx);

		// WHEN the user reviews with notes at 0:01 and 0:02.5
		await run(review(ctx, "fix", { noteAt: "0:01 too dark;0:02.5 cut sooner" }));

		// THEN each note names its frame and beat, on the reviewed draft
		expect((await postOf(ctx)).review?.notes).toEqual([
			{ at: NOW.toISOString(), frame: 30, beat: 0, draftHash: "d1", text: "too dark" },
			{ at: NOW.toISOString(), frame: 75, beat: 1, draftHash: "d1", text: "cut sooner" },
		]);
	});

	it("should refuse a --note-at time past the end of the draft, recording nothing", async () => {
		// GIVEN a 4 s draft
		const ctx = testContext();
		await seedDraft(ctx);

		// WHEN a note names 0:09
		const error = await runFailure(review(ctx, "approve", { noteAt: "0:09 too late" }));

		// THEN it's a usage error and nothing is recorded
		expect(error.code).toBe("usage");
		expect((await postOf(ctx)).review).toBeUndefined();
	});
});

describe("post review, when the post changes while the terminal asks", () => {
	/** Changes the post as another command would. */
	const change = (ctx: Context, to: (post: Post) => Post) =>
		Effect.runPromise(updatePost(ctx, SLUG, "test", (post) => Effect.succeed(to(post))));
	const renderAgain = (post: Post): Post => ({
		...post,
		draft: { ...(post.draft as NonNullable<Post["draft"]>), hash: "d2" },
	});
	/** Beat `index` starts half a second later. */
	const cutAgain = (index: number) => (post: Post) =>
		mapBeats(post, (beat) => (beat.index === index ? { ...beat, start: beat.start + 0.5 } : beat));

	it.each(["approve", "fix", "reject"] as const)(
		"should record nothing on %s when the draft was rendered again",
		async (decision) => {
			// GIVEN a draft that is rendered again while the user is asked
			const ctx = testContext();
			await seedPost(ctx, SLUG, withDraft("d1"));
			const asking = whileAsked(ctx, () => change(ctx, renderAgain));

			// WHEN they decide and say yes
			const error = await runFailure(review(asking, decision));

			// THEN nothing is recorded on the draft they haven't seen
			expect(error.code).toBe("stale");
			expect((await postOf(ctx)).review).toBeUndefined();
			// AND it says why, and what to do before deciding again
			expect(error.message).toContain("rendered again while you were asked");
			expect(error.fix).toContain("Watch the new draft");
			expect(error.nextSteps).toEqual([
				expect.objectContaining({
					by: "user",
					cli: `shorts-studio post review --post ${SLUG} --decision <decision>`,
				}),
			]);
		},
	);

	/** The steps out of a video that isn't recorded: the agent's render, then the user's decision. */
	const RENDER_THEN_DECIDE = [
		expect.objectContaining({
			by: "agent",
			tool: "draft_render",
			args: { post: SLUG, force: true },
		}),
		expect.objectContaining({
			by: "user",
			cli: `shorts-studio post review --post ${SLUG} --decision <decision>`,
		}),
	];

	it("should record nothing when a new draft is in place but not recorded yet", async () => {
		// GIVEN a render that has put its video in place, and is still to record it, while the user is asked
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await placeDraft(ctx, SLUG, "the video they saw");
		const asking = whileAsked(ctx, async () =>
			writeFileSync(join(postDir(ctx, SLUG), "draft.mp4"), "a new video"),
		);

		// WHEN they approve and say yes
		const error = await runFailure(review(asking, "approve"));

		// THEN the video now on disk isn't approved as the one they saw
		expect(error.code).toBe("stale");
		expect(error.nextSteps).toEqual(RENDER_THEN_DECIDE);
		expect((await postOf(ctx)).review).toBeUndefined();
	});

	it("should refuse a video that was never recorded without asking the user", async () => {
		// GIVEN a render stopped after it put its video in place, before it recorded it
		let asked = 0;
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await placeDraft(ctx, SLUG, "the video before");
		writeFileSync(join(postDir(ctx, SLUG), "draft.mp4"), "a new video");
		const asking = whileAsked(ctx, async () => {
			asked++;
		});

		// WHEN the user reviews it, with a note
		const error = await runFailure(review(asking, "fix", { beatNotes: "1:too dark" }));

		// THEN it isn't taken for the draft recorded before, and nobody is asked
		expect(error.code).toBe("stale");
		expect(asked).toBe(0);
		expect((await postOf(ctx)).review).toBeUndefined();
		// AND the way out is a forced render, since a plain one could be skipped as up to date
		expect(error.fix).toContain("Wait for the render to finish");
		expect(error.fix).toContain("the notes and beats you typed weren't kept");
		expect(error.nextSteps).toEqual(RENDER_THEN_DECIDE);
	});

	it("should record the decision on the very video that was recorded", async () => {
		// GIVEN a draft whose file is the one recorded
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		const { draft } = await placeDraft(ctx, SLUG, "the video they saw");

		// WHEN they approve it
		await run(review(ctx, "approve"));

		// THEN the approval names it
		expect((await postOf(ctx)).review).toMatchObject({
			decision: "approve",
			draftHash: draft?.hash,
		});
	});

	it("should record the decision when only a note and the copy came in", async () => {
		// GIVEN a page note and new copy that arrive while the user is asked
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft("d1"));
		const asking = whileAsked(ctx, async () => {
			await Effect.runPromise(
				addDraftNote(ctx, SLUG, { seconds: 1, text: "too dark", draftHash: "d1" }),
			);
			await change(ctx, (post) => ({ ...post, copy: { tiktok: { description: "A walk" } } }));
		});

		// WHEN they approve and say yes
		const result = await run(review(asking, "approve"));

		// THEN the draft is approved, and the note still waits
		const post = await postOf(ctx);
		expect(post.review).toMatchObject({ decision: "approve", draftHash: "d1" });
		expect(post.copy?.tiktok?.description).toBe("A walk");
		expect(result.notesLeft).toBe(1);
	});

	it.each([
		["animate", { animate: "1" }],
		["beat notes", { beatNotes: "1:too dark" }],
		["both", { animate: "1", beatNotes: "1:too dark;1:cut sooner" }],
	])("should record nothing when a beat named by %s was cut again", async (_, extra) => {
		// GIVEN beat 1, cut again while the user is asked
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft("d1"));
		const asking = whileAsked(ctx, () => change(ctx, cutAgain(1)));

		// WHEN they ask for a fix on beat 1 and say yes
		const error = await runFailure(review(asking, "fix", extra));

		// THEN neither the review nor a mark is recorded
		expect(error.code).toBe("stale");
		expect(error.message).toContain(`Beat 1 of ${SLUG} was cut again while you were asked`);
		// AND it says the note and beats typed have to be typed again
		expect(error.fix).toContain("the notes and beats you typed weren't kept");
		const post = await postOf(ctx);
		expect(post.review).toBeUndefined();
		expect(post.marks).toBeUndefined();
	});

	it("should record nothing when a marked beat is gone", async () => {
		// GIVEN beat 1, taken out while the user is asked
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft("d1"));
		const asking = whileAsked(ctx, () =>
			change(ctx, (post) => {
				const beats = post.beats as NonNullable<Post["beats"]>;
				return {
					...post,
					beats: { ...beats, items: beats.items.filter((beat) => beat.index !== 1) },
				};
			}),
		);

		// WHEN they mark it and say yes
		const error = await runFailure(review(asking, "fix", { animate: "1" }));

		// THEN the review isn't recorded without its mark
		expect(error.code).toBe("stale");
		expect((await postOf(ctx)).review).toBeUndefined();
	});

	it("should record the decision when only a beat it doesn't name was cut again", async () => {
		// GIVEN beat 0, cut again while the user is asked about beat 1
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft("d1"));
		const asking = whileAsked(ctx, () => change(ctx, cutAgain(0)));

		// WHEN they mark beat 1 and say yes
		await run(review(asking, "fix", { animate: "1" }));

		// THEN beat 1 is marked
		expect((await postOf(ctx)).marks?.map((mark) => mark.beat)).toEqual([1]);
	});

	it("should record nothing on a post archived meanwhile", async () => {
		// GIVEN a post archived while the user is asked
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft("d1"));
		const asking = whileAsked(ctx, () => run(postArchive.run({ post: SLUG }, ctx, MODE)));

		// WHEN they approve its draft and say yes
		const error = await runFailure(review(asking, "approve"));

		// THEN it's refused as any change to an archived post is
		expect(error.code).toBe("conflict");
		expect((await postOf(ctx)).review).toBeUndefined();
	});

	it.each([
		["a post with no draft", {}, {}, "not-found"],
		["a beat the post doesn't have", withDraft(), { beatNotes: "7:too dark" }, "usage"],
	])("should refuse %s without asking the user", async (_, fields, extra, code) => {
		// GIVEN such a post, and a person who'd be asked
		let asked = 0;
		const ctx = testContext();
		await seedPost(ctx, SLUG, fields);
		const asking = whileAsked(ctx, async () => {
			asked++;
		});

		// WHEN it's reviewed
		const error = await runFailure(review(asking, "fix", extra));

		// THEN it fails before the question
		expect(error.code).toBe(code);
		expect(asked).toBe(0);
	});
});

describe("post finalize", () => {
	it("should refuse to finalize a draft the user hasn't reviewed", async () => {
		// GIVEN a draft waiting for the user's review, and a finished video
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		const video = finishedVideo(ctx);

		// WHEN it is finalized
		const error = await runFailure(postFinalize.run({ post: SLUG, file: video }, ctx, MODE));

		// THEN it waits for the user's review, naming it
		expect(error.code).toBe("needs-approval");
		expect(error.fix).toContain(`shorts-studio post review --post ${SLUG} --decision <decision>`);
		expect((await postOf(ctx)).final).toBeUndefined();
	});

	it("should refuse to finalize a published post, naming its platform", async () => {
		// GIVEN an approved draft published on instagram, and a new finished video
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));
		await run(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "instagram",
					url: "https://instagram.com/p/x",
					aiLabel: "on",
				},
				ctx,
				MODE,
			),
		);
		const video = finishedVideo(ctx);

		// WHEN it is finalized
		const error = await runFailure(postFinalize.run({ post: SLUG, file: video }, ctx, MODE));

		// THEN the final video is unchanged, and it fails with conflict naming instagram
		expect(error.code).toBe("conflict");
		expect(error.message).toContain("instagram");
		expect((await postOf(ctx)).final).toBeUndefined();
	});

	it("should save the finished video as the post's final once the draft is approved", async () => {
		// GIVEN an approved draft and a 58-second finished video
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));
		const video = finishedVideo(ctx);

		// WHEN it is finalized
		const result = await run(
			postFinalize.run({ post: SLUG, file: video }, ctx, MODE),
			fakePorts({ mediaTools: fakeMediaTools({ durationSec: 58 }) }),
		);

		// THEN a copy is saved as final.mp4 with its length
		expect(result.file).toBe(join(postDir(ctx, SLUG), "final.mp4"));
		expect(result.durationSec).toBe(58);
		expect(readFileSync(result.file, "utf8")).toBe("final cut");
		// AND the post moves to final, recording that copy
		const post = await postOf(ctx);
		expect(stageOf(post)).toBe("final");
		expect(post.final?.hash).toBe(sha256("final cut"));
		expect(post.final?.durationSec).toBe(58);
		// AND no other copy is left in the post's folder
		expect(finalFiles(ctx)).toEqual(["final.mp4"]);
	});

	it("should warn when the finished video runs past 180 s, the fix the user's in CapCut", async () => {
		// GIVEN an approved draft and a 200-second finished video
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));

		// WHEN it is finalized
		const result = await run(
			postFinalize.run({ post: SLUG, file: finishedVideo(ctx) }, ctx, MODE),
			fakePorts({ mediaTools: fakeMediaTools({ durationSec: 200 }) }),
		);

		// THEN it's saved all the same, warning for YouTube and Instagram
		expect(stageOf(await postOf(ctx))).toBe("final");
		expect(result.lengthWarnings?.map((warning) => warning.platform)).toEqual([
			"instagram",
			"youtube",
		]);
		// AND the fix is to trim it and record it again
		expect(result.lengthWarnings?.[0]?.fix).toMatchObject({
			by: "agent",
			tool: "post_finalize",
			args: { post: SLUG, file: "<final.mp4>" },
		});
		expect(postFinalize.render?.(result)).toContain("Warning: Instagram");
	});

	it("should replace an earlier final video, recording the new one", async () => {
		// GIVEN a post with a final video
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));
		await run(postFinalize.run({ post: SLUG, file: finishedVideo(ctx) }, ctx, MODE));

		// WHEN a new cut is finalized
		await run(postFinalize.run({ post: SLUG, file: recut(ctx) }, ctx, MODE));

		// THEN final.mp4 is the new cut, and the post records it
		expect(readFileSync(join(postDir(ctx, SLUG), "final.mp4"), "utf8")).toBe("second cut");
		expect((await postOf(ctx)).final?.hash).toBe(sha256("second cut"));
		// AND no other copy is left in the post's folder
		expect(finalFiles(ctx)).toEqual(["final.mp4"]);
	});

	it("should keep the final video as it was when the post is published while a new one is saved", async () => {
		// GIVEN a post with a final video
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));
		await run(postFinalize.run({ post: SLUG, file: finishedVideo(ctx) }, ctx, MODE));
		const before = (await postOf(ctx)).final;

		// WHEN a new cut is finalized, and another command publishes the post meanwhile
		const error = await runFailure(
			postFinalize.run({ post: SLUG, file: recut(ctx) }, ctx, MODE),
			fakePorts({ mediaTools: publishingWhileMeasured(ctx) }),
		);

		// THEN it fails with conflict
		expect(error.code).toBe("conflict");
		// AND final.mp4 is still the first cut, as the post records it
		expect(readFileSync(join(postDir(ctx, SLUG), "final.mp4"), "utf8")).toBe("final cut");
		expect((await postOf(ctx)).final).toEqual(before);
		// AND no other copy is left in the post's folder
		expect(finalFiles(ctx)).toEqual(["final.mp4"]);
	});

	it("should save no final video when the post is published while its first one is saved", async () => {
		// GIVEN an approved draft with no final video
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));

		// WHEN a video is finalized, and another command publishes the post meanwhile
		const error = await runFailure(
			postFinalize.run({ post: SLUG, file: finishedVideo(ctx) }, ctx, MODE),
			fakePorts({ mediaTools: publishingWhileMeasured(ctx) }),
		);

		// THEN it fails with conflict
		expect(error.code).toBe("conflict");
		// AND the post's folder has no final video and no copy of one
		expect((await postOf(ctx)).final).toBeUndefined();
		expect(finalFiles(ctx)).toEqual([]);
	});

	it("should keep the final video as it was when the post stays locked past the wait", async () => {
		// GIVEN a post with a final video
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));
		await run(postFinalize.run({ post: SLUG, file: finishedVideo(ctx) }, ctx, MODE));
		// AND another command holding the post's lock, taken now
		writeFileSync(
			join(postDir(ctx, SLUG), "post.json.lock"),
			JSON.stringify({
				pid: process.pid,
				command: "post publish",
				since: new Date().toISOString(),
			}),
		);

		// WHEN a new cut is finalized, and the lock stays busy past the wait
		const error = await failurePastLockWait(
			postFinalize
				.run({ post: SLUG, file: recut(ctx) }, ctx, MODE)
				.pipe(Effect.provide(fakePorts())),
		);

		// THEN it fails with conflict, naming the command that holds the lock
		expect(error.code).toBe("conflict");
		expect(error.message).toContain('"post publish"');
		// AND final.mp4 is still the first cut
		expect(readFileSync(join(postDir(ctx, SLUG), "final.mp4"), "utf8")).toBe("final cut");
		// AND no copy is left beside it
		expect(finalFiles(ctx)).toEqual(["final.mp4"]);
	});

	it("should keep the final video and its record when post.json can't be written", async () => {
		// GIVEN a post with a final video, whose post.json can't be written
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));
		await run(postFinalize.run({ post: SLUG, file: finishedVideo(ctx) }, ctx, MODE));
		const before = await postOf(ctx);
		const unblock = blockManifest(ctx, SLUG);

		// WHEN a new cut is finalized
		const error = await runFailure(postFinalize.run({ post: SLUG, file: recut(ctx) }, ctx, MODE));
		unblock();

		// THEN it fails, and final.mp4 is still the first cut, as the post records it
		expect(error.code).toBe("failed");
		expect(readFileSync(join(postDir(ctx, SLUG), "final.mp4"), "utf8")).toBe("final cut");
		expect(await postOf(ctx)).toEqual(before);
		// AND no other copy is left in the post's folder
		expect(finalFiles(ctx)).toEqual(["final.mp4"]);
	});

	it("should leave no final video behind when the first one can't be recorded", async () => {
		// GIVEN an approved draft with no final video, whose post.json can't be written
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));
		const before = await postOf(ctx);
		const unblock = blockManifest(ctx, SLUG);

		// WHEN a video is finalized
		const error = await runFailure(
			postFinalize.run({ post: SLUG, file: finishedVideo(ctx) }, ctx, MODE),
		);
		unblock();

		// THEN it fails, and the post is as it was, with no final video and no copy of one
		expect(error.code).toBe("failed");
		expect(await postOf(ctx)).toEqual(before);
		expect(finalFiles(ctx)).toEqual([]);
	});
});

/** A second finished video, cut after the first. */
const recut = (ctx: Context): string => {
	const file = join(ctx.paths.data, "recut.mp4");
	writeFileSync(file, "second cut");
	return file;
};

/** The post folder's files named after the final video, its copies included. */
const finalFiles = (ctx: Context): ReadonlyArray<string> =>
	readdirSync(postDir(ctx, SLUG)).filter((name) => name.startsWith("final"));

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Media tools that publish the post, as another command would, while they measure a video. */
const publishingWhileMeasured = (ctx: Context) => {
	const media = fakeMediaTools({ durationSec: 58 });
	return {
		...media,
		duration: (file: string) => publishOn(ctx).pipe(Effect.andThen(media.duration(file))),
	};
};

/** Records the post as published on instagram, as another command would. */
const publishOn = (ctx: Context) =>
	updatePost(ctx, SLUG, "post publish", (post) =>
		Effect.succeed({
			...post,
			published: [
				{ platform: "instagram" as const, url: "https://x.com/1", at: ctx.now().toISOString() },
			],
		}),
	);

describe("post publish", () => {
	it.each(["https://", "ftp://x.com/1", "instagram.com/p/1"])(
		"should refuse %s, which isn't a full web address, recording nothing",
		async (url) => {
			// GIVEN a draft the user approved
			const ctx = testContext();
			await seedPost(ctx, SLUG, withDraft());
			await run(review(ctx, "approve"));

			// WHEN it is published with that address
			const error = await runFailure(
				postPublish.run(
					{ what: undefined, post: SLUG, platform: "instagram", url, aiLabel: "on" },
					ctx,
					MODE,
				),
			);

			// THEN it is a usage error, and no platform is recorded
			expect(error.code).toBe("usage");
			expect((await postOf(ctx)).published).toBeUndefined();
		},
	);

	it("should refuse a draft waiting for the user's review, recording no platform", async () => {
		// GIVEN a draft the user hasn't reviewed
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());

		// WHEN it is published
		const error = await runFailure(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "instagram",
					url: "https://x.com/1",
					aiLabel: "on",
				},
				ctx,
				MODE,
			),
		);

		// THEN no platform is recorded, and it fails with needs-approval
		expect(error.code).toBe("needs-approval");
		expect((await postOf(ctx)).published).toBeUndefined();
	});

	it("should refuse a draft the user rejected, asking them to rework or archive it", async () => {
		// GIVEN a draft the user rejected
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "reject"));

		// WHEN it is published
		const error = await runFailure(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "instagram",
					url: "https://x.com/1",
					aiLabel: "on",
				},
				ctx,
				MODE,
			),
		);

		// THEN no platform is recorded, and the fix asks the user to rework or archive it
		expect(error.code).toBe("needs-approval");
		expect(error.fix).toContain("rework");
		expect(error.fix).toContain("archive");
		expect(error.nextSteps?.map((step) => [step.by, step.tool])).toEqual([
			["user", undefined],
			["agent", "post_archive"],
		]);
		expect((await postOf(ctx)).published).toBeUndefined();
	});

	it("should say that archiving a rejected draft stops its carousel in progress too", async () => {
		// GIVEN a draft the user rejected, in a post whose carousel is still being made
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, {
			...withDraft(),
			carousel: { platforms: ["tiktok"], slides: [] },
		});
		await run(review(ctx, "reject"));

		// WHEN it is published
		const error = await runFailure(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "instagram",
					url: "https://x.com/1",
					aiLabel: "on",
				},
				ctx,
				MODE,
			),
		);

		// THEN it gives the same two steps as post show, naming the carousel
		const shown = await run(postShow.run({ post: SLUG }, ctx, MODE));
		expect(error.nextSteps).toEqual(shown.nextSteps.slice(0, 2));
		expect(error.nextSteps?.[0]?.note).toContain("carousel");
	});

	it("should publish an approved draft that has no final video", async () => {
		// GIVEN an approved draft without a final video
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));

		// WHEN it is published
		await run(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "instagram",
					url: "https://x.com/1",
					aiLabel: "on",
				},
				ctx,
				MODE,
			),
		);

		// THEN the platform is recorded, and the post is at posted
		expect(stageOf(await postOf(ctx))).toBe("posted");
	});

	it("should record another platform for a published post whose draft was rendered again", async () => {
		// GIVEN an approved draft published on instagram without a final video, then a new render
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));
		await run(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "instagram",
					url: "https://x.com/1",
					aiLabel: "on",
				},
				ctx,
				MODE,
			),
		);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({ ...post, ...(post.draft && { draft: { ...post.draft, hash: "d2" } }) }),
			),
		);

		// WHEN it is published on tiktok
		const result = await run(
			postPublish.run(
				{ what: undefined, post: SLUG, platform: "tiktok", url: "https://x.com/2", aiLabel: "on" },
				ctx,
				MODE,
			),
		);

		// THEN tiktok is recorded too
		expect(result.platforms).toEqual(["instagram", "tiktok"]);
	});

	it("should keep one record per platform", async () => {
		// GIVEN an approved post published on Instagram
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));
		const publish = (platform: "instagram" | "tiktok", url: string) =>
			run(
				postPublish.run({ what: undefined, post: SLUG, platform, url, aiLabel: "on" }, ctx, MODE),
			);
		await publish("instagram", "https://instagram.com/p/old");

		// WHEN the Instagram URL is recorded again, then a TikTok one
		await publish("instagram", "https://instagram.com/p/new");
		const result = await publish("tiktok", "https://tiktok.com/@me/video/1");

		// THEN there is one record for each platform, with Instagram's latest URL
		expect(result.platforms).toEqual(["instagram", "tiktok"]);
		const published = (await postOf(ctx)).published;
		expect(published?.find((p) => p.platform === "instagram")?.url).toBe(
			"https://instagram.com/p/new",
		);
	});

	it("should refuse a post with generated images and no AI label decision, recording nothing", async () => {
		// GIVEN an approved draft whose beats show generated images
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));

		// WHEN it is published without --ai-label
		const error = await runFailure(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "instagram",
					url: "https://x.com/1",
					aiLabel: undefined,
				},
				ctx,
				MODE,
			),
		);

		// THEN it is a usage error naming the parts and the flag, the user is asked first, and
		// nothing is recorded
		expect(error.code).toBe("usage");
		expect(error.message).toContain("generated images on beats 0–1");
		expect(error.message).toContain("--ai-label");
		expect(error.nextSteps?.map((step) => step.by)).toEqual(["user", "agent"]);
		expect(error.nextSteps?.[1]?.cli).toContain("--ai-label <on|off>");
		expect((await postOf(ctx)).published).toBeUndefined();
	});

	it.each(["on", "off"] as const)(
		"should record the AI label %s with the platform",
		async (label) => {
			// GIVEN an approved draft whose beats show generated images
			const ctx = testContext();
			await seedPost(ctx, SLUG, withDraft());
			await run(review(ctx, "approve"));

			// WHEN it is published with the user's label decision
			await run(
				postPublish.run(
					{
						what: undefined,
						post: SLUG,
						platform: "instagram",
						url: "https://x.com/1",
						aiLabel: label,
					},
					ctx,
					MODE,
				),
			);

			// THEN instagram is recorded with it
			expect((await postOf(ctx)).published?.[0]?.aiLabel).toBe(label);
		},
	);

	it("should publish a post nothing AI made without a label decision", async () => {
		// GIVEN an approved draft of the user's own audio and imported images
		const ctx = testContext();
		const draft = withDraft();
		await seedPost(ctx, SLUG, {
			...draft,
			beats: {
				inputHash: "b",
				items: (draft.beats?.items ?? []).map((beat) =>
					beat.image === undefined
						? beat
						: { ...beat, image: { ...beat.image, source: "imported" } },
				),
			},
		});
		await run(review(ctx, "approve"));

		// WHEN it is published without --ai-label
		await run(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "tiktok",
					url: "https://x.com/1",
					aiLabel: undefined,
				},
				ctx,
				MODE,
			),
		);

		// THEN tiktok is recorded, with no label
		const entry = (await postOf(ctx)).published?.[0];
		expect(entry?.platform).toBe("tiktok");
		expect(entry?.aiLabel).toBeUndefined();
	});

	it("should refuse an address that isn't a web URL", async () => {
		// GIVEN a post
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());

		// WHEN a publish is recorded without https://
		const error = await runFailure(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "instagram",
					url: "instagram.com/p/x",
					aiLabel: "on",
				},
				ctx,
				MODE,
			),
		);

		// THEN it is a usage error and nothing is recorded
		expect(error.code).toBe("usage");
		expect((await postOf(ctx)).published).toBeUndefined();
	});
});

describe("post archive", () => {
	it("should keep the first time when archived twice, and return it with no next steps", async () => {
		// GIVEN a post archived the day before
		const ctx = testContext({ now: () => new Date("2026-11-05T09:00:00.000Z") });
		await seedPost(ctx, SLUG, withDraft());
		await run(postArchive.run({ post: SLUG }, ctx, MODE));

		// WHEN it is archived again a day later
		const later = { ...ctx, now: () => new Date("2026-11-06T09:00:00.000Z") };
		const result = await run(postArchive.run({ post: SLUG }, later, MODE));

		// THEN archivedAt keeps the day before, and the result returns it with empty nextSteps
		expect((await postOf(ctx)).archivedAt).toBe("2026-11-05T09:00:00.000Z");
		expect(result.archivedAt).toBe("2026-11-05T09:00:00.000Z");
		expect(result.nextSteps).toEqual([]);
	});

	it("should move the post to archived and keep what was recorded", async () => {
		// GIVEN a published post
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());
		await run(review(ctx, "approve"));
		await run(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "youtube",
					url: "https://youtu.be/x",
					aiLabel: "on",
				},
				ctx,
				MODE,
			),
		);

		// WHEN it is archived
		await run(postArchive.run({ post: SLUG }, ctx, MODE));

		// THEN its stage is archived
		const post = await postOf(ctx);
		expect(stageOf(post)).toBe("archived");
		// AND what was recorded stays
		expect(post.published).toHaveLength(1);
	});
});

describe("post archive, with audio made more than once", () => {
	const ID = { a: "aaaaaaaaaaaa", b: "bbbbbbbbbbbb" } as const;

	/** A voice-over's line in the history, for the take kept in `file`. */
	const take = (id: string, file: string, at = "2026-11-04T09:00:00.000Z"): HistoryLine => ({
		type: "attempt",
		id,
		at,
		job: "voice",
		source: "generated",
		provider: "fake-voices",
		model: "fake-voice",
		file,
		hash: file,
		inputHash: id,
	});
	const reject = (attempt: string): HistoryLine => ({
		type: "verdict",
		at: "2026-11-04T10:00:00.000Z",
		attempt,
		verdict: "rejected",
	});
	const keep = (attempt: string): HistoryLine => ({
		type: "verdict",
		at: "2026-11-04T10:00:00.000Z",
		attempt,
		verdict: "kept",
	});

	/**
	 * Archives a post that plays `playing`, with these history lines and every file they name, and
	 * gives the audio files left.
	 */
	const leftAfterArchiving = async (
		playing: { readonly file: string; readonly attempt?: string },
		lines: ReadonlyArray<HistoryLine>,
	) => {
		const ctx = testContext();
		await seedPost(ctx, SLUG, {
			audio: {
				...playing,
				hash: playing.file,
				origin: "ai",
				kind: "speech",
				durationSec: 4,
				source: "audio voice",
			},
		});
		const dir = postDir(ctx, SLUG);
		mkdirSync(join(dir, "audio"), { recursive: true });
		for (const line of lines) if (line.type === "attempt") writeFileSync(join(dir, line.file), "x");
		await run(AttemptHistory.use((history) => history.append(dir, lines)));
		await run(postArchive.run({ post: SLUG }, ctx, MODE));
		return readdirSync(join(dir, "audio")).sort();
	};

	it("should remove every take of a voice-over that wasn't kept, one from an earlier version too", async () => {
		// GIVEN voice-over A made twice, the first time under a name from its id, and B, which plays
		const lines = [
			take(ID.a, `audio/voice-${ID.a}.m4a`),
			take(ID.a, "audio/voice-a2.m4a", "2026-11-04T09:30:00.000Z"),
			take(ID.b, "audio/voice-b.m4a"),
		];

		// WHEN the post is archived
		const left = await leftAfterArchiving({ file: "audio/voice-b.m4a", attempt: ID.b }, lines);

		// THEN only the file the post plays is left
		expect(left).toEqual(["voice-b.m4a"]);
	});

	it("should keep every take of a voice-over the user kept", async () => {
		// GIVEN voice-over A made twice and kept, and B, which plays
		const lines = [
			take(ID.a, "audio/voice-a1.m4a"),
			take(ID.a, "audio/voice-a2.m4a", "2026-11-04T09:30:00.000Z"),
			keep(ID.a),
			take(ID.b, "audio/voice-b.m4a"),
		];

		// WHEN the post is archived
		const left = await leftAfterArchiving({ file: "audio/voice-b.m4a", attempt: ID.b }, lines);

		// THEN no file is removed
		expect(left).toEqual(["voice-a1.m4a", "voice-a2.m4a", "voice-b.m4a"]);
	});

	it("should keep a rejected voice-over's file while an attempt that stays shares it", async () => {
		// GIVEN A rejected and B kept, both with the same bytes and so the same file, and C, which plays
		const lines = [
			take(ID.a, "audio/voice-same.m4a"),
			take(ID.b, "audio/voice-same.m4a"),
			reject(ID.a),
			keep(ID.b),
			take("cccccccccccc", "audio/voice-c.m4a"),
		];

		// WHEN the post is archived
		const left = await leftAfterArchiving(
			{ file: "audio/voice-c.m4a", attempt: "cccccccccccc" },
			lines,
		);

		// THEN the shared file stays
		expect(left).toEqual(["voice-c.m4a", "voice-same.m4a"]);
	});

	it("should keep the file the post plays, though it doesn't say which attempt made it", async () => {
		// GIVEN a post that plays a file as its own, as a copied post does, and an unkept attempt that
		// gave the same bytes
		const lines = [take(ID.a, "audio/voice-same.m4a")];

		// WHEN the post is archived
		const left = await leftAfterArchiving({ file: "audio/voice-same.m4a" }, lines);

		// THEN the file stays
		expect(left).toEqual(["voice-same.m4a"]);
	});
});

describe("a draft over someone else's sound", () => {
	const overReel = () => {
		const { audio, draft, ...rest } = withDraft();
		if (audio === undefined || draft === undefined) throw new Error("withDraft has both");
		return {
			...rest,
			mode: "storyteller" as const,
			audio: { ...audio, origin: "others" as const },
			draft: { ...draft, sound: { hash: audio.hash, origin: "others" as const } },
		};
	};
	const show = (ctx: Context) => run(postShow.run({ post: SLUG }, ctx, MODE));
	const publish = (ctx: Context, platform: "instagram" | "tiktok" | "youtube") =>
		run(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform,
					url: `https://example.com/${platform}`,
					aiLabel: "off",
				},
				ctx,
				MODE,
			),
		);

	it.each([
		["approve", true],
		["fix", false],
		["reject", false],
	] as const)("should be said before the terminal asks, on %s: %s", async (decision, said) => {
		// GIVEN a user at the terminal, who declines
		const logged: Array<string> = [];
		let saidBefore: boolean | undefined;
		const ctx = testContext({
			log: (line) => logged.push(line),
			confirmDecision: () =>
				Effect.promise(async () => {
					saidBefore = logged.some((line) => line.includes("someone else's sound"));
					return "no" as const;
				}),
		});
		await seedPost(ctx, SLUG, overReel());

		// WHEN they review the draft
		await runFailure(review(ctx, decision));

		// THEN the warning was there before the question, only where it can still change their mind
		expect(saidBefore).toBe(said);
	});

	it("should be said once in every answer, from the draft to the last platform", async () => {
		// GIVEN a storyteller's draft over a saved reel's sound
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, overReel());
		const draftFile = join(postDir(ctx, SLUG), "draft.mp4");
		// The hash the draft's file really has, so finalizing it is finalizing the draft.
		const hash = createHash("sha256").update(readFileSync(draftFile)).digest("hex");
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed(
					post.draft === undefined ? post : { ...post, draft: { ...post.draft, hash } },
				),
			),
		);
		const timesSaid = async () => {
			const { manifest: _, next: __, ...shown } = await show(ctx);
			return JSON.stringify(shown).split("someone else's sound").length - 1;
		};
		const said = [await timesSaid()];

		// WHEN it's approved, finalized as it is, and published on each platform in turn
		await run(review(ctx, "approve"));
		said.push(await timesSaid());
		await run(postFinalize.run({ post: SLUG, file: draftFile }, ctx, MODE));
		said.push(await timesSaid());
		for (const platform of ["tiktok", "instagram", "youtube"] as const) {
			await publish(ctx, platform);
			said.push(await timesSaid());
		}

		// THEN each answer says it once, until nothing is left to post
		expect((await postOf(ctx)).final?.sound).toEqual({ hash: "a", origin: "others" });
		expect(said).toEqual([1, 1, 1, 1, 1, 0]);
	});
});

describe("refusals on a draft, with the next steps", () => {
	it("should give the user's review as the step when the draft waits for it", async () => {
		// GIVEN a draft the user hasn't reviewed
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());

		// WHEN it is published
		const error = await runFailure(
			postPublish.run(
				{
					what: undefined,
					post: SLUG,
					platform: "instagram",
					url: "https://x.com/1",
					aiLabel: "on",
				},
				ctx,
				MODE,
			),
		);

		// THEN the steps are the user's, ending with post review
		expect(error.nextSteps.every((step) => step.by === "user")).toBe(true);
		expect(error.nextSteps.at(-1)?.cli).toContain(`post review --post ${SLUG}`);
	});
});
