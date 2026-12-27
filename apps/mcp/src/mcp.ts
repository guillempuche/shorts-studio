// The MCP server: every operation whose surface is `cli-and-mcp` becomes a tool with the same
// name (`post_create`). Its parameters match the CLI flags, in camelCase.
//
// A failed operation comes back as the tool's JSON result with `isError: true` and the same
// `{ code, message, fix }` the CLI prints, so an agent always gets the next step. Arguments that
// don't match the tool's Schema get Effect's own error instead, before any operation runs.
//
// Spending tools take `dryRun`, and `yes` when the CLI needs `--yes`: without it, a run that would
// spend stops after its dry run, with the estimate and the step to confirm (`confirm.ts`), as on
// the CLI. The client's approval prompt, where it has one, comes on top.

import { readFile } from "node:fs/promises";
import { ErrorReport, reportOf } from "@shorts-studio/kernel";
import type { Ports } from "@shorts-studio/usecases/app-ports";
import { afterDryRun, needsConfirmation } from "@shorts-studio/usecases/confirm";
import type { Context } from "@shorts-studio/usecases/context";
import { type RunMode, toolInputSchema } from "@shorts-studio/usecases/operation";
import type { AppOperation } from "@shorts-studio/usecases/operations/index";
import { fullNames, shortNameLine, shortNamesIn } from "@shorts-studio/usecases/post-names";
import { Effect, Layer, Logger, Schema } from "effect";
import { McpProtocol, McpSchema, McpServer, Tool, Toolkit } from "effect/ai";
import { SERVED_SKILLS } from "./skills.generated.ts";

export const SERVER_INSTRUCTIONS = [
	"shorts-studio turns audio into vertical short videos (Reels, TikTok, Shorts) from AI images timed to the audio.",
	"Start with post_list or post_show: post_show always returns `next`, the exact step to take.",
	"Approving a script or a draft is the user's decision and isn't available as a tool.",
	"Tools that spend money take dryRun: call them with dryRun first and show the user the estimate. Only once the user has seen it, call again with yes: true; without yes, a call that would spend stops with needs-confirmation and spends nothing.",
	"Fixes name CLI commands: `noun verb --some-flag` is the tool noun_verb with someFlag. An error's `nextSteps` give the tool and its arguments; a step by `user` is the user's to take, so ask them.",
	"The daily loop, step by step, is the skill at skill://shorts-studio/make-shorts/SKILL.md: read it as a resource if your client doesn't list skills.",
].join(" ");

/** Where each skill's files are served: `shorts-studio/` first, so links between skills resolve. */
export const skillUri = (name: string): string => `skill://shorts-studio/${name}/SKILL.md`;

/** The skills the server publishes (MCP Skills extension), each file also a plain resource. */
const skillsLayer = Layer.effectDiscard(
	Effect.forEach(
		SERVED_SKILLS,
		({ name, files }) => McpServer.registerSkill({ uri: skillUri(name), files }),
		{ discard: true },
	),
);

export const mcpOperations = (
	operations: ReadonlyArray<AppOperation>,
): ReadonlyArray<AppOperation> => operations.filter((op) => op.surface === "cli-and-mcp");

// Every tool, one with no parameters too, refuses a field it doesn't take (see toolInputSchema).
const parametersOf = (op: AppOperation) => toolInputSchema(op);

const toTool = (op: AppOperation) =>
	Tool.make(op.name, {
		description: op.description,
		parameters: parametersOf(op),
		success: op.output,
		failure: ErrorReport,
		failureMode: "return",
	})
		.annotate(Tool.Readonly, op.hints.readonly)
		.annotate(Tool.Destructive, op.hints.destructive)
		.annotate(Tool.Idempotent, op.hints.idempotent)
		.annotate(Tool.OpenWorld, op.hints.openWorld)
		// Published with `additionalProperties: false`, which toolInputSchema already enforces.
		.annotate(Tool.Strict, true);

const MIME_TYPES: Readonly<Record<string, string>> = { jpg: "image/jpeg", png: "image/png" };

/** A picture as MCP image content, or nothing when it can't be read: the path is in the result. */
const imageContent = (file: string) =>
	Effect.tryPromise(() => readFile(file)).pipe(
		Effect.map((bytes) => [
			{
				type: "image" as const,
				data: new Uint8Array(bytes),
				mimeType: MIME_TYPES[file.split(".").at(-1) ?? ""] ?? "application/octet-stream",
			},
		]),
		Effect.orElseSucceed(() => []),
	);

type AddTool = McpServer.McpServer["Service"]["addTool"];
type ToolRegistration = Parameters<AddTool>[0];

/** `result` with the pictures `op` names in it after its JSON; `result` as it was if any step fails. */
const appendPictures = (op: AppOperation, result: McpSchema.CallToolResult) =>
	Schema.decodeUnknownEffect(op.output)(result.structuredContent).pipe(
		Effect.flatMap((output) => Effect.forEach(op.pictures?.(output) ?? [], imageContent)),
		Effect.map(
			(images) =>
				new McpSchema.CallToolResult({
					...result,
					content: [...result.content, ...images.flat()],
				}),
		),
		Effect.orElseSucceed(() => result),
	);

