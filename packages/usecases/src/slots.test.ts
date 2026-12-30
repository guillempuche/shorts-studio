import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MCP_WAIT_MS } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { withRender, withRequestSlot } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { Effect, Exit, Fiber, type Layer } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import type { Ports } from "./app-ports.ts";
import { draftRender } from "./operations/draft.ts";
import { fakePorts } from "./test/fakes.ts";
import { seedUpToDate, withDraft } from "./test/posts.ts";
import { fakeRenderer } from "./test/renderer.ts";

/** A promise the test resolves when it wants held renders to finish. */
const gate = () => {
	let open = () => {};
	const until = new Promise<void>((resolve) => {
		open = resolve;
	});
	return { until, open };
};

/** Lets forked fibers reach their first wait, in real time. */
const settle = () => Effect.promise(() => new Promise((done) => setTimeout(done, 50)));

/** Posts with up-to-date images and no draft yet. */
const seedPosts = async (ctx: Context, slugs: ReadonlyArray<string>) => {
	const { draft: _, ...noDraft } = withDraft();
	for (const slug of slugs) await seedUpToDate(ctx, slug, noDraft);
};

/** `draft render` of one post, from the CLI unless `via` says MCP. */
const render = (ctx: Context, slug: string, via?: "mcp") =>
	draftRender.run({ post: slug, force: false }, ctx, {
		dryRun: false,
		confirmed: true,
		...(via === undefined ? {} : { via }),
	});

const slotFiles = (ctx: Context): ReadonlyArray<string> => {
	const dir = join(ctx.paths.cache, "slots");
	return existsSync(dir) ? readdirSync(dir) : [];
};

const runWith = <A, E>(effect: Effect.Effect<A, E, Ports>, ports: Layer.Layer<Ports>) =>
	Effect.runPromise(effect.pipe(Effect.provide(ports)));

