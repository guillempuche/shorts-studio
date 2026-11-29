import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { takeLock } from "./files.ts";
import { createPost, postDir, readPost, updatePost } from "./post-store.ts";
import { testContext } from "./test/context.ts";
import { failurePastLockWait } from "./test/lock.ts";
import { seedPost } from "./test/posts.ts";

const SLUG = "2026-11-04-store";

describe("updatePost", () => {
	it("should add one to the revision on every update", async () => {
		// GIVEN a new post, at revision 1
		const ctx = testContext();
		await Effect.runPromise(createPost(ctx, { slug: SLUG, createdAt: "x" }));

		// WHEN it is updated twice
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (p) => Effect.succeed({ ...p, aiGenerated: true })),
		);
		const post = await Effect.runPromise(updatePost(ctx, SLUG, "test", (p) => Effect.succeed(p)));

		// THEN its revision counts the writes
		expect(post.revision).toBe(3);
		// AND the file holds the latest change
		expect((await Effect.runPromise(readPost(ctx, SLUG))).aiGenerated).toBe(true);
	});

	it("should name the command holding a busy post, and the lock file to delete if it's left over", async () => {
		// GIVEN a post whose lock another command holds
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const lockFile = join(postDir(ctx, SLUG), "post.json.lock");
		const held = await Effect.runPromise(takeLock(lockFile, "image generate"));

		// WHEN a command updates the post and the lock stays busy past the wait
		const error = await failurePastLockWait(
			updatePost(ctx, SLUG, "beat set", (p) => Effect.succeed(p)),
		);
		held.release();

		// THEN it is a conflict naming the holding command, its process and the lock file
		expect(error.code).toBe("conflict");
		expect(error.message).toContain('"image generate"');
		expect(error.message).toContain(`pid ${process.pid}`);
		expect(error.message).toContain(lockFile);
		// AND the fix says which file to delete if that process isn't shorts-studio
		expect(error.fix).toContain(
			`If process ${process.pid} isn't shorts-studio, the lock was left behind: delete ${lockFile}, then run this again.`,
		);
	});

	it("should keep a post's lock taken on another machine busy, naming that machine", async () => {
		// GIVEN a post folder synced from another machine, with a lock taken there by a process
		// number that no process on this machine has
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const lockFile = join(postDir(ctx, SLUG), "post.json.lock");
		writeFileSync(
			lockFile,
			JSON.stringify({
				pid: 2 ** 22 + 7,
				command: "draft render",
				since: new Date().toISOString(),
				host: "other-machine",
				machine: "id-of-other-machine",
			}),
		);

		// WHEN a command updates the post here and the wait runs out
		const error = await failurePastLockWait(
			updatePost(ctx, SLUG, "beat set", (p) => Effect.succeed(p)),
		);

		// THEN the lock isn't judged by a process on this machine: it's a conflict naming the host
		expect(error.code).toBe("conflict");
		expect(error.message).toContain("other-machine");
		// AND the fix says to delete the file if nothing runs there any more
		expect(error.fix).toContain(`If nothing runs on other-machine any more`);
		expect(error.fix).toContain(lockFile);
	});

	it("should judge a lock this machine took by its process, even after the machine's name changed", async () => {
		// GIVEN a post whose lock this machine took under an older host name, by a process that ended
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		writeFileSync(
			join(postDir(ctx, SLUG), "post.json.lock"),
			JSON.stringify({
				pid: 2 ** 22 + 7,
				command: "draft render",
				since: new Date().toISOString(),
				host: "old-network-name.local",
				machine: ctx.machineId(),
			}),
		);

		// WHEN a command updates the post
		const post = await Effect.runPromise(
			updatePost(ctx, SLUG, "beat set", (p) => Effect.succeed(p)),
		);

		// THEN the left-over lock is taken over, as before host names were recorded
		expect(post.revision).toBeGreaterThan(1);
	});

	it("should judge a lock with this machine's name by its process, even when its machine id is another", async () => {
		// GIVEN a post whose lock this machine took before its cache folder was emptied (a new
		// machine id since), by a process that ended
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		writeFileSync(
			join(postDir(ctx, SLUG), "post.json.lock"),
			JSON.stringify({
				pid: 2 ** 22 + 7,
				command: "reserve",
				since: new Date().toISOString(),
				host: hostname(),
				machine: "id-before-the-cache-was-emptied",
			}),
		);

		// WHEN a command updates the post
		const post = await Effect.runPromise(
			updatePost(ctx, SLUG, "beat set", (p) => Effect.succeed(p)),
		);

		// THEN the left-over lock is taken over
		expect(post.revision).toBeGreaterThan(1);
	});

	it("should take a post's lock whose process number went to a program started after it", async () => {
		// GIVEN a post whose lock was taken ten minutes ago by a process number that a program
		// started a minute ago now has
		const ctx = testContext({ processStartedAt: async () => new Date(Date.now() - 60_000) });
		await seedPost(ctx, SLUG);
		writeFileSync(
			join(postDir(ctx, SLUG), "post.json.lock"),
			JSON.stringify({
				pid: process.pid,
				command: "image generate",
				since: new Date(Date.now() - 10 * 60_000).toISOString(),
			}),
		);

		// WHEN a command updates the post
		const post = await Effect.runPromise(
			updatePost(ctx, SLUG, "beat set", (p) => Effect.succeed({ ...p, aiGenerated: true })),
		);

		// THEN the update goes through
		expect(post.aiGenerated).toBe(true);
	});
});

