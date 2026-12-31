import { mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fail, hashOf } from "@shorts-studio/kernel";
import { noOwnerPrompt } from "@shorts-studio/kernel/test";
import type { Context } from "@shorts-studio/manifest";
import { draftBeatsOf, postDir, readPost, updatePost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import { captionFix } from "@shorts-studio/usecases/operations/caption";
import { worldOffer } from "@shorts-studio/usecases/operations/world-offer";
import { scriptVersionOf } from "@shorts-studio/usecases/review-page/inbox";
import { readPasskeys } from "@shorts-studio/usecases/review-page/passkeys";
import { challengeOf, makeNonces, pageOrigin } from "@shorts-studio/usecases/review-page/signature";
import type { PostView } from "@shorts-studio/usecases/review-page/view";
import {
	type FakeAuthenticator,
	fakeAuthenticator,
} from "@shorts-studio/usecases/test/authenticator";
import { fakeBrands } from "@shorts-studio/usecases/test/brands";
import { fakePorts, run } from "@shorts-studio/usecases/test/fakes";
import { handEdit, seedPost, withDraft } from "@shorts-studio/usecases/test/posts";
import { enrolledKey, macThatSays } from "@shorts-studio/usecases/test/signed";
import { seedWithTranscript, steadyWords } from "@shorts-studio/usecases/test/transcript";
import { seedWorld } from "@shorts-studio/usecases/test/worlds";
import { Deferred, Effect, Ref } from "effect";
import { HttpRouter } from "effect/http";
import { afterEach, describe, expect, it } from "vitest";
import type { Enrolment } from "./decide-routes.ts";
import { type ReviewPage, reviewPageLayer } from "./routes.ts";

const SLUG = "2026-12-06-page";
const TOKEN = "tok3n-for-tests-only";
const PORT = 4321;
const HOST = `127.0.0.1:${PORT}`;
const PAGE = `localhost:${PORT}`;
const DRAFT_BYTES = "0123456789abcdef";

const disposers: Array<() => Promise<void>> = [];
afterEach(async () => {
	for (const dispose of disposers.splice(0)) await dispose();
});

/** A post with a 4 s draft whose beats are recorded, and its file on disk. */
const seedDraft = async (ctx: Context) => {
	const fields = withDraft();
	const beats = draftBeatsOf(fields.beats?.items ?? []);
	await seedPost(ctx, SLUG, {
		...fields,
		draft: { ...(fields.draft as NonNullable<typeof fields.draft>), beats },
	});
	writeFileSync(join(postDir(ctx, SLUG), "draft.mp4"), DRAFT_BYTES);
};

/** The page's handler over `ctx`, showing only SLUG. */
const pageFor = (ctx: Context, overrides: Partial<ReviewPage> = {}, ports = fakePorts()) => {
	const app = reviewPageLayer(
		{
			ctx,
			token: TOKEN,
			port: PORT,
			selected: Effect.succeed([SLUG]),
			every: "10 millis",
			nonces: Effect.runSync(makeNonces(ctx)),
			enrolment: Ref.makeUnsafe<Enrolment | undefined>(undefined),
			computerConfirms: true,
			...overrides,
		},
		ports,
	);
	const { handler, dispose } = HttpRouter.toWebHandler(app, { disableLogger: true });
	disposers.push(dispose);
	return (path: string, init: RequestInit & { readonly host?: string } = {}) => {
		const headers = new Headers(init.headers);
		headers.set("host", init.host ?? HOST);
		return handler(new Request(`http://${HOST}${path}`, { ...init, headers }));
	};
};

const page = (path: string) => `/${TOKEN}${path}`;

/** A note posted as the page does: JSON, from the page's own origin. */
const postJson = (body: unknown, extra: Record<string, string> = {}) => ({
	method: "POST",
	headers: { "content-type": "application/json", origin: `http://${HOST}`, ...extra },
	body: JSON.stringify(body),
});

describe("the review page's guard", () => {
	it("should serve the page at its address, with headers that keep the token to itself", async () => {
		// GIVEN the page
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);

		// WHEN the browser opens its address
		const response = await ask(page("/"));

		// THEN it gets the page, which no other site can frame or learn the address of
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("<title>Review · shorts-studio</title>");
		expect(response.headers.get("referrer-policy")).toBe("no-referrer");
		// and scripts and styles come only from the page's own files: nothing inline, ever
		expect(response.headers.get("content-security-policy")).toBe(
			"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
		);
	});

	it("should refuse another Host, a wrong or missing token, and any preflight, with no body", async () => {
		// GIVEN the page
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);

		// WHEN a rebinding site, a guessed token, no token and a preflight ask
		const rebound = await ask(page("/api/posts"), { host: `evil.example:${PORT}` });
		const guessed = await ask("/not-the-token/api/posts");
		const bare = await ask("/api/posts");
		const preflight = await ask(page("/api/posts/x/notes"), { method: "OPTIONS" });

		// THEN each is refused, and none learns anything about the posts
		expect([rebound.status, guessed.status, bare.status, preflight.status]).toEqual([
			421, 404, 404, 404,
		]);
		for (const response of [rebound, guessed, bare, preflight]) {
			expect(await response.text()).toBe("");
			expect(response.headers.get("access-control-allow-origin")).toBeNull();
		}
	});

	it("should accept localhost and a Host in capitals as the same machine", async () => {
		// GIVEN the page
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);

		// WHEN asked through localhost, written in capitals
		const response = await ask(page("/api/posts"), { host: `LOCALHOST:${PORT}` });

		// THEN it answers
		expect(response.status).toBe(200);
	});
});

