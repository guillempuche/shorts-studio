import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { postDir, readPost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { readLedger } from "../ledger.ts";
import { fakePng, runFailure } from "../test/fakes.ts";
import { handEdit, seedUpToDate, withDraft } from "../test/posts.ts";
import { imageGenerate } from "./image.ts";
import { operations } from "./index.ts";

const SLUG = "2026-11-04-archived";
const MODE = { dryRun: false, confirmed: true } as const;

/**
 * Commands that only read a post, look at or check its draft, archive it, or write its note
 * outside the post (the note follows the post to the end), which an archived post still allows.
 * So does `cover render`: a cover is often drawn again after posting, and changes nothing else.
 * And `post stats`: a platform's numbers come after the post is done.
 */
const ALLOWED = new Set([
	"post_show",
	"post_history",
	"post_archive",
	"note_export",
	"outbox_sync",
	"draft_check",
	"draft_preview",
	"carousel_check",
	"cover_render",
	"post_stats",
	// Reads a kept image to make a world; the post doesn't change.
	"world_from",
]);

/** Five text-only slides: a carousel `carousel set` would take on an open post. */
const SLIDES = ["hook", "point", "point", "point", "cta"].map((role) => ({
	role,
	title: "Walk before nine",
	layout: "text-only",
}));

/** Valid arguments for each operation that takes a post, given the files `files` names. */
const argumentsFor = (files: { script: string; audio: string; image: string; video: string }) =>
	({
		post_create: { post: SLUG },
		// The new post's slug is the archived one's, which is taken.
		post_fork: { from: SLUG, post: SLUG },
		world_offer: { post: SLUG, name: "daylight,dream" },
		world_pick: { post: SLUG, name: "dream" },
		script_set: { post: SLUG, file: files.script },
		script_approve: { post: SLUG },
		source_import: { post: SLUG, file: files.audio, origin: "mine", kind: "speech" },
		audio_voice: { post: SLUG },
		audio_music: { post: SLUG, under: true },
		audio_transcribe: { post: SLUG, force: false },
		beat_plan: { post: SLUG, byMoment: false, force: true },
		beat_set: { post: SLUG, beat: 0, prompt: "a green field" },
		image_generate: { post: SLUG, reroll: false },
		image_export: { post: SLUG, missing: false },
		image_import: { post: SLUG, beat: 0, file: files.image },
		image_crop: { post: SLUG, beat: 0, focus: "0,0.5" },
		attempt_pick: { post: SLUG, attempt: "0123456789ab" },
		attempt_reject: { post: SLUG, attempt: "0123456789ab" },
		clip_import: { post: SLUG, beat: 0, file: files.video, origin: "mine", hold: false },
		clip_animate: { post: SLUG, beat: 0, prompt: "slow push in", reroll: false },
		clip_remove: { post: SLUG, beat: 0 },
		caption_fix: { post: SLUG, word: 0, text: "Hello", drop: false },
		caption_break: { post: SLUG, afterWord: 0, join: false },
		draft_render: { post: SLUG, force: true },
		post_review: { post: SLUG, decision: "approve" },
		capcut_export: { post: SLUG, mute: false },
		copy_set: { post: SLUG, platform: "tiktok", cta: "Follow for more" },
		cover_render: {
			post: SLUG,
			platform: "tiktok",
			beat: 0,
			text: "Walk before nine",
			force: false,
		},
		carousel_set: { post: SLUG, slides: SLIDES },
		slide_set: { post: SLUG, slide: 1, title: "Walk after nine" },
		carousel_render: { post: SLUG, platform: "tiktok", force: false },
		carousel_review: { post: SLUG, platform: "tiktok", render: "r1", decision: "approve" },
		carousel_remove: { post: SLUG },
		post_finalize: { post: SLUG, file: files.video },
		post_publish: { post: SLUG, platform: "instagram", url: "https://instagram.com/p/x" },
		post_stats: { post: SLUG, platform: "instagram", views: 10 },
		post_archive: { post: SLUG },
	}) as Readonly<Record<string, Record<string, unknown>>>;

/** Writes the user's own files outside the posts folder. */
const userFiles = (dir: string) => {
	mkdirSync(dir, { recursive: true });
	const write = (name: string, bytes: Uint8Array | string = "x") => {
		writeFileSync(join(dir, name), bytes);
		return join(dir, name);
	};
	return {
		script: write("script.md"),
		audio: write("voice.m4a"),
		image: write("mine.png", fakePng("mine")),
		video: write("final.mp4"),
	};
};

describe("an archived post", () => {
	it("should refuse every command that changes it or spends on it, before anything happens", async () => {
		// GIVEN an approved post, up to date, that was archived
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, {
			...withDraft(),
			review: { decision: "approve", at: "2026-11-04T20:00:00.000Z", draftHash: "d1" },
			archivedAt: "2026-11-05T09:00:00.000Z",
		});
		const table = argumentsFor(userFiles(join(ctx.paths.data, "mine")));
		const before = (await Effect.runPromise(readPost(ctx, SLUG))).revision;
		const takesPost = operations.filter(
			(op) => op.params["post"] !== undefined && op.params["post"].optional !== true,
		);

		for (const op of takesPost.filter((op) => !ALLOWED.has(op.name))) {
			// WHEN each operation runs on it with valid arguments
			const input = table[op.name];
			expect(input, `${op.name} is missing from the table`).toBeDefined();
			const error = await runFailure(op.run(input ?? {}, ctx, MODE));

			// THEN it fails with conflict
			expect(error.code, op.name).toBe("conflict");
			// AND nothing was reserved, and post.json is unchanged
			expect(await Effect.runPromise(readLedger(ctx)), op.name).toEqual([]);
			expect((await Effect.runPromise(readPost(ctx, SLUG))).revision, op.name).toBe(before);
		}
	});

	it("should say it's archived when image generate is asked to spend on it", async () => {
		// GIVEN an archived post
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, { ...withDraft(), archivedAt: "2026-11-05T09:00:00.000Z" });

		// WHEN images are generated with --yes
		const error = await runFailure(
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
				MODE,
			),
		);

		// THEN it fails with conflict, saying the post is archived
		expect(error.code).toBe("conflict");
		expect(error.message).toContain("is archived");
	});
});

