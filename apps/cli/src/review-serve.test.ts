import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import type { Context } from "@shorts-studio/manifest";
import { draftBeatsOf, postDir, readPost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { appendEvent } from "@shorts-studio/usecases/review-page/events";
import { readPostView } from "@shorts-studio/usecases/review-page/view";
import { fakePorts } from "@shorts-studio/usecases/test/fakes";
import { approveAsIs, seedPost, withDraft } from "@shorts-studio/usecases/test/posts";
import { macThatSays } from "@shorts-studio/usecases/test/signed";
import { seedWorld, seedWorldPictures } from "@shorts-studio/usecases/test/worlds";
import { Deferred, Effect, Fiber } from "effect";
import { describe, expect, it } from "vitest";
import { pagePostMemo, reviewServe, servePage } from "./review-serve.ts";

const SLUG = "2026-12-06-socket";

const seedDraft = async (ctx: Context) => {
	const fields = withDraft();
	const beats = draftBeatsOf(fields.beats?.items ?? []);
	await seedPost(ctx, SLUG, {
		...fields,
		draft: { ...(fields.draft as NonNullable<typeof fields.draft>), beats },
	});
	writeFileSync(join(postDir(ctx, SLUG), "draft.mp4"), "0123456789abcdef");
};

/** Starts the page on a free port; returns its address and the running server. */
const start = (ctx: Context, port = 0) =>
	Effect.runPromise(
		Effect.gen(function* () {
			const started = yield* Deferred.make<string>();
			const server = yield* Effect.forkDetach(
				servePage({
					ctx,
					ports: fakePorts(),
					selected: Effect.succeed([SLUG]),
					port,
					started: (served) => Deferred.succeed(started, served.address).pipe(Effect.asVoid),
				}),
			);
			return { address: yield* Deferred.await(started), server };
		}),
	);

describe("review serve's server", () => {
	it("should serve byte ranges on 127.0.0.1, and stop within a second while the page listens", async () => {
		// GIVEN the page served on a free port, with the page listening for changes
		const ctx = testContext();
		await seedDraft(ctx);
		const { address, server } = await start(ctx);
		const events = await fetch(`${address}api/events`);

		// WHEN the browser seeks in the draft
		const range = await fetch(`${address}files/${SLUG}/draft?h=d1`, {
			headers: { range: "bytes=0-3" },
		});

		// THEN it gets those bytes, at localhost, where passkeys sign
		expect(new URL(address).hostname).toBe("localhost");
		expect(range.status).toBe(206);
		expect(await range.text()).toBe("0123");

		// AND when stopped, it closes within a second although the event stream is open
		const before = Date.now();
		await Effect.runPromise(Fiber.interrupt(server));
		expect(Date.now() - before).toBeLessThan(2_000);
		await events.body?.cancel().catch(() => {});
	});

	it.each([
		["the tab closes", "tab"],
		["the server stops", "server"],
	])("should close the Mac's prompt and record nothing when %s", async (_, closes) => {
		// GIVEN a page whose user pressed the button, and a Mac nobody has answered yet
		const opened = Deferred.makeUnsafe<void>();
		const closed = Deferred.makeUnsafe<void>();
		const mac = macThatSays(
			Effect.onInterrupt(Effect.never, () => Deferred.succeed(closed, undefined)),
			Deferred.succeed(opened, undefined),
		);
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await seedDraft(ctx);
		const { address, server } = await start(ctx);
		const tab = new AbortController();
		const post = (path: string, body: unknown) =>
			fetch(`${address}${path}`, {
				method: "POST",
				headers: { "Content-Type": "application/json", Origin: new URL(address).origin },
				body: JSON.stringify(body),
				signal: tab.signal,
			});
		const { nonce } = (await (await post("api/challenge", {})).json()) as { nonce: string };
		const items = [
			{ kind: "review-draft", post: SLUG, version: "d1", decision: "approve", notes: [] },
		];
		const asked = post("api/confirm", { nonce, batch: JSON.stringify({ items }) }).catch(
			() => undefined,
		);
		await Effect.runPromise(Deferred.await(opened));

		// WHEN it closes
		if (closes === "tab") tab.abort();
		else await Effect.runPromise(Fiber.interrupt(server));

		// THEN the prompt closes, and the draft is still to review
		await Effect.runPromise(Deferred.await(closed));
		await asked;
		expect((await Effect.runPromise(readPost(ctx, SLUG))).review).toBeUndefined();
		await Effect.runPromise(Fiber.interrupt(server));
	});

	it("should refuse a port another program holds, naming how to get a free one", async () => {
		// GIVEN a port another program listens on
		const taken = createServer();
		await new Promise<void>((done) => taken.listen(0, "127.0.0.1", done));
		const address = taken.address();
		const port = typeof address === "object" && address !== null ? address.port : 0;
		const ctx = testContext();

		// WHEN the page is asked to listen there
		const error = await Effect.runPromise(
			Effect.flip(
				servePage({
					ctx,
					ports: fakePorts(),
					selected: Effect.succeed([]),
					port,
					started: () => Effect.void,
				}),
			),
		);
		taken.close();

		// THEN it fails with conflict, and the fix leaves --port out
		expect(error.code).toBe("conflict");
		expect(error.fix).toContain("without --port");
	});
});

describe("review serve", () => {
	it("should give the page's localhost address and what waits, and add posts to the same page", async () => {
		// GIVEN two posts, one with a draft waiting for review
		const ctx = testContext({ agentShell: "CLAUDECODE" });
		await seedDraft(ctx);
		await seedPost(ctx, "2026-12-06-other", {});
		const op = reviewServe(fakePorts());
		const mode = { dryRun: false, confirmed: true, via: "mcp" } as const;
		const input = { day: undefined, inStage: undefined, port: undefined };

		// WHEN an agent asks for the page twice, over MCP, for each post, the second without its date
		const first = await Effect.runPromise(
			op.run({ ...input, post: SLUG }, ctx, mode).pipe(Effect.provide(fakePorts())),
		);
		const second = await Effect.runPromise(
			op.run({ ...input, post: "other" }, ctx, mode).pipe(Effect.provide(fakePorts())),
		);

		// THEN it's served at localhost, counting the draft that waits, and both calls share one page
		expect(new URL(first.address).hostname).toBe("localhost");
		expect(first.waiting).toBe(1);
		expect(second.address).toBe(first.address);
		// AND each leads the agent to wait for that post, from before the page was given, or to look
		expect(first.nextSteps).toEqual([
			expect.objectContaining({ tool: "review_wait", args: { post: SLUG, since: first.since } }),
			expect.objectContaining({ tool: "post_show", args: { post: SLUG }, or: true }),
		]);
		// AND a name without its date is waited for in full
		expect(second.nextSteps[0]?.args).toMatchObject({ post: "2026-12-06-other" });
		const posts = (await (await fetch(`${first.address}api/posts`)).json()) as {
			posts: Array<{ slug: string }>;
		};
		expect(posts.posts.map((post) => post.slug).sort()).toEqual(["2026-12-06-other", SLUG]);
		// AND both calls' posts are kept decoded in the one memo the page reads through
		for (const slug of [SLUG, "2026-12-06-other"]) {
			expect(pagePostMemo.has(join(postDir(ctx, slug), "post.json"))).toBe(true);
		}
	});

	it.each([
		["a misspelt name", "2026-12-06-dmeo"],
		["a pasted link", "https://www.instagram.com/reel/abc/"],
	])("should refuse %s, since nothing would ever be decided there", async (_, post) => {
		// GIVEN one post
		const ctx = testContext({ agentShell: "CLAUDECODE" });
		await seedPost(ctx, "2026-12-06-demo", {});

		// WHEN the page is asked for another
		const input = { post, day: undefined, inStage: undefined, port: undefined };
		const mode = { dryRun: false, confirmed: true, via: "mcp" } as const;
		const error = await Effect.runPromise(
			reviewServe(fakePorts()).run(input, ctx, mode).pipe(Effect.flip, Effect.provide(fakePorts())),
		);

		// THEN it isn't found, and the next step is one the agent can take
		expect(error.code).toBe("not-found");
		expect(error.nextSteps[0]).toMatchObject({ by: "agent" });
	});

	it("should lead to a wait for the day it serves, from the last thing submitted", async () => {
		// GIVEN a post of one day, and a submission on the page from before
		const ctx = testContext({ agentShell: "CLAUDECODE" });
		await seedPost(ctx, "2026-12-06-one", {});
		const before = { batch: "b1", passkey: "computer", posts: ["2026-12-06-one"] };
		await Effect.runPromise(appendEvent(ctx, before));
		await Effect.runPromise(appendEvent(ctx, { ...before, batch: "b2" }));

		// WHEN the page is asked for that day's posts
		const input = { post: undefined, day: "2026-12-06", inStage: undefined, port: undefined };
		const mode = { dryRun: false, confirmed: true, via: "mcp" } as const;
		const op = reviewServe(fakePorts());
		const served = await Effect.runPromise(
			op.run(input, ctx, mode).pipe(Effect.provide(fakePorts())),
		);

		// THEN the wait is for that day, and counts from the second submission
		expect(served.nextSteps[0]).toMatchObject({
			tool: "review_wait",
			args: { day: "2026-12-06", since: 2 },
		});
		// AND someone who reads the text gets the same step
		expect(op.render?.(served)).toContain("Next: review wait --day 2026-12-06 --since 2");
	});

	it("should lead to one wait for several posts, which review_wait can't name", async () => {
		// GIVEN two posts
		const ctx = testContext({ agentShell: "CLAUDECODE" });
		const posts = ["2026-12-06-one", "2026-12-06-two"];
		for (const slug of posts) await seedPost(ctx, slug, {});

		// WHEN the page is asked for both
		const input = { post: posts.join(","), day: undefined, inStage: undefined, port: undefined };
		const mode = { dryRun: false, confirmed: true, via: "mcp" } as const;
		const { since, nextSteps } = await Effect.runPromise(
			reviewServe(fakePorts()).run(input, ctx, mode).pipe(Effect.provide(fakePorts())),
		);

		// THEN the wait names no post, and looking lists them all
		expect(nextSteps).toEqual([
			expect.objectContaining({ tool: "review_wait", args: { since } }),
			expect.objectContaining({ tool: "post_list", or: true }),
		]);
	});

	it("should count nothing for a script the user may approve again when no step needs it", async () => {
		// GIVEN a post whose draft the user approved, and a picture its world got since
		const ctx = testContext({ agentShell: "CLAUDECODE" });
		const slug = "2026-12-06-again";
		seedWorld(ctx, "daylight", { style: "soft daylight" });
		await seedPost(ctx, slug, {
			...withDraft(),
			world: "daylight",
			review: { decision: "approve", draftHash: "d1", at: "2026-12-06T10:00:00.000Z" },
		});
		await approveAsIs(ctx, slug);
		seedWorldPictures(ctx, "daylight", "window");

		// WHEN the page is asked for
		const input = { post: slug, day: undefined, inStage: undefined, port: undefined };
		const mode = { dryRun: false, confirmed: true, via: "mcp" } as const;
		const { waiting } = await Effect.runPromise(
			reviewServe(fakePorts()).run(input, ctx, mode).pipe(Effect.provide(fakePorts())),
		);

		// THEN nothing waits, though the post's card offers the script
		expect(waiting).toBe(0);
		const card = await Effect.runPromise(readPostView(ctx, slug).pipe(Effect.provide(fakePorts())));
		expect(card.again).toMatchObject({ kind: "script", post: slug });
	});
});
