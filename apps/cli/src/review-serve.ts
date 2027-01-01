// `review serve`: the review page, on this machine. An agent may start it, from its shell or over
// MCP, and hand the user its address: the page records a decision only once the user confirmed it,
// with a passkey or on the Mac itself. It listens on 127.0.0.1 only, behind a token only this
// process knows, and is opened at `localhost`, where passkeys work. One page serves a process: over
// MCP it outlives the call that started it, a later call adds its posts to it, and it closes with
// the server.

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { fail, type ShortsError } from "@shorts-studio/kernel";
import type { Context, PostMemo } from "@shorts-studio/manifest";
import { defineOperation, existingPost, p, Stage, withPostNames } from "@shorts-studio/manifest";
import type { Ports } from "@shorts-studio/usecases/app-ports";
import { NextFields, nextFields } from "@shorts-studio/usecases/operations/post";
import { waitSteps } from "@shorts-studio/usecases/operations/review";
import { lastSeq } from "@shorts-studio/usecases/review-page/events";
import { readInbox } from "@shorts-studio/usecases/review-page/inbox";
import { makeNonces, RP_ID } from "@shorts-studio/usecases/review-page/signature";
import { Console, Deferred, Effect, Exit, Layer, Ref, Schema, Scope, Semaphore } from "effect";
import { Command } from "effect/cli";
import { HttpRouter, HttpServer } from "effect/http";
import { batchFlags, postsMatching, type Selection, selectPosts, textError } from "./cli.ts";
import type { Enrolment } from "./review-page/decide-routes.ts";
import { reviewPageLayer } from "./review-page/routes.ts";

/**
 * The posts the page shows, as an effect it runs again on every look. Posts named with `--post`
 * stay as named; `--day` and `--in-stage` take in posts that reach them later.
 */
const selectionOf = (ctx: Context, input: Selection) =>
	Effect.gen(function* () {
		const byGroup = input.day !== undefined || input.inStage !== undefined;
		if (input.post !== undefined || !byGroup) {
			const fixed = yield* selectPosts(ctx, input);
			// Nothing would ever be decided about a post that isn't there.
			yield* Effect.forEach(fixed, (slug) => existingPost(ctx, slug), { discard: true });
			return { describe: fixed.join(", "), selected: Effect.succeed(fixed) };
		}
		// Checked once now, so a day that doesn't exist fails here rather than on the page.
		yield* postsMatching(ctx, input);
		const criteria = [
			input.day === undefined ? "" : `of ${input.day}`,
			input.inStage === undefined ? "" : `at stage ${input.inStage}`,
		].filter(Boolean);
		return {
			describe: `posts ${criteria.join(" ")}, as they come`,
			selected: Effect.map(postsMatching(ctx, input), ({ slugs }) => slugs),
		};
	});

/** The port the server got: the one asked for, or the free one the system chose. */
const portOf = (server: HttpServer.HttpServer["Service"]): number =>
	server.address._tag === "UnixPathAddress" ? 0 : server.address.port;

/** A page being served: where, and what `review passkey add` needs to enrol through it. */
export interface ServedPage {
	readonly address: string;
	readonly port: number;
	readonly enrolment: Ref.Ref<Enrolment | undefined>;
}

/**
 * Listens on 127.0.0.1 at `port` (0: a free one) and serves the page of `selected` there until
 * interrupted. `started` gets the page once it listens.
 */