describe("the review page's posts and files", () => {
	it("should show the post with the beats its draft showed and what to run to decide", async () => {
		// GIVEN a post with a draft
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);

		// WHEN the page asks for its posts
		const { posts } = (await (await ask(page("/api/posts"))).json()) as {
			readonly posts: ReadonlyArray<PostView>;
		};
		const [post] = posts;

		// THEN it gets the draft's hash and beats, and the review command for the user's terminal
		expect(post?.draft).toMatchObject({ hash: "d1", durationSec: 4 });
		expect(post?.draft?.beats?.map((b) => b.beat)).toEqual([0, 1]);
		expect(post?.decide).toEqual([
			`shorts-studio post review --post ${SLUG} --decision approve|fix|reject`,
		]);
	});

	it("should give one post by its slug, and nothing for a post not on the page", async () => {
		// GIVEN a post with a draft
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);

		// WHEN the page asks for it alone, and for another
		const one = await ask(page(`/api/posts/${SLUG}`));
		const other = await ask(page("/api/posts/2026-12-06-other"));

		// THEN it gets that post as the list shows it, and nothing for the other
		expect(((await one.json()) as PostView).slug).toBe(SLUG);
		expect(other.status).toBe(404);
	});

	it("should check a draft with its post's own brand, not the page's", async () => {
		// GIVEN a caption that fits brand.json's text size but not brand big's, on a post of big
		const ctx = testContext();
		const ports = fakePorts({
			brands: fakeBrands({ big: { brand: { look: { textSize: 160 } } } }),
		});
		await seedWithTranscript(ctx, SLUG, { ...withDraft(), brand: "big" }, steadyWords(12));
		const longWord = { post: SLUG, word: 5, text: "w".repeat(16), drop: false };
		await run(captionFix.run(longWord, ctx, { dryRun: false, confirmed: true }), ports);

		// WHEN the page asks for the draft's checks
		const response = await pageFor(ctx, {}, ports)(page(`/api/posts/${SLUG}/checks`));

		// THEN it names the caption past its box, as `draft check` does
		const { problems } = (await response.json()) as { problems: ReadonlyArray<unknown> };
		expect(problems).toEqual([expect.objectContaining({ unit: "px" })]);
	});

	it("should check a draft with brand.json as it is now, when the page outlives an edit to it", async () => {
		// GIVEN a caption that fits the text size the page started with, and a bigger one set since
		const ctx = testContext({
			brandNow: () => ({ brand: { look: { textSize: 160 } }, issues: [] }),
		});
		const ports = fakePorts();
		await seedWithTranscript(ctx, SLUG, withDraft(), steadyWords(12));
		const longWord = { post: SLUG, word: 5, text: "w".repeat(16), drop: false };
		await run(captionFix.run(longWord, ctx, { dryRun: false, confirmed: true }), ports);

		// WHEN the page asks for the draft's checks
		const response = await pageFor(ctx, {}, ports)(page(`/api/posts/${SLUG}/checks`));

		// THEN it names the caption past its box
		const { problems } = (await response.json()) as { problems: ReadonlyArray<unknown> };
		expect(problems).toEqual([expect.objectContaining({ unit: "px" })]);
	});

	it("should serve a beat's current picture under its hash, for the browser to keep", async () => {
		// GIVEN a post whose beat 1 has a picture on disk
		const ctx = testContext();
		await seedDraft(ctx);
		mkdirSync(join(postDir(ctx, SLUG), "images"), { recursive: true });
		writeFileSync(join(postDir(ctx, SLUG), "images", "beat-01.jpg"), "picture bytes");
		const ask = pageFor(ctx);

		// WHEN the page asks for it with its hash, and with an older hash
		const current = await ask(page(`/files/${SLUG}/beats/1?h=i1`));
		const older = await ask(page(`/files/${SLUG}/beats/1?h=old`));

		// THEN the current one comes, cacheable for good; the older address names nothing
		expect(current.status).toBe(200);
		expect(await current.text()).toBe("picture bytes");
		expect(current.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
		expect(older.status).toBe(404);
	});

	it("should serve no picture of a beat without one, of a post not on the page, or outside the post", async () => {
		// GIVEN a post whose beat 0's picture is a link out of its folder, and whose beat 1 has none on disk
		const ctx = testContext();
		await seedDraft(ctx);
		mkdirSync(join(postDir(ctx, SLUG), "images"), { recursive: true });
		mkdirSync(ctx.paths.data, { recursive: true });
		const outside = join(ctx.paths.data, "secret.jpg");
		writeFileSync(outside, "not the post's");
		symlinkSync(outside, join(postDir(ctx, SLUG), "images", "beat-00.jpg"));
		const ask = pageFor(ctx);

		// WHEN the page asks for each, and for a beat of another post
		const linked = await ask(page(`/files/${SLUG}/beats/0?h=i0`));
		const missing = await ask(page(`/files/${SLUG}/beats/1?h=i1`));
		const none = await ask(page(`/files/${SLUG}/beats/7?h=i7`));
		const other = await ask(page("/files/2026-12-06-other/beats/0?h=i0"));

		// THEN none is served
		expect([linked.status, missing.status, none.status, other.status]).toEqual([
			404, 404, 404, 404,
		]);
	});

	it("should serve the draft in byte ranges for its current hash only", async () => {
		// GIVEN a post whose draft is d1
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);

		// WHEN the browser seeks in d1, then asks for an older hash
		const range = await ask(page(`/files/${SLUG}/draft?h=d1`), { headers: { range: "bytes=4-7" } });
		const old = await ask(page(`/files/${SLUG}/draft?h=d0`));

		// THEN it gets those bytes of d1, and nothing for the old hash
		expect(range.status).toBe(206);
		expect(range.headers.get("content-range")).toBe(`bytes 4-7/${DRAFT_BYTES.length}`);
		expect(await range.text()).toBe("4567");
		expect(old.status).toBe(409);
	});

	it("should refuse the draft once its file is replaced before post.json names the new one", async () => {
		// GIVEN the page played draft d1
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);
		await ask(page(`/files/${SLUG}/draft?h=d1`));

		// WHEN a render renames a new file in, and hasn't recorded its hash yet
		const draft = join(postDir(ctx, SLUG), "draft.mp4");
		writeFileSync(`${draft}.new`, "another video, longer");
		renameSync(`${draft}.new`, draft);
		const response = await ask(page(`/files/${SLUG}/draft?h=d1`));

		// THEN the old hash gets nothing, so the player never mixes two files
		expect(response.status).toBe(409);
	});

	it("should serve the draft again once a render with the same bytes is recorded", async () => {
		// GIVEN the page played draft d1
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);
		await ask(page(`/files/${SLUG}/draft?h=d1`));

		// WHEN a forced render renames an identical file in, and records it (same hash, new revision)
		const draft = join(postDir(ctx, SLUG), "draft.mp4");
		writeFileSync(`${draft}.new`, DRAFT_BYTES);
		renameSync(`${draft}.new`, draft);
		await Effect.runPromise(updatePost(ctx, SLUG, "test", (post) => Effect.succeed(post)));
		const response = await ask(page(`/files/${SLUG}/draft?h=d1`));

		// THEN the draft is served, since post.json now names that file
		expect(response.status).toBe(200);
	});

	it("should show a hand edit that keeps post.json's size, while it keeps the posts it decoded", async () => {
		// GIVEN a page that keeps decoded posts, as review serve's does, and has shown a post once
		const ctx: Context = { ...testContext(), postMemo: new Map() };
		await seedPost(ctx, SLUG, { brief: { title: "Morning" } });
		// Rewritten as handEdit writes it, so the edit below keeps the file's size.
		handEdit(ctx, SLUG, (json) => json);
		const ask = pageFor(ctx);
		const titles = async () => {
			const { posts } = (await (await ask(page("/api/posts"))).json()) as {
				readonly posts: ReadonlyArray<PostView>;
			};
			return posts.map((post) => post.title);
		};
		expect(await titles()).toEqual(["Morning"]);

		// WHEN one letter of the title is changed by hand, in place
		handEdit(ctx, SLUG, (json) => ({ ...json, brief: { title: "Mornink" } }));

		// THEN the page shows the new title
		expect(await titles()).toEqual(["Mornink"]);
	});

	it("should serve nothing but the page's own files of the posts it shows", async () => {
		// GIVEN a post whose sheet 1 is a link out of its folder
		const ctx = testContext();
		await seedDraft(ctx);
		const sheets = join(postDir(ctx, SLUG), "previews", "sheets");
		mkdirSync(sheets, { recursive: true });
		mkdirSync(ctx.paths.data, { recursive: true });
		writeFileSync(join(ctx.paths.data, "secret.txt"), "secret");
		symlinkSync(join(ctx.paths.data, "secret.txt"), join(sheets, "sheet-1.jpg"));
		const ask = pageFor(ctx);

		// WHEN the page is asked for post.json, a file through the link, and another post's draft
		const manifest = await ask(page(`/files/${SLUG}/post.json`));
		const linked = await ask(page(`/files/${SLUG}/sheets/1`));
		const other = await ask(page("/files/2026-12-06-other/draft?h=d1"));

		// THEN none is served
		expect([manifest.status, linked.status, other.status]).toEqual([404, 404, 404]);
	});
});

