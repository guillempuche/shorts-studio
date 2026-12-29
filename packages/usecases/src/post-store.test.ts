import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { takeLock } from "@shorts-studio/kernel";
import { failurePastLockWait } from "@shorts-studio/kernel/test";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { postArchive } from "./operations/lifecycle.ts";
import { withPostNames } from "./post-names.ts";
import {
	createPost,
	minePath,
	postDir,
	readPost,
	readPosts,
	refuseArchived,
	unknownKeysOf,
	updatePost,
} from "./post-store.ts";
import { testContext } from "./test/context.ts";
import { runFailure } from "./test/fakes.ts";
import { handEdit, seedPost } from "./test/posts.ts";
import { expectValidStep } from "./test/steps.ts";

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

	it("should only point at the list when the name given has nothing a slug can hold", async () => {
		// GIVEN a post
		const ctx = testContext();
		await seedPost(ctx, SLUG);

		// WHEN a post is read by signs alone, nothing, or letters no post name has
		for (const name of ["", "  ", "?!", "日本語", "..", "-"]) {
			const error = await Effect.runPromise(Effect.flip(readPost(ctx, name)));

			// THEN it's not found, with the list as the only step
			expect(error.code, name).toBe("not-found");
			expect(
				error.nextSteps.map((step) => step.tool),
				name,
			).toEqual(["post_list"]);
		}
	});

	it("should never read a post outside the posts folder", async () => {
		// GIVEN a post.json beside the posts folder, that a path could reach
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const outside = join(minePath(ctx), "..", "secret");
		mkdirSync(outside, { recursive: true });
		copyFileSync(join(postDir(ctx, SLUG), "post.json"), join(outside, "post.json"));

		// WHEN it's read, or changed, by its path
		for (const path of ["../secret", outside, `${SLUG}/../../secret`]) {
			const read = await Effect.runPromise(Effect.flip(readPost(ctx, path)));
			const changed = await Effect.runPromise(
				Effect.flip(updatePost(ctx, path, "test", (post) => Effect.succeed(post))),
			);

			// THEN neither finds a post, and no step names one outside
			for (const error of [read, changed]) {
				expect(error.code, path).toBe("not-found");
				for (const step of error.nextSteps) {
					expect([undefined, SLUG], path).toContain(step.args?.["post"]);
				}
			}
		}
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

	it("should put the post from the nearest day first when the name given has a date", async () => {
		// GIVEN posts called morning-walk from three days
		const ctx = testContext();
		await seedPost(ctx, "2026-02-01-morning-walk");
		await seedPost(ctx, "2026-11-30-morning-walk");
		await seedPost(ctx, "2027-06-01-morning-walk");

		// WHEN one is read a day off, across the end of a month, and another with a typo in its name
		const dayOff = await Effect.runPromise(Effect.flip(readPost(ctx, "2026-12-01-morning-walk")));
		const misspelt = await Effect.runPromise(Effect.flip(readPost(ctx, "2026-02-01-mornign-walk")));

		// THEN each names the nearest day's post first, by days and not by spelling
		expect(dayOff.nextSteps.map((step) => step.args?.["post"])).toEqual([
			"2026-11-30-morning-walk",
			"2027-06-01-morning-walk",
			"2026-02-01-morning-walk",
			undefined,
		]);
		expect(misspelt.nextSteps[0]?.args).toEqual({ post: "2026-02-01-morning-walk" });
	});

	it("should suggest every name equally close, up to three", async () => {
		// GIVEN a numbered series with one number missing
		const ctx = testContext();
		for (const n of [1, 2, 4, 5]) await seedPost(ctx, `2026-11-0${n}-tip-${n}`);

		// WHEN the missing one is read
		const error = await Effect.runPromise(Effect.flip(readPost(ctx, "tip-3")));

		// THEN the three newest are suggested, since no name is closer than another, then the list
		expect(error.nextSteps.map((step) => step.args?.["post"])).toEqual([
			"2026-11-05-tip-5",
			"2026-11-04-tip-4",
			"2026-11-02-tip-2",
			undefined,
		]);
	});

	it("should suggest every post with the closest name when no date was given", async () => {
		// GIVEN two posts called ax-test
		const ctx = testContext();
		await seedPost(ctx, "2026-11-07-ax-test");
		await seedPost(ctx, "2026-11-08-ax-test");

		// WHEN the name is read misspelt
		const error = await Effect.runPromise(Effect.flip(readPost(ctx, "ax-tets")));

		// THEN both are named, newest first, then the list
		expect(error.fix).toContain("2026-11-08-ax-test, 2026-11-07-ax-test");
		expect(error.nextSteps.map((step) => [step.args?.["post"], step.or])).toEqual([
			["2026-11-08-ax-test", undefined],
			["2026-11-07-ax-test", true],
			[undefined, true],
		]);
	});

	it("should not take two posts for alike because of their dates", async () => {
		// GIVEN a post from the day named, with another name
		const ctx = testContext();
		await seedPost(ctx, "2026-11-08-cat");

		// WHEN a post that isn't there is read
		const error = await Effect.runPromise(Effect.flip(readPost(ctx, "2026-11-08-dog")));

		// THEN it's pointed at the list, with no guess
		expect(error.fix).not.toContain("Did you mean");
		expect(error.nextSteps.map((step) => step.tool)).toEqual(["post_list"]);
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

describe("createPost", () => {
	it("should say what a new post's name may hold when it's given one it can't have", async () => {
		// GIVEN a context
		const ctx = testContext();

		// WHEN a post is created with spaces and capitals in its name
		const error = await Effect.runPromise(
			Effect.flip(createPost(ctx, { slug: "My Post", createdAt: "x" })),
		);

		// THEN it is a usage error that says how to write one
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("lowercase letters, digits and dashes");
	});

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

describe("a post.json with keys no field takes", () => {
	it("should read the post and name each key with the field most likely meant", async () => {
		// GIVEN a post whose brief got a misspelt key by hand
		const ctx = testContext();
		await seedPost(ctx, SLUG, { brief: { title: "Morning" } });
		handEdit(ctx, SLUG, (json) => ({ ...json, brief: { title: "Morning", titles: "Evening" } }));

		// WHEN it is read
		const post = await Effect.runPromise(readPost(ctx, SLUG));

		// THEN the post reads, without the key
		expect(post.brief).toEqual({ title: "Morning" });
		// AND the key is named with its path and closest field
		expect(unknownKeysOf(post)).toEqual([{ path: "brief.titles", closest: "brief.title" }]);
	});

	it("should name nothing for a post written by commands", async () => {
		// GIVEN a post only commands wrote
		const ctx = testContext();
		await seedPost(ctx, SLUG, { brief: { title: "Morning" } });

		// WHEN it is read
		const post = await Effect.runPromise(readPost(ctx, SLUG));

		// THEN it has no unknown keys
		expect(unknownKeysOf(post)).toEqual([]);
	});

	it("should fail as an invalid post when a field is wrong too", async () => {
		// GIVEN a post with an unknown key and a wrong revision
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		handEdit(ctx, SLUG, (json) => ({ ...json, revision: "two", zzz: 1 }));

		// WHEN it is read
		const error = await Effect.runPromise(Effect.flip(readPost(ctx, SLUG)));

		// THEN it fails as before, naming the wrong field
		expect(error.message).toContain("is not a valid post file");
		expect(error.message).toContain('["revision"]');
	});

	it("should refuse a command, naming each key, with a step for the user", async () => {
		// GIVEN a post read with an unknown key
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		handEdit(ctx, SLUG, (json) => ({ ...json, zzz: 1 }));
		const post = await Effect.runPromise(readPost(ctx, SLUG));

		// WHEN a command checks it before changing it
		const error = await Effect.runPromise(Effect.flip(refuseArchived(post, "copy set")));

		// THEN it fails, naming the key and the fields there are
		expect(error.code).toBe("failed");
		expect(error.message).toContain("so copy set didn't run");
		expect(error.message).toContain("zzz isn't a field; the file has ");
		// AND the step is the user's
		expect(error.nextSteps).toEqual([
			{
				by: "user",
				note: "the user's: rename or remove zzz in post.json, or, if a newer shorts-studio wrote it, update this one",
			},
		]);
	});

	it("should refuse an archived post as archived first", async () => {
		// GIVEN an archived post with an unknown key
		const ctx = testContext();
		await seedPost(ctx, SLUG, { archivedAt: "2026-11-05T09:00:00.000Z" });
		handEdit(ctx, SLUG, (json) => ({ ...json, zzz: 1 }));
		const post = await Effect.runPromise(readPost(ctx, SLUG));

		// WHEN a command checks it
		const error = await Effect.runPromise(Effect.flip(refuseArchived(post, "copy set")));

		// THEN it says the post is archived
		expect(error.code).toBe("conflict");
	});

	it("should still save what a command made after its check, dropping a key added meanwhile", async () => {
		// GIVEN a command that passed its check, then a key added by hand while it ran
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		await Effect.runPromise(refuseArchived(await Effect.runPromise(readPost(ctx, SLUG)), "test"));
		handEdit(ctx, SLUG, (json) => ({ ...json, zzz: 1 }));

		// WHEN it saves its result, checking what it saves as a later step would
		const saved = await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) => Effect.succeed({ ...post, aiGenerated: true })),
		);
		const checked = await Effect.runPromise(Effect.exit(refuseArchived(saved, "test")));

		// THEN the result is saved and passes the check, since it isn't the post as read
		expect(checked._tag).toBe("Success");
		// AND the key is gone
		const json = JSON.parse(readFileSync(join(postDir(ctx, SLUG), "post.json"), "utf8"));
		expect(json.aiGenerated).toBe(true);
		expect(json.zzz).toBeUndefined();
	});
});

describe("readPost with a memo of decoded posts", () => {
	/** A context that keeps decoded posts, as the review page's does. */
	const memoContext = () => testContext({ postMemo: new Map() });

	it("should give back the post it decoded while post.json reads the same", async () => {
		// GIVEN a post read once through a memo
		const ctx = memoContext();
		await seedPost(ctx, SLUG, { brief: { title: "Morning" } });
		const first = await Effect.runPromise(readPost(ctx, SLUG));

		// WHEN it is read again, unchanged
		const second = await Effect.runPromise(readPost(ctx, SLUG));

		// THEN it is the same post, not decoded again
		expect(second).toBe(first);
	});

	it("should decode every read when the context keeps no memo", async () => {
		// GIVEN a post read once, as a command reads it
		const ctx = testContext();
		await seedPost(ctx, SLUG);
		const first = await Effect.runPromise(readPost(ctx, SLUG));

		// WHEN it is read again, unchanged
		const second = await Effect.runPromise(readPost(ctx, SLUG));

		// THEN it is decoded again into a post of its own
		expect(second).not.toBe(first);
		expect(second).toEqual(first);
	});

	it("should see a hand edit that keeps the file's size", async () => {
		// GIVEN a post read through a memo, its file written as handEdit writes it
		const ctx = memoContext();
		await seedPost(ctx, SLUG, { brief: { title: "Morning" } });
		handEdit(ctx, SLUG, (json) => json);
		await Effect.runPromise(readPost(ctx, SLUG));
		const file = join(postDir(ctx, SLUG), "post.json");
		const before = readFileSync(file, "utf8").length;

		// WHEN one letter of the title is changed in place, at once
		handEdit(ctx, SLUG, (json) => ({ ...json, brief: { title: "Mornink" } }));
		const post = await Effect.runPromise(readPost(ctx, SLUG));

		// THEN the file kept its size
		expect(readFileSync(file, "utf8").length).toBe(before);
		// AND the read has the new title
		expect(post.brief).toEqual({ title: "Mornink" });
	});

	it("should still name the keys no field takes when the post comes from the memo", async () => {
		// GIVEN a post with a misspelt key, read once through a memo
		const ctx = memoContext();
		await seedPost(ctx, SLUG, { brief: { title: "Morning" } });
		handEdit(ctx, SLUG, (json) => ({ ...json, brief: { title: "Morning", titles: "Evening" } }));
		await Effect.runPromise(readPost(ctx, SLUG));

		// WHEN it is read again, unchanged
		const post = await Effect.runPromise(readPost(ctx, SLUG));

		// THEN the key is still named
		expect(unknownKeysOf(post)).toEqual([{ path: "brief.titles", closest: "brief.title" }]);
	});

	it("should fail while post.json is broken, then read it again once it's restored", async () => {
		// GIVEN a post read once through a memo
		const ctx = memoContext();
		await seedPost(ctx, SLUG, { brief: { title: "Morning" } });
		const file = join(postDir(ctx, SLUG), "post.json");
		const good = readFileSync(file, "utf8");
		const first = await Effect.runPromise(readPost(ctx, SLUG));

		// WHEN the file is cut off, read, then put back as it was
		writeFileSync(file, good.slice(0, 20));
		const broken = await Effect.runPromise(Effect.flip(readPost(ctx, SLUG)));
		writeFileSync(file, good);
		const restored = await Effect.runPromise(readPost(ctx, SLUG));

		// THEN the broken file fails as it does without a memo
		expect(broken.message).toContain("isn't JSON");
		// AND the restored file reads as the post it was
		expect(restored).toEqual(first);
	});

	it("should not let one reader change the post it shares with the others", async () => {
		// GIVEN a post read through a memo
		const ctx = memoContext();
		await seedPost(ctx, SLUG, { brief: { title: "Morning" } });
		const post = await Effect.runPromise(readPost(ctx, SLUG));

		// WHEN a reader tries to change its title
		const changed = Reflect.set(post.brief ?? {}, "title", "Evening");

		// THEN the change is refused
		expect(changed).toBe(false);
		// AND the next reader gets the title on disk
		expect((await Effect.runPromise(readPost(ctx, SLUG))).brief).toEqual({ title: "Morning" });
	});

	it("should leave a post read without a memo free to change", async () => {
		// GIVEN a post read as a command reads it
		const ctx = testContext();
		await seedPost(ctx, SLUG, { brief: { title: "Morning" } });

		// WHEN it is read
		const post = await Effect.runPromise(readPost(ctx, SLUG));

		// THEN nothing in it is frozen
		expect(Object.isFrozen(post)).toBe(false);
	});

	it("should forget a post once its folder is gone or its post.json can't be read", async () => {
		// GIVEN three posts, all read through a memo
		const ctx = memoContext();
		const gone = "2026-11-04-gone";
		const broken = "2026-11-04-broken";
		for (const slug of [SLUG, gone, broken]) await seedPost(ctx, slug);
		await Effect.runPromise(readPosts(ctx));
		const fileOf = (slug: string) => join(postDir(ctx, slug), "post.json");

		// WHEN one post's folder is removed, another's post.json is cut off, and the posts are read again
		rmSync(postDir(ctx, gone), { recursive: true });
		writeFileSync(fileOf(broken), "{");
		await Effect.runPromise(readPosts(ctx));

		// THEN the memo keeps only the post that still reads
		expect([...(ctx.postMemo?.keys() ?? [])]).toEqual([fileOf(SLUG)]);
	});
});