/**
 * `registration` with the pictures its operation's result names added after the result's JSON, so
 * an agent sees them without reading files. Errors and input requests are left as they are.
 */
const withPictures =
	(op: AppOperation) =>
	(registration: ToolRegistration): ToolRegistration => ({
		...registration,
		handle: (payload: unknown) =>
			Effect.flatMap(registration.handle(payload), (result) =>
				result instanceof McpSchema.CallToolResult && result.isError !== true
					? appendPictures(op, result)
					: Effect.succeed(result),
			),
	});

/**
 * `registration` with a line after the result's JSON, or the error's, for each post its input named
 * without the date, saying which post it was.
 */
const withShortNames =
	(op: AppOperation, ctx: Context) =>
	(registration: ToolRegistration): ToolRegistration => ({
		...registration,
		handle: (payload: unknown) =>
			Effect.gen(function* () {
				// Before the run: a fork may be named like its source, and then two posts have the name.
				const shortNames = yield* shortNamesIn(op, payload, ctx);
				const result = yield* registration.handle(payload);
				if (shortNames.length === 0 || !(result instanceof McpSchema.CallToolResult)) return result;
				const text = shortNames.map(shortNameLine).join("\n");
				return new McpSchema.CallToolResult({
					...result,
					content: [...result.content, { type: "text", text }],
				});
			}),
	});

/**
 * Registers `toolkit` through a server whose `addTool` adds what goes after a result's JSON: the
 * posts named without their date, and the pictures of the operations that name them. The tools
 * keep the toolkit's schemas, decoding and errors.
 */
const registerWithExtras = <Tools extends Record<string, Tool.Any>>(
	toolkit: Toolkit.Toolkit<Tools>,
	ops: ReadonlyArray<AppOperation>,
	ctx: Context,
) =>
	Layer.effectDiscard(
		Effect.gen(function* () {
			const server = yield* McpServer.McpServer;
			const byName = new Map(ops.map((op) => [op.name, op]));
			const addTool: AddTool = (registration) => {
				const op = byName.get(registration.tool.name);
				if (op === undefined) return server.addTool(registration);
				const named = withShortNames(op, ctx)(registration);
				return server.addTool(op.pictures === undefined ? named : withPictures(op)(named));
			};
			yield* McpServer.registerToolkit(toolkit).pipe(
				Effect.provideService(McpServer.McpServer, McpServer.McpServer.of({ ...server, addTool })),
			);
		}),
	);

/**
 * The toolkit and its handlers, and the skills, as one registration layer for any MCP transport.
 * The ports are built once, when the server starts, and every tool call shares them.
 */
export const mcpRegistrations = (operations: ReadonlyArray<AppOperation>, ctx: Context) => {
	const ops = mcpOperations(operations);
	const toolkit = Toolkit.make(...ops.map(toTool));
	const handlers = Effect.gen(function* () {
		const services = yield* Effect.context<Ports>();
		return toolkit.of(
			Object.fromEntries(
				ops.map((op) => [
					op.name,
					// The input arrives decoded through the tool's Schema, so a boolean left out is false.
					({ dryRun, yes, ...args }: Record<string, unknown>) => {
						const asked = { dryRun: dryRun === true, yes: yes === true };
						const unconfirmed = needsConfirmation(op, asked);
						const mode: RunMode = {
							dryRun: asked.dryRun || unconfirmed,
							// A tool with needsYes false, such as transcription, runs without yes, as on the CLI.
							confirmed: asked.yes || op.needsYes === false,
							via: "mcp",
						};
						return Effect.gen(function* () {
							// Here too, so what an unconfirmed run leads to names its post in full.
							const { input } = yield* fullNames(op, args, ctx, mode);
							const planned = yield* op.run(input, ctx, mode);
							if (!unconfirmed) return planned;
							const { result, error } = yield* afterDryRun(op, op.name, input, planned, ctx, "mcp");
							return error === undefined ? result : yield* error;
						}).pipe(Effect.mapError(reportOf), Effect.provide(services));
					},
				]),
			),
		);
	});
	return Layer.mergeAll(
		registerWithExtras(toolkit, ops, ctx).pipe(Layer.provide(toolkit.toLayer(handlers))),
		skillsLayer,
	);
};

/**
 * The MCP versions the server speaks, newest first; the tests run on each. A 2026-07-28 client
 * sends no `initialize`. A client that does gets the version it asks for if it's listed, and
 * 2025-11-25 otherwise, whatever the order: `initialize` never picks the stateless 2026-07-28.
 */
export const MCP_PROTOCOLS = [
	McpProtocol.v2026_07_28,
	McpProtocol.v2025_11_25,
	McpProtocol.v2025_06_18,
] as const;

export const mcpServerLayer = (
	operations: ReadonlyArray<AppOperation>,
	ctx: Context,
	version: string,
) =>
	McpServer.layerStdio({
		name: "shorts-studio",
		version,
		instructions: SERVER_INSTRUCTIONS,
		protocols: MCP_PROTOCOLS,
		registrations: mcpRegistrations(operations, ctx),
	}).pipe(Layer.provideMerge(Layer.succeed(Logger.LogToStderr, true)));