describe("a post with keys no field takes", () => {
	it("should refuse every command that changes it or spends on it, before anything happens", async () => {
		// GIVEN an approved post, up to date, whose brief got a misspelt key by hand
		const ctx = testContext();
		await seedUpToDate(ctx, SLUG, {
			...withDraft(),
			review: { decision: "approve", at: "2026-11-04T20:00:00.000Z", draftHash: "d1" },
		});
		handEdit(ctx, SLUG, (json) => ({ ...json, brief: { titles: "Morning" } }));
		const table = argumentsFor(userFiles(join(ctx.paths.data, "mine")));
		const before = (await Effect.runPromise(readPost(ctx, SLUG))).revision;
		const takesPost = operations.filter(
			(op) => op.params["post"] !== undefined && op.params["post"].optional !== true,
		);

		// Archiving and recording numbers write post.json, so they would drop the key too; creating
		// and forking make a new post, and fail on any existing one.
		const writesAnyway = new Set(["post_archive", "post_stats"]);
		const creates = new Set(["post_create", "post_fork"]);
		const changing = takesPost.filter(
			(op) => !creates.has(op.name) && (writesAnyway.has(op.name) || !ALLOWED.has(op.name)),
		);
		for (const op of changing) {
			// WHEN each operation runs on it with valid arguments
			const input = table[op.name];
			expect(input, `${op.name} is missing from the table`).toBeDefined();
			const error = await runFailure(op.run(input ?? {}, ctx, MODE));

			// THEN it fails, naming the key
			expect(error.code, op.name).toBe("failed");
			expect(error.message, op.name).toContain("brief.titles isn't a field");
			// AND nothing was reserved, and post.json still holds the key
			expect(await Effect.runPromise(readLedger(ctx)), op.name).toEqual([]);
			expect((await Effect.runPromise(readPost(ctx, SLUG))).revision, op.name).toBe(before);
			expect(readFileSync(join(postDir(ctx, SLUG), "post.json"), "utf8"), op.name).toContain(
				"titles",
			);
		}
	});
});