export const servePage = (options: {
	readonly ctx: Context;
	readonly ports: Layer.Layer<Ports>;
	readonly selected: Effect.Effect<ReadonlyArray<string>, ShortsError>;
	readonly port: number;
	/** False for the page that only enrols a passkey: there, the Mac never confirms. */
	readonly computerConfirms?: boolean;
	readonly started: (page: ServedPage) => Effect.Effect<void>;
}) =>
	Effect.gen(function* () {
		const token = randomBytes(32).toString("base64url");
		const server = yield* HttpServer.HttpServer;
		const port = portOf(server);
		const enrolment = yield* Ref.make<Enrolment | undefined>(undefined);
		const nonces = yield* makeNonces(options.ctx);
		yield* options.started({ address: `http://${RP_ID}:${port}/${token}/`, port, enrolment });
		const page = reviewPageLayer(
			{
				ctx: options.ctx,
				token,
				port,
				selected: options.selected,
				nonces,
				enrolment,
				computerConfirms: options.computerConfirms ?? true,
			},
			options.ports,
		);
		return yield* Layer.launch(
			HttpRouter.serve(page, { disableLogger: true, disableListenLog: true }).pipe(
				Layer.provide(Layer.succeed(HttpServer.HttpServer)(server)),
			),
		);
	}).pipe(
		Effect.provide(
			NodeHttpServer.layerServer(createServer, {
				host: "127.0.0.1",
				port: options.port,
				// Open event streams would hold Ctrl-C for 20 s otherwise.
				gracefulShutdownTimeout: "1 second",
			}),
		),
		// Only listening can fail this way: the port is taken or not allowed.
		Effect.catchTag("ServeError", () =>
			Effect.fail(
				fail(
					"conflict",
					`Port ${options.port} on 127.0.0.1 can't be used: another program may hold it.`,
					"Run review serve again without --port, and a free one is picked.",
				),
			),
		),
	);

// Module state, like `running` below: the page outlives the call that started it, not the program.
const pageScope = Scope.makeUnsafe();

/**
 * Stops the page and waits for the batch it is recording. The program runs this as it ends: a
 * signal would otherwise cut that batch off, and without a signal an open page would keep the
 * process alive.
 */
export const closePage = Effect.suspend(() => Scope.close(pageScope, Exit.void));

/**
 * Starts serving in the background and waits until it listens; a port that can't be used fails
 * here. The server runs apart from the caller, until `closePage`.
 */
export const startPage = (
	ctx: Context,
	ports: Layer.Layer<Ports>,
	selected: Effect.Effect<ReadonlyArray<string>, ShortsError>,
	port: number,
	options: { readonly computerConfirms?: boolean } = {},
) =>
	Effect.gen(function* () {
		const listening = yield* Deferred.make<ServedPage, ShortsError>();
		yield* Effect.forkIn(
			servePage({
				ctx,
				ports,
				selected,
				port,
				...options,
				started: (page) => Deferred.succeed(listening, page).pipe(Effect.asVoid),
			}).pipe(Effect.catch((error) => Deferred.fail(listening, error))),
			pageScope,
		);
		return yield* Deferred.await(listening);
	});

/** This process's page, once one was started, and every selection it serves. */
interface Running {
	readonly page: ServedPage;
	readonly selections: Ref.Ref<ReadonlyArray<Effect.Effect<ReadonlyArray<string>, ShortsError>>>;
}

// Module state, not a service: the page outlives the MCP call that started it, and every later
// call in the process must find it. The permit keeps two first calls from starting two pages.
let running: Running | undefined;
const starting = Semaphore.makeUnsafe(1);

/**
 * The posts the page has decoded, kept as module state too, so every selection it serves shares
 * one memo: each selection runs on every look and request, and a day or stage selection reads
 * every post in the folder.
 */
export const pagePostMemo: PostMemo = new Map();

/** Every post any selection names now, each once, in the order first named. */
const unionOf = (selections: Running["selections"]) =>
	Ref.get(selections).pipe(
		Effect.flatMap((all) => Effect.forEach(all, (selected) => selected)),
		Effect.map((slugs) => [...new Set(slugs.flat())]),
	);

/** This process's page, started on its first call; a later call adds `selected` to it. */
const openPage = (
	ctx: Context,
	ports: Layer.Layer<Ports>,
	selected: Effect.Effect<ReadonlyArray<string>, ShortsError>,
	port: number,
) =>
	Semaphore.withPermit(
		starting,
		Effect.gen(function* () {
			if (running !== undefined) {
				yield* Ref.update(running.selections, (all) => [...all, selected]);
				return running.page;
			}
			const selections = yield* Ref.make<
				ReadonlyArray<Effect.Effect<ReadonlyArray<string>, ShortsError>>
			>([selected]);
			const page = yield* startPage(ctx, ports, unionOf(selections), port);
			running = { page, selections };
			return page;
		}),
	);

