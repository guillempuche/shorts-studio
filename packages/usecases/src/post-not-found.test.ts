// What a post not found suggests, against the real operations: each step can be taken as written,
// and a command that writes changes nothing. The store's own tests are in the manifest.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { postDir, readPost, withPostNames } from "@shorts-studio/manifest";
import { seedPost, testContext } from "@shorts-studio/manifest/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { postArchive } from "./operations/lifecycle.ts";
import { runFailure } from "./test/fakes.ts";
import { expectValidStep } from "./test/steps.ts";

describe("a post not found", () => {
	it("should suggest the post meant when its name is written as people say it", async () => {
		// GIVEN a post called grandmas-bakery, and another
		const ctx = testContext();
		await seedPost(ctx, "2026-11-08-grandmas-bakery");
		await seedPost(ctx, "2026-11-08-other");

		// WHEN it's read by its name with capitals, spaces, signs, accents or a typo
		for (const name of [
			"Grandmas Bakery",
			"grandma bakery",
			"Grandma’s Bakery!",
			"grandma's_bakery",
			" Grandmás  Bakery ",
			"2026-11-08 Grandmas Bakery",
		]) {
			const error = await Effect.runPromise(Effect.flip(readPost(ctx, name)));

			// THEN it's not found under what was written, and the first step shows the post, as a guess
			expect(error.code, name).toBe("not-found");
			expect(error.message, name).toContain(`"${name}"`);
			expect(error.nextSteps, name).toMatchObject([
				{ tool: "post_show", args: { post: "2026-11-08-grandmas-bakery" } },
				{ tool: "post_list", or: true },
			]);
			expect(error.nextSteps[0]?.note, name).toContain("guess");
			for (const step of error.nextSteps) expectValidStep(step, name);
		}
	});

	it("should suggest the post whose name is closest to a misspelt one, as a guess to check", async () => {
		// GIVEN a post called grandmas-bakery, and another
		const ctx = testContext();
		await seedPost(ctx, "2026-11-08-grandmas-bakery");
		await seedPost(ctx, "2026-11-08-other");

		// WHEN it's read misspelt, without its date
		const error = await Effect.runPromise(Effect.flip(readPost(ctx, "grandmas-bakrey")));

		// THEN it's not found, and the fix asks whether that post was meant
		expect(error.code).toBe("not-found");
		expect(error.fix).toContain("Did you mean 2026-11-08-grandmas-bakery?");
		// AND the first step shows it, saying it's a guess, with the list as the other choice
		expect(error.nextSteps).toMatchObject([
			{ tool: "post_show", args: { post: "2026-11-08-grandmas-bakery" } },
			{ tool: "post_list", or: true },
		]);
		expect(error.nextSteps[0]?.note).toContain("guess");
		for (const step of error.nextSteps) expectValidStep(step, "a misspelt post");
	});

	it("should change nothing when a misspelt name is given to a command that writes", async () => {
		// GIVEN a post called grandmas-bakery
		const ctx = testContext();
		await seedPost(ctx, "2026-11-08-grandmas-bakery");
		const file = join(postDir(ctx, "2026-11-08-grandmas-bakery"), "post.json");
		const before = readFileSync(file, "utf8");

		// WHEN it's archived under a misspelt name, with and without its date, and as people say it
		for (const post of ["grandmas-bakrey", "2026-11-08-grandmas-bakrey", "Grandmas Bakery"]) {
			const error = await runFailure(
				withPostNames(postArchive).run({ post }, ctx, { dryRun: false, confirmed: true }),
			);

			// THEN it's not found, and the step only shows the post meant
			expect(error.code).toBe("not-found");
			expect(error.nextSteps[0]?.tool).toBe("post_show");
		}
		// AND the post is as it was
		expect(readFileSync(file, "utf8")).toBe(before);
	});
});