describe("withRender", () => {
	it("should render a post once when two renders of it start together", async () => {
		// GIVEN a post ready to render, and a renderer that holds each render until let go
		const ctx = testContext();
		await seedPosts(ctx, ["2026-11-04-a"]);
		const held = gate();
		const media = fakeRenderer({ until: held.until });
		const ports = fakePorts({ renderer: media });

		// WHEN a second render of it starts while the first runs
		const results = await runWith(
			Effect.gen(function* () {
				const first = yield* Effect.forkChild(render(ctx, "2026-11-04-a"));
				yield* settle();
				const second = yield* Effect.forkChild(render(ctx, "2026-11-04-a"));
				yield* settle();
				const startedWhileWaiting = media.renders.length;
				held.open();
				return { startedWhileWaiting, done: [yield* Fiber.join(first), yield* Fiber.join(second)] };
			}),
			ports,
		);

		// THEN the second waited instead of starting ffmpeg
		expect(results.startedWhileWaiting).toBe(1);
		// AND then found the draft up to date, so only one ffmpeg run wrote the post's files
		expect(media.renders).toHaveLength(1);
		expect(results.done.map((result) => result.skipped)).toEqual([false, true]);
	});

	it("should return conflict naming the holder when an MCP render waits too long", async () => {
		// GIVEN a post whose render is running
		const ctx = testContext();
		await seedPosts(ctx, ["2026-11-04-a"]);
		const held = gate();
		const ports = fakePorts({ renderer: fakeRenderer({ until: held.until }) });

		// WHEN the same post's render is called over MCP, and the wait runs out
		const error = await runWith(
			Effect.gen(function* () {
				const first = yield* Effect.forkChild(render(ctx, "2026-11-04-a"));
				yield* settle();
				const second = yield* Effect.forkChild(Effect.flip(render(ctx, "2026-11-04-a", "mcp")));
				yield* settle();
				yield* TestClock.adjust(MCP_WAIT_MS + 1_000);
				const failed = yield* Fiber.join(second);
				held.open();
				yield* Fiber.join(first);
				return failed;
			}).pipe(Effect.provide(TestClock.layer())),
			ports,
		);

		// THEN it fails with conflict, naming the running render and its process
		expect(error.code).toBe("conflict");
		expect(error.message).toContain('"draft render"');
		expect(error.message).toContain(`pid ${process.pid}`);
	});

	it("should render at most render.slots posts at once, and the rest when one finishes", async () => {
		// GIVEN two render slots and three posts ready to render
		const ctx = testContext({ config: { render: { slots: 2 } } });
		const slugs = ["2026-11-04-a", "2026-11-04-b", "2026-11-04-c"];
		await seedPosts(ctx, slugs);
		const held = gate();
		const media = fakeRenderer({ until: held.until });

		// WHEN all three start at once
		const started = await runWith(
			Effect.gen(function* () {
				const fibers = yield* Effect.forEach(slugs, (slug) => Effect.forkChild(render(ctx, slug)));
				yield* settle();
				const atOnce = media.renders.length;
				held.open();
				yield* Fiber.joinAll(fibers);
				return atOnce;
			}),
			fakePorts({ renderer: media }),
		);

		// THEN two render while the third waits, then the third renders too
		expect(started).toBe(2);
		expect(media.maxInFlight).toBe(2);
		expect(media.renders).toHaveLength(3);
		// AND no slot is left held
		expect(slotFiles(ctx)).toEqual([]);
	});

	it("should take over a slot whose process is gone, or that another machine left", async () => {
		// GIVEN one render slot, held in its file by a process that isn't running
		const ctx = testContext({ config: { render: { slots: 1 } } });
		await seedPosts(ctx, ["2026-11-04-a", "2026-11-04-b"]);
		const dir = join(ctx.paths.cache, "slots");
		mkdirSync(dir, { recursive: true });
		const since = new Date().toISOString();
		writeFileSync(
			join(dir, "render-0.lock"),
			JSON.stringify({ pid: 2 ** 22 + 7, command: "draft render", since }),
		);
		const media = fakeRenderer();
		await runWith(render(ctx, "2026-11-04-a"), fakePorts({ renderer: media }));

		// AND then held by a live process on another machine
		writeFileSync(
			join(dir, "render-0.lock"),
			JSON.stringify({
				pid: process.pid,
				command: "draft render",
				since,
				host: "other-machine",
				machine: "id-of-other-machine",
			}),
		);
		await runWith(render(ctx, "2026-11-04-b"), fakePorts({ renderer: media }));

		// THEN both renders ran
		expect(media.renders).toHaveLength(2);
	});

	it("should hold nothing once a run waiting for a slot is interrupted", async () => {
		// GIVEN one render slot held by a running render
		const ctx = testContext({ config: { render: { slots: 1 } } });
		await seedPosts(ctx, ["2026-11-04-a", "2026-11-04-b"]);
		const held = gate();
		const media = fakeRenderer({ until: held.until });

		// WHEN a second post's render waits for the slot and is interrupted (Ctrl-C)
		const exit = await runWith(
			Effect.gen(function* () {
				const first = yield* Effect.forkChild(render(ctx, "2026-11-04-a"));
				yield* settle();
				const second = yield* Effect.forkChild(render(ctx, "2026-11-04-b"));
				yield* settle();
				yield* Fiber.interrupt(second);
				const stopped = yield* Fiber.await(second);
				held.open();
				yield* Fiber.join(first);
				return stopped;
			}),
			fakePorts({ renderer: media }),
		);

		// THEN it stopped without rendering, and neither its post's lock nor a slot is left
		expect(Exit.hasInterrupts(exit)).toBe(true);
		expect(media.renders).toHaveLength(1);
		expect(slotFiles(ctx)).toEqual([]);
		expect(existsSync(join(ctx.paths.posts, "mine", "2026-11-04-b", "render.lock"))).toBe(false);
	});
});