describe("readPost", () => {
	it("should name every invalid field of a hand-edited post.json", async () => {
		// GIVEN a post.json edited by hand with two wrong fields
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		writeFileSync(
			join(postDir(ctx, SLUG), "post.json"),
			JSON.stringify({ manifestVersion: 1, slug: 5, createdAt: "x", revision: "two" }),
		);

		// WHEN it is read
		const error = await Effect.runPromise(Effect.flip(readPost(ctx, SLUG)));

		// THEN the error points at both fields
		expect(error.message).toContain('["slug"]');
		expect(error.message).toContain('["revision"]');
		// AND says how to recover, without pointing at text above the fix
		expect(error.fix).toContain("hand edit");
		expect(error.fix).toContain("named in the message");
		expect(error.fix).not.toContain("named above");
		// AND the step is the user's
		expect(error.nextSteps[0]?.by).toBe("user");
	});

	it("should tell a post.json that isn't JSON from one with bad fields", async () => {
		// GIVEN a post.json cut off half-way
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		writeFileSync(join(postDir(ctx, SLUG), "post.json"), '{"manifestVersion": 1, "slug":');

		// WHEN it is read
		const error = await Effect.runPromise(Effect.flip(readPost(ctx, SLUG)));

		// THEN it says the file isn't JSON
		expect(error.message).toContain("isn't JSON");
		// AND the fix says to restore it or move the folder, naming no fields
		expect(error.fix).toContain("restore it");
		expect(error.fix).toContain("move the post's folder out of");
		expect(error.fix).not.toContain("fields");
		// AND the step is the user's
		expect(error.nextSteps[0]?.by).toBe("user");
	});

	it("should refuse a slug that isn't lowercase words and dashes", async () => {
		// GIVEN a context
		const ctx = testContext();

		// WHEN a post with spaces in its slug is read
		const error = await Effect.runPromise(Effect.flip(readPost(ctx, "My Post")));

		// THEN it is a usage error
		expect(error.code).toBe("usage");
	});

	it("should say how to list posts when the post doesn't exist", async () => {
		// GIVEN no posts
		const ctx = testContext();

		// WHEN a post is read
		const error = await Effect.runPromise(Effect.flip(readPost(ctx, SLUG)));

		// THEN it is not found, and the fix lists the posts
		expect(error.code).toBe("not-found");
		expect(error.fix).toContain("post list");
		// AND its one step is the agent's post_list
		expect(error.nextSteps).toEqual([
			{ by: "agent", cli: "post list", tool: "post_list", args: {} },
		]);
	});

	it("should name the post meant when it's the slug given with a date in front", async () => {
		// GIVEN one post made as "ax-test", which got today's date in front
		const ctx = testContext();
		await seedPost(ctx, "2026-11-08-ax-test");
		await seedPost(ctx, "2026-11-08-other");

		// WHEN it is read without its date
		const error = await Effect.runPromise(Effect.flip(readPost(ctx, "ax-test")));

		// THEN it is not found, and the fix names the dated post
		expect(error.code).toBe("not-found");
		expect(error.fix).toContain("post show --post 2026-11-08-ax-test");
		// AND its one step shows that post
		expect(error.nextSteps).toEqual([
			{
				by: "agent",
				cli: "post show --post 2026-11-08-ax-test",
				tool: "post_show",
				args: { post: "2026-11-08-ax-test" },
			},
		]);
	});

	it("should name every post from several days, newest first, with a step each", async () => {
		// GIVEN two posts named "ax-test" on different days
		const ctx = testContext();
		await seedPost(ctx, "2026-11-07-ax-test");
		await seedPost(ctx, "2026-11-08-ax-test");

		// WHEN it is read without a date
		const error = await Effect.runPromise(Effect.flip(readPost(ctx, "ax-test")));

		// THEN the fix names both, newest first
		expect(error.code).toBe("not-found");
		expect(error.fix).toContain("2026-11-08-ax-test, 2026-11-07-ax-test");
		// AND there's a post_show step for each, the second one in place of the first
		expect(error.nextSteps.map((step) => [step.tool, step.args?.["post"], step.or])).toEqual([
			["post_show", "2026-11-08-ax-test", undefined],
			["post_show", "2026-11-07-ax-test", true],
		]);
	});
});

describe("createPost", () => {
	it("should refuse to replace a post that already exists", async () => {
		// GIVEN a post with a title
		const ctx = testContext();
		await seedPost(ctx, SLUG, { brief: { title: "Kept" } });

		// WHEN a post with the same slug is created
		const error = await Effect.runPromise(
			Effect.flip(createPost(ctx, { slug: SLUG, createdAt: "y" })),
		);

		// THEN it is a conflict
		expect(error.code).toBe("conflict");
		// AND the first post is untouched
		expect((await Effect.runPromise(readPost(ctx, SLUG))).brief?.title).toBe("Kept");
	});
});

describe("a copied post folder", () => {
	it("should refuse to change the copy, leaving the original untouched, and still read both", async () => {
		// GIVEN a post, and a copy of its folder under another name
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const copy = "2026-11-04-copy";
		cpSync(postDir(ctx, SLUG), postDir(ctx, copy), { recursive: true });
		const original = readFileSync(join(postDir(ctx, SLUG), "post.json"), "utf8");

		// WHEN a command updates the copy
		const error = await Effect.runPromise(
			Effect.flip(
				updatePost(ctx, copy, "test", (p) => Effect.succeed({ ...p, aiGenerated: true })),
			),
		);

		// THEN it says the file and its folder disagree, and how to fix it
		expect(error.message).toContain(`"${SLUG}"`);
		expect(error.fix).toContain(`"slug" to "${copy}"`);
		// AND the original post wasn't written
		expect(readFileSync(join(postDir(ctx, SLUG), "post.json"), "utf8")).toBe(original);
		// AND reading still works, so listing posts doesn't fail over one copied folder
		expect((await Effect.runPromise(readPost(ctx, copy))).slug).toBe(SLUG);
	});
});
