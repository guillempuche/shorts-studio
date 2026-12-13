import { describe, expect, it } from "vitest";
import type { Carousel } from "./manifest/carousel.ts";
import { type OutboxContents, outboxOf } from "./outbox.ts";
import type { Post } from "./post.ts";

const post = (fields: Partial<Post> = {}): Post => ({
	manifestVersion: 1,
	slug: "2026-12-06-walk",
	createdAt: "2026-12-06T09:00:00.000Z",
	revision: 1,
	...fields,
});

const draft = (hash = "d1") =>
	({
		file: "draft.mp4",
		hash,
		inputHash: "x",
		rendererVersion: 1,
		durationSec: 4,
	}) as NonNullable<Post["draft"]>;

const reviewed = (decision: "approve" | "fix" | "reject", draftHash = "d1") => ({
	decision,
	at: "2026-12-06T20:00:00.000Z",
	draftHash,
});

const final = (file = "final.mp4") => ({ file, hash: "f1", at: "2026-12-07T09:00:00.000Z" });

const carousel: Carousel = {
	platforms: ["tiktok"],
	slides: [],
	tiktok: {
		render: {
			id: "r1",
			width: 1080,
			height: 1920,
			inputHash: "c",
			look: "l",
			slides: [
				{ file: "carousel/tiktok/slide-01.png", hash: "s1" },
				{ file: "carousel/tiktok/slide-02.png", hash: "s2" },
			],
			at: "2026-12-06T10:00:00.000Z",
		},
	},
};

const names = (contents: OutboxContents) => ({
	review: contents.review.map(({ name }) => name),
	ready: contents.ready.map(({ name }) => name),
});

describe("outboxOf", () => {
	it("should hold nothing before there's a draft", () => {
		// GIVEN a post with copy and no draft
		// WHEN its outbox is worked out
		// THEN both folders are empty: copy goes with something to post, never alone
		expect(outboxOf(post({ copy: { tiktok: { description: "Hi" } } }), [])).toEqual({
			review: [],
			ready: [],
		});
	});

	it("should put a draft waiting for review in review/, as its own file", () => {
		// GIVEN a post with a draft and no review of it
		const contents = outboxOf(post({ draft: draft() }), []);

		// THEN review/ holds draft.mp4, copied from the post's draft by its hash
		expect(contents.review).toEqual([
			{ name: "draft.mp4", source: { file: "draft.mp4", hash: "d1" } },
		]);
		expect(contents.ready).toEqual([]);
	});

	it("should take the draft out of review/ once it's reviewed, whatever the decision", () => {
		// GIVEN the same draft asked to be fixed, and rejected
		for (const decision of ["fix", "reject"] as const) {
			// WHEN its outbox is worked out
			const contents = outboxOf(post({ draft: draft(), review: reviewed(decision) }), []);

			// THEN nothing is waiting, and nothing is ready
			expect(names(contents), decision).toEqual({ review: [], ready: [] });
		}
	});

	it("should put an approved draft in ready/ as video.mp4, with its copy and covers", () => {
		// GIVEN an approved draft with copy and a TikTok cover
		const contents = outboxOf(
			post({
				draft: draft(),
				review: reviewed("approve"),
				copy: { tiktok: { description: "Walk before nine", hashtags: ["walk"] } },
				covers: {
					tiktok: {
						file: "covers/tiktok.png",
						hash: "cv",
						hook: "Walk",
						hookFrom: "text",
						picture: { kind: "image", beat: 0, sourceHash: "i" },
						layout: "cover-hook",
						look: "l",
						at: "2026-12-06T21:00:00.000Z",
					},
				},
			}),
			[],
		);

		// THEN ready/ holds the video, the copy as text and the cover
		expect(contents.ready).toEqual([
			{ name: "video.mp4", source: { file: "draft.mp4", hash: "d1" } },
			{ name: "copy.md", source: { text: expect.stringContaining("Walk before nine") } },
			{ name: "cover-tiktok.png", source: { file: "covers/tiktok.png", hash: "cv" } },
		]);
		expect(contents.review).toEqual([]);
	});

	it("should offer the final video in place of the draft, by its own extension in lowercase", () => {
		// GIVEN an approved post whose final video is a .MOV
		const contents = outboxOf(
			post({ draft: draft(), review: reviewed("approve"), final: final("final.MOV") }),
			[],
		);

		// THEN ready/ holds it as video.mov, and no draft
		expect(contents.ready).toEqual([
			{ name: "video.mov", source: { file: "final.MOV", hash: "f1" } },
		]);
	});

	it("should keep the final ready while a newer draft waits for review", () => {
		// GIVEN a finalized post rendered again since
		const contents = outboxOf(
			post({ draft: draft("d2"), review: reviewed("approve", "d1"), final: final() }),
			[],
		);

		// THEN the new draft waits in review/, and the final stays ready
		expect(names(contents)).toEqual({ review: ["draft.mp4"], ready: ["video.mp4"] });
		expect(contents.ready[0]?.source).toEqual({ file: "final.mp4", hash: "f1" });
	});

	it("should take an approved draft out of ready/ once a new draft replaces it", () => {
		// GIVEN an approval of draft d1, and a new draft d2 with no final
		const contents = outboxOf(post({ draft: draft("d2"), review: reviewed("approve", "d1") }), []);

		// THEN only the new draft is there, waiting for review
		expect(names(contents)).toEqual({ review: ["draft.mp4"], ready: [] });
	});

	it("should put an approved carousel's slides in ready/, even for a post with no video", () => {
		// GIVEN a carousel-only post whose TikTok slides are approved, with copy
		const contents = outboxOf(post({ carousel, copy: { tiktok: { description: "Hi" } } }), [
			"tiktok",
		]);

		// THEN ready/ holds each slide by its number, then the copy
		expect(names(contents)).toEqual({
			review: [],
			ready: ["carousel-tiktok/slide-01.png", "carousel-tiktok/slide-02.png", "copy.md"],
		});
		expect(contents.ready[0]?.source).toEqual({ file: "carousel/tiktok/slide-01.png", hash: "s1" });
	});

	it("should leave out a carousel whose slides aren't approved", () => {
		// GIVEN the same carousel, not approved
		// THEN nothing is ready
		expect(outboxOf(post({ carousel }), []).ready).toEqual([]);
	});

	it("should hold nothing once the post is archived", () => {
		// GIVEN an archived post with a draft waiting and a final ready
		const archived = post({
			draft: draft("d2"),
			review: reviewed("approve", "d1"),
			final: final(),
			archivedAt: "2026-12-08T09:00:00.000Z",
		});

		// THEN both folders are empty
		expect(outboxOf(archived, ["tiktok"])).toEqual({ review: [], ready: [] });
	});
});