describe("the review page's notes", () => {
	it("should save a note at the paused time on the draft it showed", async () => {
		// GIVEN a post with draft d1
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);

		// WHEN the page saves a note paused at 2.5 s
		const response = await ask(
			page(`/api/posts/${SLUG}/notes`),
			postJson({ seconds: 2.5, text: "cut sooner", draftHash: "d1" }),
		);

		// THEN it's saved on frame 75, beat 1, waiting in post.json
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ frame: 75, beat: 1, text: "cut sooner" });
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect(post.waitingNotes?.draft).toHaveLength(1);
	});

	it("should refuse a note from another origin, or not sent as JSON, saving nothing", async () => {
		// GIVEN a post with a draft
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);
		const note = { seconds: 1, text: "too dark", draftHash: "d1" };

		// WHEN another site posts it, and a form posts it as text
		const crossSite = await ask(
			page(`/api/posts/${SLUG}/notes`),
			postJson(note, { origin: "https://evil.example" }),
		);
		const asText = await ask(
			page(`/api/posts/${SLUG}/notes`),
			postJson(note, { "content-type": "text/plain" }),
		);

		// THEN both are refused, and no note waits
		expect([crossSite.status, asText.status]).toEqual([403, 415]);
		expect((await Effect.runPromise(readPost(ctx, SLUG))).waitingNotes).toBeUndefined();
	});

	it("should refuse an empty note, and one on a draft rendered again since", async () => {
		// GIVEN the page shows d1, and the agent rendered d2
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);
		const empty = await ask(
			page(`/api/posts/${SLUG}/notes`),
			postJson({ seconds: 1, text: "  ", draftHash: "d1" }),
		);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					draft: { ...(post.draft as NonNullable<typeof post.draft>), hash: "d2" },
				}),
			),
		);

		// WHEN a note is saved on d1
		const stale = await ask(
			page(`/api/posts/${SLUG}/notes`),
			postJson({ seconds: 1, text: "too dark", draftHash: "d1" }),
		);

		// THEN the empty one is a usage error, the other is stale with the reason
		expect(empty.status).toBe(400);
		expect(((await empty.json()) as { message: string }).message).toContain(
			"A note needs some words.",
		);
		expect(stale.status).toBe(409);
		expect(((await stale.json()) as { code: string }).code).toBe("stale");
	});

	it("should refuse a note with a key it doesn't know, naming it, and save nothing", async () => {
		// GIVEN a post with draft d1
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);

		// WHEN a note arrives with an extra key and a negative time
		const response = await ask(
			page(`/api/posts/${SLUG}/notes`),
			postJson({ seconds: -1, text: "too dark", draftHash: "d1", beat: 3 }),
		);

		// THEN it's a usage error naming both problems, and no note waits
		expect(response.status).toBe(400);
		const { message } = (await response.json()) as { message: string };
		expect(message).toContain("beat");
		expect(message).toContain("A moment can't come before the start");
		expect((await Effect.runPromise(readPost(ctx, SLUG))).waitingNotes).toBeUndefined();
	});
});