/** What the user and the agent read once the page is up. The address carries the token. */
const startedLines = (o: {
	readonly address: string;
	readonly waiting: number;
	readonly showing: string;
	readonly next: string;
}) =>
	[
		`Review page: ${o.address}`,
		`Showing ${o.showing}: ${o.waiting} ${o.waiting === 1 ? "decision waits" : "decisions wait"} for you.`,
		"Open it in a browser on this machine. Ctrl-C stops it.",
		"You confirm your decisions there with Touch ID or your Mac's password, or with a passkey if you enrolled one. Where neither works, the page shows the terminal commands.",
		`Next: ${o.next}`,
	].join("\n");

/** `review serve`, for both the CLI and MCP: the page's address and how many decisions wait. */
export const reviewServe = (ports: Layer.Layer<Ports>) =>
	withPostNames(
		defineOperation({
			name: "review_serve",
			description:
				"Serve the review page on this machine and give its address, for the user to open: an inbox of everything waiting on them (scripts with their prompts and pictures, attempts, drafts, carousels), where they decide and edit. They confirm it themselves with Touch ID or their Mac's password, or a passkey; nothing is recorded without that, so never press its buttons for them. An agent may start it, from a shell in the background; over MCP it keeps running with the server, and calling again adds posts. Send the user the address, then follow its next step.",
			params: {
				post: p.optional(p.string("Post slugs to show, comma-separated")),
				day: p.optional(p.string("Show the posts of this day as they come: today or YYYY-MM-DD")),
				inStage: p.optional(
					p.literals(Stage.literals, "Show the posts at this stage as they come"),
				),
				port: p.optional(p.int("The port to listen on, on 127.0.0.1 (default: a free one)")),
			},
			output: Schema.Struct({
				address: Schema.String,
				/** Decisions waiting across the posts shown. */
				waiting: Schema.Int,
				showing: Schema.String,
				/** The last submission before the page opened: `review_wait` counts from it. */
				since: Schema.Int,
				...NextFields,
			}),
			surface: "cli-and-mcp",
			spends: false,
			keepsRunning: true,
			hints: { readonly: false, destructive: false, idempotent: true, openWorld: false },
			run: Effect.fn("review_serve")(function* (input, commandCtx) {
				const ctx: Context = { ...commandCtx, postMemo: pagePostMemo };
				const { describe, selected } = yield* selectionOf(ctx, input);
				// Before the address is out, so nothing the user submits falls between the two.
				const since = yield* lastSeq(ctx);
				const page = yield* openPage(ctx, ports, selected, input.port ?? 0);
				const slugs = yield* selected;
				const inbox = yield* readInbox(ctx, slugs);
				// review_wait can name one post only: for several, or a stage, it hears every submission.
				const [post] = input.post !== undefined && slugs.length === 1 ? slugs : [];
				return {
					address: page.address,
					waiting: inbox.entries.length,
					showing: describe,
					since,
					...nextFields(waitSteps({ post, day: input.day, since })),
				};
			}),
			render: (o) => startedLines(o),
		}),
	);

/** `post watch`, kept for a release: it runs `review serve` and says so. */
export const postWatchCommand = (ctx: Context, ports: Layer.Layer<Ports>) => {
	const op = reviewServe(ports);
	return Command.make(
		"watch",
		{ ...batchFlags, port: p.optional(p.int("The port to listen on, on 127.0.0.1")).flag("port") },
		(input) =>
			Console.error("! post watch is now review serve; this runs it.").pipe(
				Effect.andThen(
					op.run(
						{ post: input.post, day: input.day, inStage: input.inStage, port: input.port },
						ctx,
						{ dryRun: false, confirmed: true },
					),
				),
				Effect.tap((result) => Console.log(startedLines(result))),
				Effect.andThen(Effect.never),
				Effect.tapError((error: ShortsError) => Console.error(textError(error))),
			),
	).pipe(Command.withDescription("The old name of review serve, kept for a release."));
};
