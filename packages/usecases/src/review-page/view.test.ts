import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { postDir } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { imageExport } from "../operations/image-export.ts";
import { fakeBrands } from "../test/brands.ts";
import { fakePorts, run } from "../test/fakes.ts";
import { approveAsIs, readyForImages, seedPost, withDraft } from "../test/posts.ts";
import { readPostView } from "./view.ts";

describe("readPostView", () => {
	it("should judge a post by its own brand profile, not the page's", async () => {
		// GIVEN a post made for north, whose profile file was removed since
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a", { brand: "north" });

		// WHEN the review page reads it
		const view = await run(
			readPostView(ctx, "2026-11-04-a"),
			fakePorts({ brands: fakeBrands({}) }),
		);

		// THEN its next step is restoring north's file, as post show says
		expect(view.next).toMatch(/brands[\\/]north[\\/]brand\.json/);
	});

	it("should leave a post without a brand on brand.json", async () => {
		// GIVEN a post made without --brand
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a");

		// WHEN the review page reads it
		const view = await run(readPostView(ctx, "2026-11-04-a"));

		// THEN its next step is the post's own, with nothing about a brand
		expect(view.next).not.toContain("brand");
	});

	it("should list both a post's script to approve and its draft to review, in one view", async () => {
		// GIVEN a post with a draft whose script was edited since, so it waits for approval again
		const ctx = testContext();
		const draft = withDraft("d1");
		await seedPost(ctx, "2026-11-04-a", { ...draft, script: { file: "script.md", hash: "s2" } });
		writeFileSync(join(postDir(ctx, "2026-11-04-a"), "script.md"), "The story, edited.\n");

		// WHEN the review page reads it
		const view = await run(readPostView(ctx, "2026-11-04-a"));

		// THEN its card lists the script to approve and the draft to review, script first
		expect(view.entries.map((entry) => entry.kind)).toEqual(["script", "draft"]);
		expect(view.draft?.hash).toBe("d1");
	});

	it("should lay out the board from the beats the draft showed, with their prompts and pictures", async () => {
		// GIVEN a post whose draft recorded its two beats, with a picture on each
		const ctx = testContext();
		const fields = withDraft("d1");
		await seedPost(ctx, "2026-11-04-a", {
			...fields,
			...(fields.draft === undefined
				? {}
				: {
						draft: {
							...fields.draft,
							beats: [
								{ beat: 0, firstFrame: 0, lastFrame: 59, text: "one" },
								{ beat: 1, firstFrame: 60, lastFrame: 119, text: "two" },
							],
						},
					}),
		});
		await approveAsIs(ctx, "2026-11-04-a");

		// WHEN the review page reads it
		const view = await run(readPostView(ctx, "2026-11-04-a"));

		// THEN each beat has its frames in the draft, its prompt and its picture's hash
		expect(view.board).toMatchObject([
			{ beat: 0, text: "one", frames: { first: 0, last: 59 }, prompt: "a door", picture: "i0" },
			{ beat: 1, text: "two", frames: { first: 60, last: 119 }, prompt: "a sky", picture: "i1" },
		]);
		expect(view.entries.map((entry) => entry.kind)).toEqual(["draft"]);
	});

	it("should lay out the board from the post's beats before there's a draft", async () => {
		// GIVEN a post with beats and prompts, and no draft
		const ctx = testContext();
		const { draft: _draft, ...fields } = withDraft("d1");
		await seedPost(ctx, "2026-11-04-a", fields);

		// WHEN the review page reads it
		const view = await run(readPostView(ctx, "2026-11-04-a"));

		// THEN the board lists them without frames
		expect(view.board.map((beat) => [beat.beat, beat.frames])).toEqual([
			[0, undefined],
			[1, undefined],
		]);
	});

	it("should offer each beat's Midjourney line only on a post exported for Midjourney", async () => {
		// GIVEN two approved posts, one of them exported for Midjourney
		const ctx = testContext();
		for (const slug of ["2026-12-14-a", "2026-12-14-b"])
			await seedPost(ctx, slug, readyForImages());
		await run(
			imageExport.run(
				{ post: "2026-12-14-a", for: undefined, beat: undefined, missing: false },
				ctx,
				{
					dryRun: false,
					confirmed: true,
				},
			),
		);

		// WHEN the review page reads both
		const exported = await run(readPostView(ctx, "2026-12-14-a"));
		const other = await run(readPostView(ctx, "2026-12-14-b"));

		// THEN the exported post's beats carry their lines, and the other's carry none
		expect(exported.board.map((beat) => beat.midjourney)).toEqual([
			"a red door. --ar 9:16 --v 9",
			"a blue sky. --ar 9:16 --v 9",
		]);
		expect(other.board.some((beat) => beat.midjourney !== undefined)).toBe(false);
	});
});