describe("the review page's file addresses", () => {
	it("should take a picture's cache-buster, and refuse any other query key or a sheet counted from 0", async () => {
		// GIVEN a post with one sheet in its strip of beats
		const ctx = testContext();
		await seedDraft(ctx);
		const sheets = join(postDir(ctx, SLUG), "previews", "sheets");
		mkdirSync(sheets, { recursive: true });
		writeFileSync(join(sheets, "sheet-1.jpg"), "sheet");
		const ask = pageFor(ctx);

		// WHEN the page asks for it with ?v=, then with another key, then as sheet 0
		const busted = await ask(page(`/files/${SLUG}/sheets/1?v=123`));
		const otherKey = await ask(page(`/files/${SLUG}/sheets/1?path=../post.json`));
		const zero = await ask(page(`/files/${SLUG}/sheets/0`));

		// THEN only the first is served
		expect([busted.status, otherKey.status, zero.status]).toEqual([200, 404, 404]);
	});
});

describe("the review page's events", () => {
	it("should tell the page when the draft is rendered again", async () => {
		// GIVEN the page listening for changes
		const ctx = testContext();
		await seedDraft(ctx);
		const ask = pageFor(ctx);
		const response = await ask(page("/api/events"));
		const reader = (response.body as ReadableStream<Uint8Array>).getReader();
		const decoder = new TextDecoder();
		await new Promise((done) => setTimeout(done, 40));

		// WHEN the draft is rendered again
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({
					...post,
					draft: { ...(post.draft as NonNullable<typeof post.draft>), hash: "d2" },
				}),
			),
		);

		// THEN an event names the post and its draft
		let text = "";
		while (!text.includes("data: [")) text += decoder.decode((await reader.read()).value);
		await reader.cancel();
		expect(response.headers.get("content-type")).toBe("text/event-stream");
		expect(text).toContain(`data: [{"slug":"${SLUG}","parts":["post","draft"]}]`);
	});
});

