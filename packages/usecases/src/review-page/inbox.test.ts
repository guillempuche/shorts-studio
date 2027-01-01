import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { postDir } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { scriptApprove } from "../operations/script.ts";
import { run } from "../test/fakes.ts";
import { approveAsIs, readyForImages, SAVED_SCRIPT, seedPost, withDraft } from "../test/posts.ts";
import { seedWorld, seedWorldPictures } from "../test/worlds.ts";
import { readInbox } from "./inbox.ts";
import { readPostView } from "./view.ts";

const DAY = "2026-12-11";

describe("readInbox", () => {
	it("should list a day's waiting script and waiting draft, and nothing of a post with neither", async () => {
		// GIVEN three posts: one with a script to approve, one with a draft to review, one done with both
		const ctx = testContext();
		await seedPost(ctx, `${DAY}-script`, { script: { file: "script.md", hash: "s" } });
		writeFileSync(join(postDir(ctx, `${DAY}-script`), "script.md"), "The story.\n");
		await seedPost(ctx, `${DAY}-draft`, withDraft("d1"));
		await approveAsIs(ctx, `${DAY}-draft`);
		await seedPost(ctx, `${DAY}-quiet`, {});

		// WHEN the page reads its inbox
		const inbox = await run(readInbox(ctx, [`${DAY}-script`, `${DAY}-draft`, `${DAY}-quiet`]));

		// THEN exactly the script and the draft are listed, each with its post
		expect(inbox.entries.map((e) => [e.kind, e.post])).toEqual([
			["script", `${DAY}-script`],
			["draft", `${DAY}-draft`],
		]);
		expect(inbox.entries[0]).toMatchObject({ text: "The story.\n" });
		expect(inbox.problems).toEqual([]);
	});

	it("should say when a waiting draft plays someone else's sound, and keep its version", async () => {
		// GIVEN two drafts to review: one over a saved reel's sound, one over the user's own
		const ctx = testContext();
		const { audio, ...rest } = withDraft("d1");
		if (audio === undefined) throw new Error("withDraft has audio");
		const reel = { ...rest, audio: { ...audio, origin: "others" as const } };
		await seedPost(ctx, `${DAY}-reel`, reel);
		await seedPost(ctx, `${DAY}-own`, withDraft("d1"));

		// WHEN the page reads its inbox
		const inbox = await run(readInbox(ctx, [`${DAY}-reel`, `${DAY}-own`]));

		// THEN only the first warns, and its version is still its draft's hash
		const drafts = inbox.entries.filter((entry) => entry.kind === "draft");
		expect(drafts.map((entry) => entry.soundWarning !== undefined)).toEqual([true, false]);
		expect(drafts.map((entry) => entry.version)).toEqual(["d1", "d1"]);
	});

	it("should name a post it can't read rather than leave it out", async () => {
		// WHEN the inbox is read for a post that doesn't exist
		const inbox = await run(readInbox(testContext(), ["2026-12-11-missing"]));

		// THEN it's named among the problems
		expect(inbox.problems.map((p) => p.post)).toEqual(["2026-12-11-missing"]);
	});
});

describe("a script to approve again", () => {
	/** A post in daylight, its script approved, whose world then gets a picture. */
	const changedSince = async (fields: Parameters<typeof seedPost>[2]) => {
		const ctx = testContext();
		const slug = `${DAY}-again`;
		seedWorld(ctx, "daylight", { style: "soft daylight" });
		await seedPost(ctx, slug, { script: SAVED_SCRIPT, ...fields, world: "daylight" });
		await run(scriptApprove.run({ post: slug }, ctx, { dryRun: false, confirmed: true }));
		const before = await run(readPostView(ctx, slug));
		const [hash] = seedWorldPictures(ctx, "daylight", "window");
		return { ctx, slug, before, hash: hash as string };
	};

	it("should wait among a post's decisions while its images need it", async () => {
		// GIVEN an approved post with no images yet
		const { ctx, slug, before, hash } = await changedSince(readyForImages());

		// WHEN its world has a new picture
		const inbox = await run(readInbox(ctx, [slug]));
		const view = await run(readPostView(ctx, slug));

		// THEN the script waits, with what changed and the picture to look at
		expect(before.entries).toEqual([]);
		expect(inbox.entries).toEqual([
			expect.objectContaining({
				kind: "script",
				again: { changed: [{ kind: "world", name: "daylight" }], remakes: [] },
				pictures: [{ kind: "world", name: "daylight", pictures: [hash] }],
			}),
		]);
		// AND the post's card has it there only
		expect(view.entries).toEqual(inbox.entries);
		expect(view.again).toBeUndefined();
	});

	it("should stay apart from what waits while a draft is reviewed, so nothing counts it", async () => {
		// GIVEN an approved post whose draft waits for review
		const { ctx, slug } = await changedSince(withDraft());

		// WHEN its world has a new picture
		const inbox = await run(readInbox(ctx, [slug]));
		const view = await run(readPostView(ctx, slug));

		// THEN only the draft waits, and the card offers the script beside it
		expect(inbox.entries.map((entry) => entry.kind)).toEqual(["draft"]);
		expect(view.entries.map((entry) => entry.kind)).toEqual(["draft"]);
		expect(view.again).toMatchObject({ kind: "script", post: slug });
	});

	it("should say why it can't be approved when its file was edited since it was saved", async () => {
		// GIVEN a script to approve again, whose file was then edited by hand
		const { ctx, slug } = await changedSince(readyForImages());
		writeFileSync(join(postDir(ctx, slug), "script.md"), "Another story.\n");

		// WHEN the page lists it
		const [entry] = (await run(readInbox(ctx, [slug]))).entries;

		// THEN it shows the file's text, and says to save it before approving
		expect(entry).toMatchObject({ kind: "script", text: "Another story.\n" });
		expect(entry).toHaveProperty("problem", expect.stringContaining("save it again"));
	});

	it("should still list a waiting draft when the script's file is gone", async () => {
		// GIVEN a waiting draft whose approved script has a changed picture, and no file any more
		const { ctx, slug } = await changedSince(withDraft());
		rmSync(join(postDir(ctx, slug), "script.md"));

		// WHEN the page reads the post
		const inbox = await run(readInbox(ctx, [slug]));
		const view = await run(readPostView(ctx, slug));

		// THEN the draft waits as before, and the script says what's wrong with it
		expect(inbox.entries.map((entry) => entry.kind)).toEqual(["draft"]);
		expect(inbox.problems).toEqual([]);
		expect(view.again?.problem).toContain("can't be read");
	});
});