describe("a render that needs no ffmpeg", () => {
	it("should return a draft that's up to date at once, while other posts hold every render slot", async () => {
		// GIVEN one render slot, and post b's draft already rendered
		const ctx = testContext({ config: { render: { slots: 1 } } });
		await seedPosts(ctx, ["2026-11-04-a", "2026-11-04-b"]);
		await runWith(render(ctx, "2026-11-04-b"), fakePorts({ renderer: fakeRenderer() }));
		const held = gate();
		const slow = fakeRenderer({ until: held.until });

		// WHEN post a's render holds the slot, and post b is rendered again over MCP
		const result = await runWith(
			Effect.gen(function* () {
				const first = yield* Effect.forkChild(render(ctx, "2026-11-04-a"));
				yield* settle();
				const again = yield* render(ctx, "2026-11-04-b", "mcp").pipe(
					Effect.provide(fakePorts({ renderer: fakeRenderer() })),
				);
				held.open();
				yield* Fiber.join(first);
				return again;
			}),
			fakePorts({ renderer: slow }),
		);

		// THEN post b says its draft is up to date without waiting for the slot
		expect(result.skipped).toBe(true);
	});

	it("should name SHORTS_CACHE_DIR when the slots' folder can't be made", async () => {
		// GIVEN a cache folder where a file stands in the way
		const root = testContext().paths.data;
		mkdirSync(root, { recursive: true });
		const blocker = join(root, "not-a-folder");
		writeFileSync(blocker, "");
		const ctx = testContext({ paths: { ...testContext().paths, cache: blocker } });
		await seedPosts(ctx, ["2026-11-04-a"]);

		// WHEN a post is rendered
		const error = await Effect.runPromise(
			Effect.flip(render(ctx, "2026-11-04-a")).pipe(
				Effect.provide(fakePorts({ renderer: fakeRenderer() })),
			),
		);

		// THEN it fails, saying which variable moves the cache folder
		expect(error.code).toBe("failed");
		expect(error.fix).toContain("SHORTS_CACHE_DIR");
	});
});

describe("withRequestSlot", () => {
	it("should keep a provider's requests in flight within its parallel limit, across posts", async () => {
		// GIVEN a provider limited to 2 requests at once
		const ctx = testContext({ config: { providers: { fake: { parallel: 2 } } } });
		let inFlight = 0;
		let most = 0;
		const request = Effect.sync(() => {
			inFlight++;
			most = Math.max(most, inFlight);
		}).pipe(
			Effect.andThen(Effect.promise(() => new Promise((done) => setTimeout(done, 20)))),
			Effect.ensuring(Effect.sync(() => inFlight--)),
		);

		// WHEN two posts send three requests each, all at once
		await Effect.runPromise(
			Effect.forEach(
				["a", "b", "a", "b", "a", "b"],
				(slug) => withRequestSlot(ctx, "fake", "image generate", slug, request),
				{ concurrency: "unbounded", discard: true },
			),
		);

		// THEN no more than 2 were in flight at any moment
		expect(most).toBe(2);
		expect(slotFiles(ctx)).toEqual([]);
	});
});

describe("withRender's wait message", () => {
	it("should say which post and command hold the slots while waiting", async () => {
		// GIVEN one render slot held by another post's render
		const lines: Array<string> = [];
		const ctx = testContext({ config: { render: { slots: 1 } }, log: (line) => lines.push(line) });
		await seedPosts(ctx, ["2026-11-04-a", "2026-11-04-b"]);
		const held = gate();
		const waiting = withRender(ctx, "2026-11-04-b", "draft render", {}, (inSlot) =>
			inSlot(Effect.void),
		);
		const holding = withRender(ctx, "2026-11-04-a", "draft render", {}, (inSlot) =>
			inSlot(Effect.promise(() => held.until)),
		);

		// WHEN another post's render waits for it
		await Effect.runPromise(
			Effect.gen(function* () {
				const first = yield* Effect.forkChild(holding);
				yield* settle();
				const second = yield* Effect.forkChild(waiting);
				yield* settle();
				held.open();
				yield* Fiber.join(first);
				yield* Fiber.join(second);
			}),
		);

		// THEN the log names the holding post and its command
		expect(
			lines.some((line) => line.includes("render slot") && line.includes("2026-11-04-a")),
		).toBe(true);
	});
});
