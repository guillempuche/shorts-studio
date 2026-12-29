#!/usr/bin/env node
// The entry point: parse the arguments, run the command, set the exit code.
//
// `NodeRuntime.runMain` interrupts the program on Ctrl-C or SIGTERM. The cleanup steps then run
// (locks are released, child processes stopped), and an interrupted run exits 130. A usage error
// exits 2, not Effect's default 1, so scripts can tell "you called it wrong" from "it failed".

import * as NodeRuntime from "@effect/platform-node-shared/NodeRuntime";
import { exitCodeOf } from "@shorts-studio/kernel";
import { mcpServerLayer } from "@shorts-studio/mcp/mcp";
import { providersLayer } from "@shorts-studio/providers/index";
import { isCompiledBinary, makeContext, resolvePaths } from "@shorts-studio/providers/node";
import { configCheck } from "@shorts-studio/usecases/operations/config";
import { operations } from "@shorts-studio/usecases/operations/index";
import { updateFile } from "@shorts-studio/usecases/update-check";
import { Cause, Effect, Exit, Layer, Logger, Runtime } from "effect";
import { CliError, Command } from "effect/cli";
import pkg from "../package.json" with { type: "json" };
import { aliasCommand, cliOutput, jsonRequested, nounCommands, root } from "./cli.ts";
import { platform } from "./platform.ts";
import { passkeyCommand } from "./review-passkey.ts";
import { closePage, postWatchCommand, reviewServe } from "./review-serve.ts";
import {
	installDirOf,
	noticeAtExit,
	recheckWhileRunning,
	runCheck,
	startCheckIfStale,
	startDetachedCheck,
	UPDATE_CHECK_CHILD,
	updatesOn,
} from "./update-notice.ts";

// The release bumps package.json alone (.release-it.json), so the CLI reads its version there.
export const VERSION = pkg.version;

const updateCheckFile = updateFile(resolvePaths(process.env).cache);

// The detached update check (./update-notice.ts): ask GitHub, record the answer, and stop.
if (process.env[UPDATE_CHECK_CHILD]) {
	await runCheck(updateCheckFile, fetch, Date.now);
	process.exit(0);
}

const checksUpdates = updatesOn(process.env, isCompiledBinary());
// Reads one small file; the check itself runs apart, so no run waits for the network.
if (checksUpdates) startCheckIfStale(updateCheckFile, Date.now(), startDetachedCheck);

const installDir = installDirOf(process.execPath, process.platform, process.env);
const ctx = checksUpdates
	? { ...makeContext(), release: { current: VERSION, installDir } }
	: makeContext();
const ports = providersLayer(ctx);
// `review serve` is the CLI app's own, since it serves the page from this process; MCP gets it too.
const allOperations = operations.flatMap((op) =>
	op.name === "review_wait" ? [reviewServe(ports), op] : [op],
);

const mcp = Command.make("mcp").pipe(
	Command.withDescription("Model Context Protocol server for AI agents"),
	Command.withSubcommands([
		Command.make("serve", {}, () =>
			Effect.scoped(
				Effect.gen(function* () {
					if (checksUpdates) yield* recheckWhileRunning(updateCheckFile, startDetachedCheck);
					return yield* Layer.launch(mcpServerLayer(allOperations, ctx, VERSION));
				}),
			),
		).pipe(Command.withDescription("Serve every tool over stdio (point your MCP client here)")),
	]),
);

const json = jsonRequested(process.argv);

// A group of commands given no command (`post`) shows its help and exits 0, but with --json it
// has printed a usage error, so it exits as one.
const isUsageError = (error: unknown): boolean =>
	CliError.isCliError(error) && (error._tag !== "ShowHelp" || error.errors.length > 0 || json);

const servesMcp = process.argv[2] === "mcp";

const teardown: Runtime.Teardown = (exit, onExit) => {
	if (checksUpdates) {
		noticeAtExit({
			file: updateCheckFile,
			current: VERSION,
			now: Date.now(),
			succeeded: Exit.isSuccess(exit),
			programReads: json || servesMcp || !process.stderr.isTTY,
			platform: process.platform,
			installDir,
			write: (text) => process.stderr.write(text),
		});
	}
	if (Exit.isFailure(exit) && isUsageError(Cause.squash(exit.cause))) onExit(exitCodeOf("usage"));
	else Runtime.defaultTeardown(exit, onExit);
};

root.pipe(
	Command.withSubcommands([
		...nounCommands<ReturnType<typeof postWatchCommand> | ReturnType<typeof passkeyCommand>>(
			allOperations,
			ctx,
			{
				post: [postWatchCommand(ctx, ports)],
				review: [passkeyCommand(ctx, ports)],
			},
		),
		aliasCommand(configCheck, ctx, "doctor"),
		mcp,
	]),
	Command.run({ version: VERSION }),
	Effect.ensuring(closePage),
	Effect.provide(Layer.mergeAll(platform, ports, cliOutput(process.argv))),
	// What runMain would report, reported here instead so it goes to stderr: stdout holds only
	// results and MCP messages.
	Effect.tapCause((cause) =>
		Cause.hasInterruptsOnly(cause) || !Runtime.getErrorReported(Cause.squash(cause))
			? Effect.void
			: Effect.logError(cause),
	),
	Effect.provideService(Logger.LogToStderr, true),
	(program) => NodeRuntime.runMain(program, { teardown, disableErrorReporting: true }),
);
