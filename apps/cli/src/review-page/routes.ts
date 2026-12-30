// The review page's routes, all under its token: the page itself, the posts as it shows them (one
// card each), a stream of changes, the files it plays and shows, and the notes it saves. Deciding
// has routes of its own (decide-routes.ts), and records nothing the user didn't confirm, with a
// passkey or on the Mac itself.

import { statSync } from "node:fs";
import { join } from "node:path";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { CoverPlatform } from "@shorts-studio/domain/cover";
import { CarouselPlatform } from "@shorts-studio/domain/manifest/carousel";
import { Slug } from "@shorts-studio/domain/post";
import { NoteText } from "@shorts-studio/domain/review-notes";
import { fail, issueLine, reportOf, type ShortsError } from "@shorts-studio/kernel";
import type { Ports } from "@shorts-studio/usecases/app-ports";
import type { Context } from "@shorts-studio/usecases/context";
import { draftCheck } from "@shorts-studio/usecases/operations/draft-check";
import { withPostBrand } from "@shorts-studio/usecases/post-brand";
import { postDir, readPost } from "@shorts-studio/usecases/post-store";
import { Notifier } from "@shorts-studio/usecases/review/ports";
import { STRICT } from "@shorts-studio/usecases/review-page/batch";
import { watchChanges } from "@shorts-studio/usecases/review-page/changes";
import { type ServedFile, servedFileOf } from "@shorts-studio/usecases/review-page/files";
import { readInbox } from "@shorts-studio/usecases/review-page/inbox";
import { addDraftNote, addSlideNote } from "@shorts-studio/usecases/review-page/notes";
import { readPostView } from "@shorts-studio/usecases/review-page/view";
import { Cache, type Duration, Effect, Layer, Ref, Schedule, Schema, Stream } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { type DecidingPage, decidingRoutes, decidingState } from "./decide-routes.ts";
import { ENROL_HTML, ENROL_JS } from "./enrol-page.ts";
import { guardLayer, type PageAddress } from "./guard.ts";
import { answer, errorResponse, type RouteInput, routeParams, serveFromPost } from "./http.ts";
import { PAGE_CSS, PAGE_HTML, PAGE_JS } from "./page.ts";

export interface ReviewPage extends PageAddress, DecidingPage {
	readonly ctx: Context;
	/** The posts on the page now. A selection by day or stage is worked out again each time. */
	readonly selected: Effect.Effect<ReadonlyArray<string>, ShortsError>;
	/** How often the posts are looked at for changes. */
	readonly every?: Duration.Input;
}

const notOnPage = (slug: string) =>
	fail("not-found", `${slug} isn't on this review page.`, "Start review serve with that post.");

/** Fails unless `slug` is one of the page's posts: no other post's files are served. */
const onPage = (page: ReviewPage, slug: string) =>
	Effect.flatMap(page.selected, (slugs) =>
		slugs.includes(slug) ? Effect.succeed(slug) : Effect.fail(notOnPage(slug)),
	);

/** A note the page sent, decoded with `schema`; what's wrong with it is the refusal's message. */
const noteBody = <A, I>(schema: Schema.Codec<A, I>) =>
	HttpServerRequest.schemaBodyJson(schema, STRICT).pipe(
		Effect.mapError((error) =>
			Schema.isSchemaError(error)
				? fail(
						"usage",
						`The note wasn't saved: ${issueLine(error)}.`,
						"Fix the note, then save it again.",
					)
				: fail("usage", "The note wasn't sent as JSON.", "Save it from the review page."),
		),
	);

/** Numbers the page counts from 1: sheets, slides. */
const Ordinal = Schema.NumberFromString.check(
	Schema.isInt({ message: "Expected a whole number" }),
	Schema.isGreaterThanOrEqualTo(1, { message: "Counted from 1" }),
);
/** The page adds `?v=` to pictures drawn again under the same name, so the browser loads them. */
const CacheBuster = { v: Schema.optionalKey(Schema.String) };

const SlugParam = Schema.Struct({ slug: Slug });

