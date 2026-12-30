import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { postDir } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { run } from "../test/fakes.ts";
import { approveAsIs, seedPost, withDraft } from "../test/posts.ts";
import { readInbox } from "./inbox.ts";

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
