// `post watch`: serves the review page on this machine until Ctrl-C. The user starts it in their
// own terminal, like their decisions: it hands out an address that can add notes to their posts.
// It listens on 127.0.0.1 only, on a free port, behind a token only this run knows.
//
// Not an operation: it has no result to print and no MCP tool, since it runs until stopped.

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { fail, type ShortsError } from "@shorts-studio/domain/errors";
import type { Context } from "@shorts-studio/usecases/context";
import { requireUser } from "@shorts-studio/usecases/inputs";
import { p } from "@shorts-studio/usecases/operation";
import type { Ports } from "@shorts-studio/usecases/ports";
import { Console, Effect, Layer } from "effect";
import { Command } from "effect/cli";
import { HttpRouter, HttpServer } from "effect/http";
import { batchFlags, postsMatching, type Selection, selectPosts, textError } from "./cli.ts";
import { reviewPageLayer } from "./review-page/routes.ts";

const COMMAND = "post watch";

const flags = {
	...batchFlags,
	port: p.optional(p.int("The port to listen on, on 127.0.0.1 (default: a free one)")).flag("port"),
};

/**
 * The posts the page shows, as an effect it runs again on every look. Posts named with `--post`
 * stay as named; `--day` and `--in-stage` take in posts that reach them later.
 */
const selectionOf = (ctx: Context, input: Selection) =>
	Effect.gen(function* () {
		const byGroup = input.day !== undefined || input.inStage !== undefined;
		if (input.post !== undefined || !byGroup) {
			const fixed = yield* selectPosts(ctx, input);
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

/** What the user reads once the page is up. The address carries the token: it's theirs. */
const startedLines = (address: string, describe: string): string =>
	[
		`Review page: ${address}`,
		"Open it in any browser on this machine, or in the Claude app's browser.",
		`Showing ${describe}. Ctrl-C stops it.`,
		"Anyone who has this address can add notes on this machine, so keep it to yourself.",
	].join("\n");

/**
 * Listens on 127.0.0.1 at `port` (0: a free one) and serves the page of `selected` there until
 * interrupted. `started` gets the page's address, token included, once it listens.
 */
export const servePage = (options: {
	readonly ctx: Context;
	readonly ports: Layer.Layer<Ports>;
	readonly selected: Effect.Effect<ReadonlyArray<string>, ShortsError>;
	readonly port: number;
	readonly started: (address: string) => Effect.Effect<void>;
}) =>
	Effect.gen(function* () {
		const token = randomBytes(32).toString("base64url");
		const server = yield* HttpServer.HttpServer;
		const port = portOf(server);
		yield* options.started(`http://127.0.0.1:${port}/${token}/`);
		const page = reviewPageLayer(
			{ ctx: options.ctx, token, port, selected: options.selected },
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
					"Run post watch again without --port, and a free one is picked.",
				),
			),
		),
	);

/** The command as the user typed it, for the refusal to name. */
const commandLine = (input: Selection & { readonly port?: number | undefined }): string =>
	[
		COMMAND,
		input.post === undefined ? "" : `--post ${input.post}`,
		input.day === undefined ? "" : `--day ${input.day}`,
		input.inStage === undefined ? "" : `--in-stage ${input.inStage}`,
		input.port === undefined ? "" : `--port ${input.port}`,
	]
		.filter(Boolean)
		.join(" ");

/** `post watch` itself: only the user starts it, then it serves until Ctrl-C. */
const watch = (
	ctx: Context,
	ports: Layer.Layer<Ports>,
	input: Selection & { readonly port?: number | undefined },
) =>
	Effect.gen(function* () {
		yield* requireUser(ctx, commandLine(input), "serves your posts for you to review", {
			ask: false,
		});
		const { describe, selected } = yield* selectionOf(ctx, input);
		return yield* servePage({
			ctx,
			ports,
			selected,
			port: input.port ?? 0,
			started: (address) => Console.log(startedLines(address, describe)),
		});
	});

/** `post watch`, for the `post` noun's commands. */
export const watchCommand = (ctx: Context, ports: Layer.Layer<Ports>) =>
	Command.make("watch", flags, (input) =>
		watch(ctx, ports, input).pipe(
			Effect.tapError((error: ShortsError) => Console.error(textError(error))),
		),
	).pipe(
		Command.withDescription(
			"Serve a review page on this machine: the draft with the beat on screen, the strip of beats, slides, covers and checks, refreshed as the agent renders again. Pause and press N to note a moment. CLI only, in your own terminal; deciding stays in post review.",
		),
	);
