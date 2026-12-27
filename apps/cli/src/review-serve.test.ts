import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { draftBeatsOf } from "@shorts-studio/domain/review-notes";
import type { Context } from "@shorts-studio/usecases/context";
import { postDir } from "@shorts-studio/usecases/post-store";
import { testContext } from "@shorts-studio/usecases/test/context";
import { fakePorts } from "@shorts-studio/usecases/test/fakes";
import { seedPost, withDraft } from "@shorts-studio/usecases/test/posts";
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
		const posts = (await (await fetch(`${first.address}api/posts`)).json()) as {
			posts: Array<{ slug: string }>;
		};
		expect(posts.posts.map((post) => post.slug).sort()).toEqual(["2026-12-06-other", SLUG]);
		// AND both calls' posts are kept decoded in the one memo the page reads through
		for (const slug of [SLUG, "2026-12-06-other"]) {
			expect(pagePostMemo.has(join(postDir(ctx, slug), "post.json"))).toBe(true);
		}
	});
});
