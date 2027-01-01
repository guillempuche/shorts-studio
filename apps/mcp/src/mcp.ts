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

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { ClipTools, ErrorReport, reportOf } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import {
	fullNames,
	type Picture,
	shortNameLine,
	shortNamesIn,
	toolInputSchema,
} from "@shorts-studio/manifest";
import type { Ports } from "@shorts-studio/usecases/app-ports";
import { afterDryRun, needsConfirmation, runModeOf } from "@shorts-studio/usecases/confirm";
import type { AppOperation } from "@shorts-studio/usecases/operations/index";
import { Array as Arr, Effect, Layer, Schema } from "effect";
import { McpProtocol, McpSchema, McpServer, Tool, Toolkit } from "effect/ai";
import { SERVED_SKILLS } from "./skills.generated.ts";

export const SERVER_INSTRUCTIONS = [
	"shorts-studio turns audio into vertical short videos (Reels, TikTok, Shorts) from AI images timed to the audio.",
	"Start with post_list or post_show: post_show always returns `next`, the exact step to take.",
	"When the user could mean several posts, ask which one before you change any.",
	"Approving a script, reviewing a draft or slides and picking a look or an image are the user's decisions, and no tool makes them. They decide on the review page: on a `review_serve` step, call it, send the user the address it gives and what to decide there, then follow its next step until they have.",
	"Tools that spend money take dryRun: call them with dryRun first and show the user the estimate. Only once the user has seen it, call again with yes: true; without yes, a call that would spend stops with needs-confirmation and spends nothing. For a post's images (not the looks tried first), voice-over or music, an estimate shown before the user approved the script isn't their yes: show it again before you call with yes: true. Transcription is the exception: audio_transcribe and source_transcribe take no yes and spend at once unless dryRun is set, so call them with dryRun first too and tell the user the estimate, usually under a cent per recording.",
	"Fixes name CLI commands: `noun verb --some-flag` is the tool noun_verb with someFlag. An error's `nextSteps` give the tool and its arguments; a step marked `or` is another way to do the one before, so offer the first and keep the other for when they'd rather. A step by `user` is the user's to take, so ask them. If it has a `cli`, only they can run it: first settle with them anything in `<…>`, then give them the command whole.",
	"The daily loop, step by step, is the skill at skill://shorts-studio/make-shorts/SKILL.md: read it as a resource if your client doesn't list skills.",
	"When the person has never edited a video or has no video words, or post_show says the post's mode is storyteller, read skill://shorts-studio/storyteller/SKILL.md too, before you answer them: it says how to talk with them and offer looks.",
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

/** A picture as MCP image content. Fails when it can't be read: each caller decides what to show. */
const imageContent = (file: string) =>
	Effect.map(
		Effect.tryPromise(() => readFile(file)),
		(bytes) => ({
			type: "image" as const,
			data: new Uint8Array(bytes),
			mimeType: MIME_TYPES[file.split(".").at(-1) ?? ""] ?? "application/octet-stream",
		}),
	);

/** `pictures` as they are. One that can't be read is left out: its path is in the result. */
const imageContents = (pictures: ReadonlyArray<Picture>) =>
	Effect.forEach(pictures, ({ file }) => Effect.option(imageContent(file))).pipe(
		Effect.map(Arr.getSomes),
	);

type AddTool = McpServer.McpServer["Service"]["addTool"];
type ToolRegistration = Parameters<AddTool>[0];

/**
 * How many characters one result's looks may take, as the base64 a client gets. Claude's guide to
 * connectors gives about 150,000 for a tool result (https://claude.com/docs/connectors/building).
 * It doesn't say whether pictures count, so this assumes they do and leaves room for the JSON.
 */
export const LOOKS_MAX_CHARS = 120_000;

/** The sizes tried until every look fits, as shares of the size asked for: 1024, 768, 512, 384. */
const SMALLER = [0.75, 0.5, 0.375] as const;

/**
 * The sizes tried next for up to `ALWAYS_SHOWN` looks: 320, 256, 192, 128. One world has at most
 * three scenes, and an offer three looks, so whoever asks for one world or one offer sees them all
 * at once, to compare.
 */
const SMALLEST = [0.3125, 0.25, 0.1875, 0.125] as const;
const ALWAYS_SHOWN = 3;

const textContent = (line: string) => ({ type: "text" as const, text: line });
const nameOf = ({ file, label }: Picture): string => label ?? basename(file);

/** What stands in for a look that couldn't be copied: the full picture is too big to send instead. */
const notShown = (picture: Picture) =>
	textContent(`${nameOf(picture)}: its picture couldn't be prepared. The file is ${picture.file}`);

/** `picture` with its copy, written to `file`: no `image` when it couldn't be made or read. */
const smallCopy = (picture: Picture, file: string, size: number, clips: ClipTools["Service"]) =>
	Effect.gen(function* () {
		const image = yield* clips.photo(picture.file, file, size).pipe(
			Effect.andThen(imageContent(file)),
			Effect.orElseSucceed(() => undefined),
		);
		// Base64 takes 4 characters for every 3 bytes.
		return { picture, image, chars: Math.ceil((image?.data.length ?? 0) / 3) * 4 };
	});
type SmallCopy = Effect.Success<ReturnType<typeof smallCopy>>;

/** `copies` as a result shows them: each after its label, and those with no room left named last. */
const lookContents = (copies: ReadonlyArray<SmallCopy>) => {
	// One that couldn't be copied takes no room, so it's never among the ones left out.
	const [, placed] = Arr.mapAccum(copies, LOOKS_MAX_CHARS, (room, copy) => {
		const fits = copy.chars <= room;
		return [fits ? room - copy.chars : room, { ...copy, fits }];
	});
	const contents = placed
		.filter(({ fits }) => fits)
		.flatMap(({ picture, image }) =>
			image === undefined ? [notShown(picture)] : [textContent(`${nameOf(picture)}:`), image],
		);
	const leftOut = placed.filter(({ fits }) => !fits);
	if (leftOut.length === 0) return contents;
	const lines = [
		"Not shown, since they'd make this result too big:",
		...leftOut.map(({ picture }) => `${nameOf(picture)}: ${picture.file}`),
	];
	return [...contents, textContent(lines.join("\n"))];
};

/**
 * `pictures` as image content, each after its label: copies of one size, at most `longSide` pixels
 * on their long side and smaller until together they fit `LOOKS_MAX_CHARS`. One that couldn't be
 * copied, or still doesn't fit, is named instead, so a look never passes for another.
 */
const smallImageContents = (
	pictures: ReadonlyArray<Picture>,
	longSide: number,
	clips: ClipTools["Service"],
) =>
	Effect.gen(function* () {
		const dir = yield* Effect.acquireRelease(
			Effect.tryPromise(() => mkdtemp(join(tmpdir(), "shorts-mcp-"))),
			(made) => Effect.ignore(Effect.tryPromise(() => rm(made, { recursive: true }))),
		);
		const copiesWithin = (size: number) =>
			Effect.forEach(
				pictures,
				(picture, i) => {
					const file = join(dir, `${size}-${i}-${basename(picture.file)}`);
					return smallCopy(picture, file, size, clips);
				},
				{ concurrency: 4 },
			);

		let copies = yield* copiesWithin(longSide);
		const shares = pictures.length > ALWAYS_SHOWN ? SMALLER : [...SMALLER, ...SMALLEST];
		for (const share of shares) {
			if (copies.reduce((sum, { chars }) => sum + chars, 0) <= LOOKS_MAX_CHARS) break;
			copies = yield* copiesWithin(Math.round(longSide * share));
		}
		return lookContents(copies);
	}).pipe(
		// Removes the folder once the copies are read.
		Effect.scoped,
		Effect.orElseSucceed(() => pictures.map(notShown)),
	);

/** `result` with the pictures `op` names in it after its JSON; `result` as it was if any step fails. */
const appendPictures = (
	op: AppOperation,
	result: McpSchema.CallToolResult,
	clips: ClipTools["Service"],
) =>
	Effect.gen(function* () {
		const output = yield* Schema.decodeUnknownEffect(op.output)(result.structuredContent);
		const pictures = op.pictures?.(output) ?? [];
		if (pictures.length === 0) return result;
		const contents =
			op.picturesLongSide === undefined
				? yield* imageContents(pictures)
				: yield* smallImageContents(pictures, op.picturesLongSide, clips);
		return new McpSchema.CallToolResult({ ...result, content: [...result.content, ...contents] });
	}).pipe(Effect.orElseSucceed(() => result));

/**
 * `registration` with the pictures its operation's result names added after the result's JSON, so
 * an agent sees them without reading files. Errors and input requests are left as they are.
 */
const withPictures =
	(op: AppOperation, clips: ClipTools["Service"]) =>
	(registration: ToolRegistration): ToolRegistration => ({
		...registration,
		handle: (payload: unknown) =>
			Effect.flatMap(registration.handle(payload), (result) =>
				result instanceof McpSchema.CallToolResult && result.isError !== true
					? appendPictures(op, result, clips)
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
			const clips = yield* ClipTools;
			const byName = new Map(ops.map((op) => [op.name, op]));
			const addTool: AddTool = (registration) => {
				const op = byName.get(registration.tool.name);
				if (op === undefined) return server.addTool(registration);
				const named = withShortNames(op, ctx)(registration);
				return server.addTool(op.pictures === undefined ? named : withPictures(op, clips)(named));
			};
			yield* McpServer.registerToolkit(toolkit).pipe(
				Effect.provideService(McpServer.McpServer, McpServer.McpServer.of({ ...server, addTool })),
			);
		}),
	);

/**
 * The toolkit and its handlers, and the skills, as one registration layer for any MCP transport.
 * The ports and the brand are read once, when the server starts, and every tool call shares them.
 * `brandNow` is left out so the review page keeps that brand too: with a newer one, it would ask
 * the user to approve a voice these tools don't use.
 */
export const mcpRegistrations = (
	operations: ReadonlyArray<AppOperation>,
	{ brandNow: _, ...ctx }: Context,
) => {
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
						const mode = runModeOf(op, asked, "mcp");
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
	});