/** A beat's picture, by the beat's number (from 0) and the picture's hash. */
const BeatPictureParams = Schema.Struct({
	slug: Slug,
	n: Schema.NumberFromString.check(
		Schema.isInt({ message: "Expected a whole number" }),
		Schema.isGreaterThanOrEqualTo(0, { message: "Beats are counted from 0" }),
	),
	h: Schema.NonEmptyString,
});

/** An address with the picture's hash always names the same bytes. */
const PICTURE_BY_HASH = "private, max-age=31536000, immutable";

/** The page's posts, each as it shows them; one that can't be read comes with its error. */
const postsOnPage = (page: ReviewPage) =>
	Effect.flatMap(page.selected, (slugs) =>
		Effect.forEach(slugs, (slug) =>
			readPostView(page.ctx, slug).pipe(
				Effect.catch((error) => Effect.succeed({ slug, error: reportOf(error) })),
			),
		),
	);

/**
 * `draft check`'s findings on a post's draft, run once per draft: the agent's new render is when
 * they change. A note changes nothing they look at. Checked with the post's own brand, whose fonts
 * and sizes decide what fits.
 */
const makeChecks = (ctx: Context) =>
	Cache.make({
		capacity: 64,
		// Keyed `<slug> <draft hash>`, so a new render is a new entry.
		lookup: (slugAndHash: string) =>
			withPostBrand(draftCheck)
				.run({ post: slugAndHash.split(" ")[0] ?? "" }, ctx, { dryRun: false, confirmed: true })
				.pipe(
					Effect.match({
						onSuccess: ({ problems, skipped }) => ({ problems, skipped }),
						onFailure: (error) => {
							const report = reportOf(error);
							return report.problems === undefined
								? { problems: [], skipped: [report.message] }
								: { problems: report.problems, skipped: [] };
						},
					}),
				),
	});

