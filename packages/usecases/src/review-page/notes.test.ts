import { draftBeatsOf } from "@shorts-studio/domain/review-notes";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { Context } from "../context.ts";
import { readPost, updatePost } from "../post-store.ts";
import { NOW, testContext } from "../test/context.ts";
import { runFailure } from "../test/fakes.ts";
import { seedPost, withDraft } from "../test/posts.ts";
import { addDraftNote } from "./notes.ts";

const SLUG = "2026-12-06-notes";

/** A post whose 4 s draft recorded beat 0 on frames 0–59 and beat 1 on frames 60–119. */
const seedDraftWithBeats = async (ctx: Context) => {
	const fields = withDraft();
	const draft = fields.draft;
	if (draft === undefined) throw new Error("withDraft has a draft");
	const beats = draftBeatsOf(fields.beats?.items ?? []);
	await seedPost(ctx, SLUG, { ...fields, draft: { ...draft, beats } });
};

const postOf = (ctx: Context) => Effect.runPromise(readPost(ctx, SLUG));

describe("addDraftNote", () => {
	it("should save a note on the frame shown and the beat the draft showed there", async () => {
		// GIVEN a draft whose beat 1 starts at frame 60
		const ctx = testContext();
		await seedDraftWithBeats(ctx);

		// WHEN the page saves a note paused at 2.01 s on that draft
		const note = await Effect.runPromise(
			addDraftNote(ctx, SLUG, { seconds: 2.01, text: "  too dark ", draftHash: "d1" }),
		);

		// THEN it waits in post.json on frame 60, beat 1, with the draft's hash and its text trimmed
		expect(note).toMatchObject({ frame: 60, beat: 1, draftHash: "d1", text: "too dark" });
		expect(note.at).toBe(NOW.toISOString());
		const post = await postOf(ctx);
		expect(post.waitingNotes?.draft).toEqual([note]);
		// AND the post's stage is unchanged
		expect(post.review).toBeUndefined();
	});

	it("should refuse a note on a draft that was rendered again, saving nothing", async () => {
		// GIVEN the page shows draft d1, and the agent rendered d2 since
		const ctx = testContext();
		await seedDraftWithBeats(ctx);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					draft: { ...(post.draft as NonNullable<typeof post.draft>), hash: "d2" },
				}),
			),
		);

		// WHEN the page saves a note on d1
		const error = await runFailure(
			addDraftNote(ctx, SLUG, { seconds: 1, text: "too dark", draftHash: "d1" }),
		);

		// THEN it's refused as stale, and no note waits
		expect(error.code).toBe("stale");
		expect((await postOf(ctx)).waitingNotes).toBeUndefined();
	});

	it("should leave the beat out on a draft from before beats were recorded that's out of date", async () => {
		// GIVEN a draft without recorded beats, rendered from other inputs than today's
		const ctx = testContext();
		await seedPost(ctx, SLUG, withDraft());

		// WHEN a note is taken on it
		const note = await Effect.runPromise(
			addDraftNote(ctx, SLUG, { seconds: 1, text: "too dark", draftHash: "d1" }),
		);

		// THEN the note keeps its frame and hash, and names no beat it can't be sure of
		expect(note.frame).toBe(30);
		expect(note.beat).toBeUndefined();
	});

	it("should refuse a note on an archived post", async () => {
		// GIVEN an archived post with a draft
		const ctx = testContext();
		await seedPost(ctx, SLUG, { ...withDraft(), archivedAt: NOW.toISOString() });

		// WHEN the page saves a note
		const error = await runFailure(
			addDraftNote(ctx, SLUG, { seconds: 1, text: "too dark", draftHash: "d1" }),
		);

		// THEN it's refused, and nothing waits
		expect(error.code).toBe("conflict");
		expect((await postOf(ctx)).waitingNotes).toBeUndefined();
	});
});