describe("the review page's decisions", () => {
	/** SLUG with draft d1 and a script waiting for approval. */
	const seedWaiting = async (ctx: Context) => {
		await seedDraft(ctx);
		const text = "A hook.\n\nThe story.\n";
		writeFileSync(join(postDir(ctx, SLUG), "script.md"), text);
		await Effect.runPromise(
			updatePost(ctx, SLUG, "test", (post) =>
				Effect.succeed({ ...post, script: { file: "script.md", hash: hashOf(text) } }),
			),
		);
	};

	/** A request from the page at localhost, where passkeys sign. */
	const fromPage = (body: unknown) => ({
		...postJson(body, { origin: `http://${PAGE}` }),
		host: PAGE,
	});

	/** What the page sends for `batch`: a nonce from the server, the batch's text, `key`'s signature. */
	const submission = async (
		ask: ReturnType<typeof pageFor>,
		key: FakeAuthenticator,
		batch: unknown,
		sent: unknown = batch,
	) => {
		const { nonce } = (await (await ask(page("/api/challenge"), fromPage({}))).json()) as {
			nonce: string;
		};
		const text = JSON.stringify(batch);
		return {
			nonce,
			batch: JSON.stringify(sent),
			assertion: key.assert(challengeOf(nonce, text), pageOrigin(PORT)),
		};
	};

	it("should list what waits on each post's card: the script and the draft, each with its version", async () => {
		// GIVEN a post whose script waits for approval and whose draft waits for review
		const ctx = testContext();
		await seedWaiting(ctx);
		const ask = pageFor(ctx);

		// WHEN the page asks for its posts
		const answer = (await (await ask(page("/api/posts"))).json()) as {
			posts: ReadonlyArray<PostView>;
			canDecide: boolean;
			pageDecisions: boolean;
			passkeys: ReadonlyArray<string>;
		};

		// THEN the post's card lists both, and with no passkey enrolled the page can't decide yet
		const entries = answer.posts[0]?.entries ?? [];
		expect(entries.map((e) => [e.kind, e.post])).toEqual([
			["script", SLUG],
			["draft", SLUG],
		]);
		expect(entries[1]?.version).toBe("d1");
		expect(answer).toMatchObject({ pageDecisions: true, passkeys: [] });
	});

	it("should no longer answer the inbox's own address: the posts carry it", async () => {
		// GIVEN the page
		const ctx = testContext();
		await seedWaiting(ctx);
		const ask = pageFor(ctx);

		// WHEN something asks for the old inbox
		const response = await ask(page("/api/inbox"));

		// THEN nothing is there
		expect(response.status).toBe(404);
	});

	it("should record a signed approval once, and refuse the same signature again", async () => {
		// GIVEN an enrolled passkey and the script's version as the inbox gives it
		const ctx = testContext();
		await seedWaiting(ctx);
		const key = await enrolledKey(ctx);
		const ask = pageFor(ctx);
		const version = await Effect.runPromise(
			scriptVersionOf(ctx, await Effect.runPromise(readPost(ctx, SLUG))),
		);
		const body = await submission(ask, key, {
			items: [{ kind: "approve-script", post: SLUG, version }],
		});

		// WHEN the page submits it, then sends it again
		const first = await ask(page("/api/submit"), fromPage(body));
		const again = await ask(page("/api/submit"), fromPage(body));

		// THEN the first records the approval from the page, and the second is refused
		expect(first.status).toBe(200);
		expect(await first.json()).toMatchObject({
			recorded: [{ post: SLUG, what: "script approved" }],
		});
		expect((await Effect.runPromise(readPost(ctx, SLUG))).script?.approvedVia).toBe("page");
		expect(again.status).toBe(403);
	});

	it("should record nothing without a signature, or with one over another batch", async () => {
		// GIVEN an enrolled passkey
		const ctx = testContext();
		await seedWaiting(ctx);
		const key = await enrolledKey(ctx);
		const ask = pageFor(ctx);
		const version = await Effect.runPromise(
			scriptVersionOf(ctx, await Effect.runPromise(readPost(ctx, SLUG))),
		);
		const approve = { items: [{ kind: "approve-script", post: SLUG, version }] };
		const review = {
			items: [{ kind: "review-draft", post: SLUG, version: "d1", decision: "approve", notes: [] }],
		};

		// WHEN a request posts an approval with no assertion, and another swaps the signed batch
		const bare = await ask(
			page("/api/submit"),
			fromPage({ nonce: "n", batch: JSON.stringify(approve) }),
		);
		const swapped = await ask(
			page("/api/submit"),
			fromPage(await submission(ask, key, review, approve)),
		);

		// THEN both are refused, and the script stays unapproved
		expect(bare.status).toBe(400);
		expect(swapped.status).toBe(403);
		expect((await Effect.runPromise(readPost(ctx, SLUG))).script?.approvedHash).toBeUndefined();
	});

	/** Looks offered for the post's opening in daylight and dream, as `world offer` records them. */
	const seedOffers = async (ctx: Context) => {
		await seedWaiting(ctx);
		seedWorld(ctx, "daylight", { style: "soft daylight" });
		seedWorld(ctx, "dream", { style: "pastel haze" });
		await run(
			worldOffer.run({ post: SLUG, name: "daylight,dream", model: undefined }, ctx, {
				dryRun: false,
				confirmed: true,
			}),
		);
	};

	const lookOf = async (ask: ReturnType<typeof pageFor>) => {
		const view = (await (await ask(page(`/api/posts/${SLUG}`))).json()) as PostView;
		return { view, look: view.entries.find((entry) => entry.kind === "look") };
	};

	it("should list offered looks once, to pick from, and not as the opening's attempts", async () => {
		// GIVEN a post whose opening was offered in two looks
		const ctx = testContext();
		await seedOffers(ctx);
		const ask = pageFor(ctx);

		// WHEN the page reads the post
		const { view, look } = await lookOf(ask);

		// THEN it has one look entry with both worlds, and no attempts waiting for beat 0
		expect(look?.kind === "look" ? look.offers.map((offer) => offer.world) : []).toEqual([
			"daylight",
			"dream",
		]);
		expect(view.entries.filter((entry) => entry.kind === "attempts")).toEqual([]);
	});

	it("should pick a look only with a passkey signature, and never with the script's approval", async () => {
		// GIVEN offered looks and an enrolled passkey
		const ctx = testContext();
		await seedOffers(ctx);
		const key = await enrolledKey(ctx);
		const ask = pageFor(ctx);
		const { look } = await lookOf(ask);
		const pickDream = { kind: "look-pick", post: SLUG, version: look?.version, world: "dream" };
		const version = await Effect.runPromise(
			scriptVersionOf(ctx, await Effect.runPromise(readPost(ctx, SLUG))),
		);

		// WHEN a pick comes with no assertion, then beside an approval, then signed alone
		const bare = await ask(
			page("/api/submit"),
			fromPage({ nonce: "n", batch: JSON.stringify({ items: [pickDream] }) }),
		);
		const withApproval = await ask(
			page("/api/submit"),
			fromPage(
				await submission(ask, key, {
					items: [pickDream, { kind: "approve-script", post: SLUG, version }],
				}),
			),
		);
		const worldBefore = (await Effect.runPromise(readPost(ctx, SLUG))).world;
		const signed = await ask(
			page("/api/submit"),
			fromPage(await submission(ask, key, { items: [pickDream] })),
		);

		// THEN the first two record nothing, and the signed pick sets the world from the page
		expect([bare.status, withApproval.status]).toEqual([400, 400]);
		expect(worldBefore).toBeUndefined();
		expect(signed.status).toBe(200);
		const post = await Effect.runPromise(readPost(ctx, SLUG));
		expect([post.world, post.lookPicked?.via]).toEqual(["dream", "page"]);
	});

	it("should take no decision when review.pageDecisions is off", async () => {
		// GIVEN page decisions switched off in config.json
		const ctx = testContext();
		await seedWaiting(ctx);
		const ask = pageFor({ ...ctx, config: { ...ctx.config, review: { pageDecisions: false } } });

		// WHEN the page asks for a nonce to sign
		const response = await ask(page("/api/challenge"), fromPage({}));

		// THEN it's refused
		expect(response.status).toBe(403);
	});

	/** The approval of SLUG's script as the page shows it. */
	const approvalOf = async (ctx: Context) => ({
		kind: "approve-script",
		post: SLUG,
		version: await Effect.runPromise(
			scriptVersionOf(ctx, await Effect.runPromise(readPost(ctx, SLUG))),
		),
	});

	/** What the page sends for the Mac to confirm: a nonce from the server and the batch. */
	const unsigned = async (ask: ReturnType<typeof pageFor>, items: ReadonlyArray<unknown>) => {
		const { nonce } = (await (await ask(page("/api/challenge"), fromPage({}))).json()) as {
			nonce: string;
		};
		return { nonce, batch: JSON.stringify({ items }) };
	};

	it("should record an approval the Mac's owner confirmed, at localhost or 127.0.0.1", async () => {
		// GIVEN a Mac with no passkey
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await seedWaiting(ctx);
		const ask = pageFor(ctx);

		// WHEN the page at 127.0.0.1 says how it confirms, then sends the approval
		const state = await (await ask(page("/api/posts"))).json();
		const sent = await ask(
			page("/api/confirm"),
			postJson(await unsigned(ask, [await approvalOf(ctx)])),
		);

		// THEN the Mac asked, and the approval is recorded
		expect(state).toMatchObject({ confirmWith: "computer", passkeys: [] });
		expect(mac.asked).toHaveLength(1);
		expect(sent.status).toBe(200);
		expect((await Effect.runPromise(readPost(ctx, SLUG))).script?.approvedVia).toBe("page");
	});

	it("should never make the Mac ask with a passkey, page decisions off, or on the passkey page", async () => {
		// GIVEN Macs whose owner would say yes, in each of those cases
		const mac = macThatSays({ answer: "yes" });
		const withKey = testContext({ ownerPrompt: mac.ownerPrompt });
		await seedWaiting(withKey);
		await enrolledKey(withKey);
		const plain = testContext({ ownerPrompt: mac.ownerPrompt });
		await seedWaiting(plain);
		const off = { ...plain, config: { review: { pageDecisions: false } } };
		const enrolling = pageFor(plain, { computerConfirms: false });

		// WHEN each is sent an unsigned approval
		const items = [await approvalOf(plain)];
		const keyed = pageFor(withKey);
		const answers = [
			await keyed(page("/api/confirm"), fromPage(await unsigned(keyed, items))),
			await pageFor(off)(
				page("/api/confirm"),
				fromPage({ nonce: "n", batch: JSON.stringify({ items }) }),
			),
			await enrolling(page("/api/confirm"), fromPage(await unsigned(enrolling, items))),
		];

		// THEN each is refused without a prompt, and the page says a passkey confirms where one does
		expect(answers.map((response) => response.status)).toEqual([403, 403, 403]);
		expect(mac.asked).toEqual([]);
		expect(await (await keyed(page("/api/posts"))).json()).toMatchObject({
			confirmWith: "passkey",
		});
	});

	it("should close another program's prompt when the page can't tell which posts it serves", async () => {
		// GIVEN a page whose posts can't be listed
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await seedWaiting(ctx);
		const ask = pageFor(ctx, {
			selected: Effect.fail(fail("failed", "The posts folder can't be read.", "Check it.")),
		});

		// WHEN the user presses the button
		const sent = await ask(
			page("/api/confirm"),
			postJson(await unsigned(ask, [await approvalOf(ctx)])),
		);

		// THEN it's refused, and no prompt is left open for them to answer as theirs
		expect(sent.ok).toBe(false);
		expect(mac.asked).toEqual([]);
		expect(mac.closed()).toBe(1);
	});

	it("should refuse a request to ask from another site before the Mac asks", async () => {
		// GIVEN a Mac whose owner would say yes
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		await seedWaiting(ctx);
		const ask = pageFor(ctx);
		const body = await unsigned(ask, [await approvalOf(ctx)]);

		// WHEN another site sends it, and a request without the token
		const foreign = await ask(
			page("/api/confirm"),
			postJson(body, { origin: "https://evil.example" }),
		);
		const bare = await ask("/api/confirm", postJson(body));

		// THEN neither gets as far as the prompt
		expect([foreign.status, bare.status]).toEqual([403, 404]);
		expect(mac.asked).toEqual([]);
	});

	it("should say why when neither a passkey nor the computer can confirm", async () => {
		// GIVEN a computer that isn't a Mac
		const ctx = testContext();
		await seedWaiting(ctx);

		// WHEN the page reads its posts
		const state = (await (await pageFor(ctx)(page("/api/posts"))).json()) as Record<
			string,
			unknown
		>;

		// THEN it learns that nothing confirms here, and why
		expect(state["confirmWith"]).toBeUndefined();
		expect(state["why"]).toContain("only a Mac");
	});

	it("should tell every open page while a prompt is open, and when it's gone", async () => {
		// GIVEN a page listening, and no prompt open
		let open: { id: string; words: string } | undefined;
		const ctx = testContext({
			ownerPrompt: { ...noOwnerPrompt, open: Effect.sync(() => open) },
		});
		await seedDraft(ctx);
		const response = await pageFor(ctx)(page("/api/events"));
		const reader = (response.body as ReadableStream<Uint8Array>).getReader();
		const decoder = new TextDecoder();
		const heard = async (event: string) => {
			let text = "";
			while (!text.includes(event)) text += decoder.decode((await reader.read()).value);
		};
		await heard("event: asking\ndata: null\n\n");

		// WHEN another server's prompt opens, then closes
		const words = "record your approval of the script of “X”";
		open = { id: "1", words };
		await heard(`event: asking\ndata: ${JSON.stringify({ id: "1", words })}\n\n`);
		// AND another with the same words opens within one look, then closes
		open = { id: "2", words };
		await heard(`event: asking\ndata: ${JSON.stringify({ id: "2", words })}\n\n`);
		open = undefined;

		// THEN the page hears of each
		await heard("event: asking\ndata: null\n\n");
		await reader.cancel();
	});

	it("should enrol nothing without a live code", async () => {
		// GIVEN no enrolment waiting
		const ctx = testContext();
		const ask = pageFor(ctx);

		// WHEN a request reaches the enrolment endpoint with a made-up code
		const response = await ask(page("/api/enrol/start"), fromPage({ code: "made-up" }));

		// THEN it's refused, and no passkey is enrolled
		expect(response.status).toBe(403);
		expect(await Effect.runPromise(readPasskeys(ctx))).toEqual([]);
	});

	/** A page `review passkey add` opened, with its code. */
	const enrolling = async (expires = Date.now() + 1e12) => {
		const mac = macThatSays({ answer: "yes" });
		const ctx = testContext({ ownerPrompt: mac.ownerPrompt });
		const kept = Deferred.makeUnsafe<boolean>();
		const enrolment: Enrolment = {
			code: "the-code",
			challenge: "enrol-challenge",
			expires,
			used: false,
			done: Deferred.makeUnsafe(),
			kept,
		};
		const ask = pageFor(ctx, {
			enrolment: Ref.makeUnsafe<Enrolment | undefined>(enrolment),
			computerConfirms: false,
		});
		const post = (path: string, body: unknown) => ask(page(path), fromPage(body));
		const created = () => ({
			code: "the-code",
			registration: fakeAuthenticator().register("enrol-challenge", pageOrigin(PORT)),
		});
		return { ctx, kept, enrolment, post, created };
	};

	it("should take one passkey per code, and tell a second page to cancel", async () => {
		// GIVEN the passkey page, which hears that the Mac already confirms without a passkey
		const { ctx, enrolment, post, created } = await enrolling();
		const start = await (await post("/api/enrol/start", { code: "the-code" })).json();

		// WHEN a passkey is sent with its code, then another one
		const first = await post("/api/enrol", created());
		const second = await post("/api/enrol", created());

		// THEN the first waits for the terminal's question, enrolled by nothing here
		expect(start).toMatchObject({ worksWithout: true });
		expect(first.status).toBe(200);
		expect((await Effect.runPromise(Deferred.await(enrolment.done))).confirmed).toBe(false);
		expect(await Effect.runPromise(readPasskeys(ctx))).toEqual([]);
		// AND the second is told that the question isn't about its passkey
		expect(second.status).toBe(409);
		expect(((await second.json()) as { message: string }).message).toBe(
			"The question that opened is about another passkey, not yours: press Cancel there.",
		);
	});

	it.each([
		[true, "kept"],
		[false, "not-kept"],
	])("should tell the passkey page how it ended: kept %s", async (yes, outcome) => {
		// GIVEN a passkey sent, whose 5 minutes went by while the terminal asked
		const { kept, post } = await enrolling(0);
		const asked = post("/api/enrol/outcome", { code: "the-code" });

		// WHEN the user answers the terminal's question
		await Effect.runPromise(Deferred.succeed(kept, yes));

		// THEN the page hears it
		expect(await (await asked).json()).toEqual({ outcome });
	});

	it("should tell another code nothing about how it ended", async () => {
		// GIVEN a passkey that was kept
		const { kept, post } = await enrolling();
		await Effect.runPromise(Deferred.succeed(kept, true));

		// WHEN a request asks with another code
		const response = await post("/api/enrol/outcome", { code: "another" });

		// THEN it's refused
		expect(response.status).toBe(403);
		expect(await response.text()).not.toContain("kept");
	});
});