/** A file's identity on disk, since a render renames a new file over the old one; none once gone. */
const stampOf = (path: string): string | undefined => {
	try {
		const stat = statSync(path);
		return `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
	} catch {
		return undefined;
	}
};

/**
 * The Mac's prompt as every open page hears of it, whichever server asked: its id and words while
 * it's open, null once it isn't. The id tells it from another with the same words. Named, so a page
 * that knows only changes to posts leaves it out.
 */
const promptEvents = (page: ReviewPage) =>
	Stream.fromEffectSchedule(
		page.ctx.ownerPrompt.open,
		Schedule.spaced(page.every ?? "1 second"),
	).pipe(
		Stream.changesWith((before, now) => before?.id === now?.id),
		Stream.map((open) => `event: asking\ndata: ${JSON.stringify(open ?? null)}\n\n`),
	);

/** The routes of `page`, under its token. */
const routesOf = (page: ReviewPage) =>
	Effect.gen(function* () {
		const checks = yield* makeChecks(page.ctx);
		// Per post, the draft file's identity when the page first asked for it at a revision.
		const draftsSeen = yield* Ref.make(
			new Map<string, { hash: string; revision: number; stamp: string }>(),
		);

		/**
		 * Whether the draft file on disk is still the one `post.json` records as `hash`. `draft render`
		 * renames the new file in before it records its hash, so for a moment the name holds another
		 * video while the revision stays put. Once the revision moves on with the same hash (a render
		 * that made the same bytes, or a note), the file then on disk is that draft.
		 */
		const isDraftOf = (slug: string, hash: string, revision: number, path: string) =>
			Ref.modify(draftsSeen, (seen) => {
				const stamp = stampOf(path);
				if (stamp === undefined) return [false, seen] as const;
				const known = seen.get(slug);
				if (known?.hash === hash && known.revision === revision) {
					return [known.stamp === stamp, seen] as const;
				}
				return [true, new Map(seen).set(slug, { hash, revision, stamp })] as const;
			});

		/**
		 * A route serving one of a post's files: `schema` decodes its path and query, `wantedOf` says
		 * which file they name, and `askedHash` the draft hash the page asked for, if any.
		 */
		const fileRoute = <A extends { readonly slug: string }, I extends RouteInput>(
			path: `/${string}`,
			schema: Schema.Codec<A, I>,
			wantedOf: (params: A) => ServedFile,
			askedHash: (params: A) => string | undefined = () => undefined,
		) =>
			HttpRouter.route("GET", `/files/:slug${path}`, (request) =>
				Effect.gen(function* () {
					const params = yield* routeParams(schema);
					const slug = yield* onPage(page, params.slug);
					const wanted = wantedOf(params);
					const post = yield* readPost(page.ctx, slug);
					const dir = postDir(page.ctx, slug);
					const file = servedFileOf(post, dir, wanted);
					if (file === undefined) return HttpServerResponse.empty({ status: 404 });
					if (wanted.kind === "draft") {
						const hash = askedHash(params);
						const shown =
							hash !== undefined &&
							hash === post.draft?.hash &&
							(yield* isDraftOf(slug, hash, post.revision, join(dir, file)));
						// The page asked for another draft than the one on disk: it reads the post again.
						if (!shown) return HttpServerResponse.empty({ status: 409 });
					}
					return yield* serveFromPost(dir, file, request);
				}).pipe(Effect.catch((error) => Effect.succeed(errorResponse(error)))),
			);

		return [
			HttpRouter.route("GET", "/", HttpServerResponse.html(PAGE_HTML)),
			HttpRouter.route("GET", "/enrol", HttpServerResponse.html(ENROL_HTML)),
			HttpRouter.route(
				"GET",
				"/enrol.js",
				HttpServerResponse.text(ENROL_JS, { contentType: "text/javascript" }),
			),
			...decidingRoutes(page),
			HttpRouter.route(
				"GET",
				"/page.js",
				HttpServerResponse.text(PAGE_JS, { contentType: "text/javascript" }),
			),
			HttpRouter.route(
				"GET",
				"/page.css",
				HttpServerResponse.text(PAGE_CSS, { contentType: "text/css" }),
			),

			HttpRouter.route(
				"GET",
				"/api/posts",
				answer(
					Effect.all({ posts: postsOnPage(page), deciding: decidingState(page) }).pipe(
						Effect.map(({ posts, deciding }) => ({ posts, ...deciding })),
					),
				),
			),

			// One post, read again when the change stream names it: the page reads only what changed.
			HttpRouter.route(
				"GET",
				"/api/posts/:slug",
				answer(
					Effect.gen(function* () {
						const { slug } = yield* routeParams(SlugParam);
						yield* onPage(page, slug);
						return yield* readPostView(page.ctx, slug).pipe(
							Effect.catch((error) => Effect.succeed({ slug, error: reportOf(error) })),
						);
					}),
				),
			),

			HttpRouter.route(
				"GET",
				"/api/posts/:slug/checks",
				answer(
					Effect.gen(function* () {
						const { slug } = yield* routeParams(SlugParam);
						yield* onPage(page, slug);
						const post = yield* readPost(page.ctx, slug);
						if (post.draft === undefined) return { problems: [], skipped: [] };
						return yield* Cache.get(checks, `${slug} ${post.draft.hash}`);
					}),
				),
			),

			HttpRouter.route(
				"GET",
				"/api/events",
				Effect.succeed(
					HttpServerResponse.stream(
						watchChanges(page.ctx, page.selected, page.every).pipe(
							Stream.map((changes) => `data: ${JSON.stringify(changes)}\n\n`),
							Stream.merge(promptEvents(page)),
							// A comment now and then keeps the connection open through idle minutes.
							Stream.merge(Stream.tick("15 seconds").pipe(Stream.map(() => ": still here\n\n"))),
							Stream.encodeText,
						),
						{ contentType: "text/event-stream", headers: { "Cache-Control": "no-store" } },
					),
				),
			),

			HttpRouter.route(
				"POST",
				"/api/posts/:slug/notes",
				answer(
					Effect.gen(function* () {
						const { slug } = yield* routeParams(SlugParam);
						yield* onPage(page, slug);
						return yield* addDraftNote(page.ctx, slug, yield* noteBody(DraftNoteBody));
					}),
				),
			),

			HttpRouter.route(
				"POST",
				"/api/posts/:slug/slide-notes",
				answer(
					Effect.gen(function* () {
						const { slug } = yield* routeParams(SlugParam);
						yield* onPage(page, slug);
						return yield* addSlideNote(page.ctx, slug, yield* noteBody(SlideNoteBody));
					}),
				),
			),

			fileRoute(
				"/draft",
				Schema.Struct({ slug: Slug, h: Schema.NonEmptyString }),
				() => ({ kind: "draft" }),
				({ h }) => h,
			),
			fileRoute(
				"/sheets/:n",
				Schema.Struct({ slug: Slug, n: Ordinal, ...CacheBuster }),
				({ n }) => ({
					kind: "sheet",
					n,
				}),
			),
			HttpRouter.route("GET", "/files/:slug/beats/:n", (request) =>
				Effect.gen(function* () {
					const { slug, n, h } = yield* routeParams(BeatPictureParams);
					yield* onPage(page, slug);
					const post = yield* readPost(page.ctx, slug);
					const image = post.beats?.items.find((beat) => beat.index === n)?.image;
					const dir = postDir(page.ctx, slug);
					const file = servedFileOf(post, dir, { kind: "beat", n });
					// Only the picture the page asked for, so the browser may keep it for good under its hash.
					if (file === undefined || image?.hash !== h)
						return HttpServerResponse.empty({ status: 404 });
					return yield* serveFromPost(dir, file, request, PICTURE_BY_HASH);
				}).pipe(Effect.catch((error) => Effect.succeed(errorResponse(error)))),
			),
			fileRoute(
				"/slides/:platform/:n",
				Schema.Struct({ slug: Slug, platform: CarouselPlatform, n: Ordinal, ...CacheBuster }),
				({ platform, n }) => ({ kind: "slide", platform, n }),
			),
			fileRoute(
				"/covers/:platform",
				Schema.Struct({ slug: Slug, platform: CoverPlatform, ...CacheBuster }),
				({ platform }) => ({ kind: "cover", platform }),
			),
		] as const;
	});

/** A note on the draft, as the page sends it: the paused time, the text, the draft it was on. */
const DraftNoteBody = Schema.Struct({
	seconds: Schema.Finite.check(
		Schema.isGreaterThanOrEqualTo(0, { message: "A moment can't come before the start" }),
	),
	text: NoteText,
	draftHash: Schema.NonEmptyString,
});

/** A note on one platform's slide, from the render the page showed. */
const SlideNoteBody = Schema.Struct({
	platform: CarouselPlatform,
	slide: Schema.Int.check(
		Schema.isGreaterThanOrEqualTo(1, { message: "Slides are counted from 1" }),
	),
	render: Schema.NonEmptyString,
	text: NoteText,
});

/**
 * The whole page as a router layer: the guard, then the routes under the token. `ports` (the
 * renderer that `draft check` and next steps need) go to the checks' cache when it's built and,
 * with Node's files, to each request.
 */
export const reviewPageLayer = (page: ReviewPage, ports: Layer.Layer<Ports>) =>
	Layer.mergeAll(
		HttpRouter.addAll(routesOf(page), { prefix: `/${page.token}` }).pipe(
			HttpRouter.provideRequest(Layer.mergeAll(NodeHttpServer.layerHttpServices, ports)),
			Layer.provide(ports),
		),
		guardLayer(page),
		Layer.effectDiscard(Effect.forkScoped(notifyNewDecisions(page))).pipe(Layer.provide(ports)),
	);

/** How often the inbox is counted for a notification. */
const NOTIFY_EVERY = "10 seconds";

/**
 * While the page is served, a desktop notification each time more decisions wait than before:
 * that's when the user is away from the page. Counting fails quietly; the page itself says why.
 */
const notifyNewDecisions = (page: ReviewPage) =>
	Effect.gen(function* () {
		const notifier = yield* Notifier;
		const count = Effect.flatMap(page.selected, (slugs) => readInbox(page.ctx, slugs)).pipe(
			Effect.map((inbox) => inbox.entries.length),
			Effect.orElseSucceed(() => 0),
		);
		const lastCount = yield* Ref.make(yield* count);

		yield* Effect.sleep(NOTIFY_EVERY).pipe(
			Effect.andThen(count),
			Effect.flatMap((now) =>
				Effect.flatMap(Ref.getAndSet(lastCount, now), (before) =>
					now > before
						? notifier.notify(
								"shorts-studio",
								`${now} ${now === 1 ? "decision waits" : "decisions wait"} for you on the review page.`,
							)
						: Effect.void,
				),
			),
			Effect.forever,
		);
	});
