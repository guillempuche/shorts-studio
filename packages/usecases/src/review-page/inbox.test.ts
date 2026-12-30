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

	it("should name a post it can't read rather than leave it out", async () => {
		// WHEN the inbox is read for a post that doesn't exist
		const inbox = await run(readInbox(testContext(), ["2026-12-11-missing"]));

		// THEN it's named among the problems
		expect(inbox.problems.map((p) => p.post)).toEqual(["2026-12-11-missing"]);
	});
});
