import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fail } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import { defineOperation, postDir, readPost } from "@shorts-studio/manifest";
import { testContext } from "@shorts-studio/manifest/test";
import type { Ports } from "@shorts-studio/usecases/app-ports";
import { readLedger } from "@shorts-studio/usecases/ledger";
import { operations } from "@shorts-studio/usecases/operations/index";
import { fakeBrands } from "@shorts-studio/usecases/test/brands";
import { fakeClipTools } from "@shorts-studio/usecases/test/clip-tools";
import { fakeImageMaker, fakePorts } from "@shorts-studio/usecases/test/fakes";
import {
	readyForImages,
	SAVED_SCRIPT,
	seedPost,
	seedUpToDate,
	withDraft,
} from "@shorts-studio/usecases/test/posts";
import { seedWorld } from "@shorts-studio/usecases/test/worlds";
import { Deferred, Effect, Fiber, Layer, Schema, Sink, Stdio, Stream } from "effect";
import { type McpSchema, McpTest } from "effect/ai";
import { TestConsole } from "effect/testing";
import { describe, expect, it } from "vitest";
import {
	LOOKS_MAX_CHARS,
	MCP_PROTOCOLS,
	mcpOperations,
	mcpRegistrations,
	mcpServerLayer,
	SERVER_INSTRUCTIONS,
	skillUri,
} from "./mcp.ts";
import { SERVED_SKILLS } from "./skills.generated.ts";

type Version = (typeof MCP_PROTOCOLS)[number]["protocolVersion"];

const VERSIONS: ReadonlyArray<Version> = MCP_PROTOCOLS.map((protocol) => protocol.protocolVersion);

describe("the server's instructions", () => {
	it("should say how to read a fix and an error's next steps", () => {
		// GIVEN the instructions a client reads when it connects
		// THEN they say how a CLI command maps to a tool, and whose step is whose
		expect(SERVER_INSTRUCTIONS).toContain("noun_verb");
		expect(SERVER_INSTRUCTIONS).toContain("nextSteps");
		expect(SERVER_INSTRUCTIONS).toContain("`user`");
		// AND that a placeholder is settled before the user gets a command to paste
		expect(SERVER_INSTRUCTIONS).toContain("`<…>`");
	});

	it("should send the user's decisions to the review page, and offer the first of two ways", () => {
		// GIVEN the instructions
		// THEN a review_serve step means its address goes to the user, and a wait for their decision
		expect(SERVER_INSTRUCTIONS).toMatch(/no tool makes them/);
		expect(SERVER_INSTRUCTIONS).toMatch(/`review_serve` step, call it, send the user the address/);
		expect(SERVER_INSTRUCTIONS).toMatch(/marked `or` is another way to do the one before/);
		// AND they fit what Claude Code reads of a server's instructions, 4,096 characters
		// (https://code.claude.com/docs/en/mcp)
		expect(SERVER_INSTRUCTIONS.length).toBeLessThan(4096);
	});

	it("should name every tool that spends without yes", () => {
		// GIVEN the tools that spend, and those of them that run without yes
		const spending = mcpOperations(operations).filter((op) => op.spends);
		const runsWithoutYes = spending.filter((op) => op.needsYes === false).map((op) => op.name);
		const needsYes = spending.filter((op) => op.needsYes !== false).map((op) => op.name);

		// WHEN the instructions' tools that spend are listed
		const named = spending
			.map((op) => op.name)
			.filter((name) => SERVER_INSTRUCTIONS.includes(name));

		// THEN they are exactly the ones that run without yes
		expect(runsWithoutYes.length).toBeGreaterThan(0);
		expect(needsYes.length).toBeGreaterThan(0);
		expect(named).toEqual(runsWithoutYes);
	});

	it("should say when to read the storyteller skill, and where it is", () => {
		// GIVEN the instructions a client reads when it connects
		// THEN they give its address, and both ways to know it's needed
		expect(SERVER_INSTRUCTIONS).toContain(skillUri("storyteller"));
		expect(SERVER_INSTRUCTIONS).toMatch(/never edited a video/);
		expect(SERVER_INSTRUCTIONS).toMatch(/mode is storyteller/);
	});

	it("should say to ask which post is meant before changing any", () => {
		// GIVEN the instructions a client reads when it connects
		// THEN they cover a request that could mean several posts
		expect(SERVER_INSTRUCTIONS).toMatch(/several posts, ask which one before you change any/);
	});

	it("should say an estimate from before the approval isn't a yes for what waits for it", () => {
		// GIVEN the instructions a client reads when it connects
		// THEN they say to show the estimate again for the three that need the approved script, and
		// not for looks, which are tried and paid for before it
		expect(SERVER_INSTRUCTIONS).toMatch(
			/images \(not the looks tried first\), voice-over or music, an estimate shown before the user approved the script isn't their yes: show it again/,
		);
	});
});

/** Connects an in-memory MCP client speaking `version` to the server and runs `use` with it. */
const connect = <A, E>(
	version: Version,
	ctx: Context,
	ports: Layer.Layer<Ports>,
	use: (client: McpTest.Client) => Effect.Effect<A, E>,
) =>
	Effect.runPromise(
		Effect.scoped(
			McpTest.makeClient(mcpRegistrations(operations, ctx).pipe(Layer.provide(ports)), {
				protocols: MCP_PROTOCOLS,
				protocolVersion: version,
			}).pipe(Effect.flatMap(use)),
		),
	);

describe("the brand over MCP", () => {
	it("should stay the one the server started with, on the review page it starts too", async () => {
		// GIVEN a context that can read brand.json again, and a tool that says whether it can
		const ctx = testContext({ brandNow: () => ({ brand: {}, issues: [] }) });
		const probe = defineOperation({
			name: "test_probe",
			description: "Says whether brand.json is read again",
			params: {},
			output: Schema.Struct({ readsAgain: Schema.Boolean }),
			surface: "cli-and-mcp",
			spends: false,
			hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
			run: (_, given) => Effect.succeed({ readsAgain: given.brandNow !== undefined }),
		});

		// WHEN a client calls it
		const result = await Effect.runPromise(
			Effect.scoped(
				McpTest.makeClient(mcpRegistrations([probe], ctx).pipe(Layer.provide(fakePorts())), {
					protocols: MCP_PROTOCOLS,
				}).pipe(Effect.flatMap((client) => client.callTool({ name: "test_probe", arguments: {} }))),
			),
		);

		// THEN it can't, so no tool or page sees another brand than the rest
		expect(result.structuredContent).toEqual({ readsAgain: false });
	});
});

/** A refused call's text: 2025-06-18 answers with a protocol error, the newer versions with a tool error. */
const refusalText = (call: ReturnType<McpTest.Client["callTool"]>) =>
	call.pipe(
		Effect.map((result) => {
			expect(result.isError).toBe(true);
			const [content] = result.content;
			return content?.type === "text" ? content.text : "";
		}),
		Effect.catch((error) => Effect.succeed("message" in error ? error.message : "")),
	);

// Every case runs once per version the server offers, against the server's own list.
describe.each(VERSIONS)("MCP tools on %s", (version) => {
	/** The error report an MCP call failed with, as its text content holds it. */
	const reportIn = (result: {
		readonly content: ReadonlyArray<{ type: string; text?: string }>;
	}) => {
		const [content] = result.content;
		return JSON.parse(content?.type === "text" ? (content.text ?? "{}") : "{}") as {
			readonly code?: string;
			readonly message?: string;
			readonly nextSteps?: ReadonlyArray<{ readonly cli?: string }>;
		};
	};

	const withClient = <A, E>(
		ctx: Context,
		ports: Layer.Layer<Ports>,
		use: (client: McpTest.Client) => Effect.Effect<A, E>,
	) => connect(version, ctx, ports, use);

	it("should answer the client in the version it speaks", async () => {
		// GIVEN the server's list of versions
		const ctx = testContext();

		// WHEN a client speaking this version connects
		const spoken = await withClient(ctx, fakePorts(), (client) =>
			Effect.succeed(client.protocolVersion),
		);

		// THEN the server answers in that version
		expect(spoken).toBe(version);
	});

	it("should offer every shared operation as a tool with the same parameters as the CLI", async () => {
		// GIVEN the registry
		const ctx = testContext();

		// WHEN an MCP client lists the tools
		const { tools } = await withClient(ctx, fakePorts(), (client) => client.listTools());

		// THEN each shared operation is a tool whose properties are its parameters, dryRun when it
		// spends, and yes when the CLI needs --yes for it
		const byName = new Map(tools.map((t) => [t.name, t]));
		for (const op of mcpOperations(operations)) {
			const schema = byName.get(op.name)?.inputSchema as { properties?: object } | undefined;
			expect(schema, op.name).toBeDefined();
			const expected = [
				...Object.keys(op.params),
				...(op.spends ? ["dryRun"] : []),
				...(op.spends && op.needsYes !== false ? ["yes"] : []),
			].sort();
			expect(Object.keys(schema?.properties ?? {}).sort(), op.name).toEqual(expected);
		}
		// AND decisions that belong to the user are not tools
		expect(byName.has("script_approve")).toBe(false);
		expect(byName.has("post_review")).toBe(false);
		expect(byName.has("carousel_review")).toBe(false);
		expect(byName.has("attempt_pick")).toBe(false);
		expect(byName.has("attempt_reject")).toBe(false);
		expect(byName.has("world_pick")).toBe(false);
		// AND the agent offers looks and forks posts, which decide nothing
		expect(byName.has("world_offer")).toBe(true);
		expect(byName.has("post_fork")).toBe(true);
		// AND the agent can wait for the user's decisions on the review page
		expect(byName.has("review_wait")).toBe(true);
		// AND the agent writes, checks and renders carousels itself
		for (const tool of [
			"carousel_set",
			"slide_set",
			"carousel_check",
			"carousel_render",
			"carousel_remove",
		]) {
			expect(byName.has(tool), tool).toBe(true);
		}
		// AND nothing downloads or adds fonts, while listing and checking them is there
		expect(byName.has("font_add")).toBe(false);
		expect(byName.has("font_list")).toBe(true);
		expect(byName.has("layout_check")).toBe(true);
		expect(tools).toHaveLength(mcpOperations(operations).length);
	});

	it("should not mark image_generate idempotent, since calling it twice with reroll pays twice", async () => {
		// GIVEN the registry
		const ctx = testContext();

		// WHEN an MCP client lists the tools
		const { tools } = await withClient(ctx, fakePorts(), (client) => client.listTools());

		// THEN image_generate isn't idempotent, so a client won't retry it on its own
		const imageGenerate = tools.find((tool) => tool.name === "image_generate");
		expect(imageGenerate?.annotations?.idempotentHint).toBe(false);
	});

	it("should return a failure as the documented code, message, fix and next steps", async () => {
		// GIVEN no posts
		const ctx = testContext();

		// WHEN a client asks for a post that doesn't exist
		const result = await withClient(ctx, fakePorts(), (client) =>
			client.callTool({ name: "post_show", arguments: { post: "nope" } }),
		);

		// THEN the call is marked as an error
		expect(result.isError).toBe(true);
		// AND its text is the same code, message and fix the CLI prints
		const [content] = result.content;
		const report = JSON.parse(content?.type === "text" ? content.text : "{}") as object;
		expect(Object.keys(report).sort()).toEqual(["code", "fix", "message", "nextSteps"]);
		expect(report).toMatchObject({ code: "not-found", fix: "List posts with: post list" });
		// AND its first step is the agent's post_list
		expect(report).toMatchObject({ nextSteps: [{ by: "agent", tool: "post_list", args: {} }] });
	});

	it("should record a post's brand profile with post_create, and refuse one that isn't there", async () => {
		// GIVEN a profile north
		const ctx = testContext();
		const ports = fakePorts({ brands: fakeBrands({ north: { brand: {} } }) });

		// WHEN a client creates a post for north, then one for nort
		const [made, typo] = await withClient(ctx, ports, (client) =>
			Effect.all([
				client.callTool({ name: "post_create", arguments: { post: "a", brand: "north" } }),
				client.callTool({ name: "post_create", arguments: { post: "b", brand: "nort" } }),
			]),
		);

		// THEN the first post records north
		expect(made.isError).not.toBe(true);
		expect((await Effect.runPromise(readPost(ctx, "2026-11-04-a"))).brand).toBe("north");
		// AND the second is a usage error whose first step is the same call for north
		expect(typo.isError).toBe(true);
		const [content] = typo.content;
		const report = JSON.parse(content?.type === "text" ? content.text : "{}");
		expect(report.code).toBe("usage");
		expect(report.nextSteps[0]).toMatchObject({
			tool: "post_create",
			args: { post: "b", brand: "north" },
		});
	});

	it("should list in budget_show's result a config.json that can't be used, since MCP shows no stderr", async () => {
		// GIVEN a config.json that isn't valid JSON, so the caps are the defaults
		const ctx = testContext({
			settingsIssues: [
				{ source: "/data/config.json", risk: "caps", text: "Unexpected end of JSON input" },
			],
		});

		// WHEN a client calls budget_show
		const result = await withClient(ctx, fakePorts(), (client) =>
			client.callTool({ name: "budget_show", arguments: {} }),
		);

		// THEN the result names config.json and the problem
		expect(result.isError).not.toBe(true);
		const [content] = result.content;
		const output = JSON.parse(content?.type === "text" ? content.text : "{}");
		expect(output.settingsIssues).toEqual([
			{ source: "/data/config.json", risk: "caps", text: "Unexpected end of JSON input" },
		]);
		// AND it says each cap is the default
		expect(output.capsFrom).toEqual({
			dailyUsd: "default",
			monthlyUsd: "default",
			postUsd: "default",
		});
	});

	it("should refuse a field the tool doesn't take, rather than drop it and spend", async () => {
		// GIVEN a post ready for images
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-mcp", readyForImages());
		const maker = fakeImageMaker();

		// WHEN a client asks for images with dryRun misspelt as dry_run
		const text = await withClient(ctx, fakePorts({ imageMaker: maker }), (client) =>
			refusalText(
				client.callTool({
					name: "image_generate",
					arguments: { post: "2026-11-04-mcp", dry_run: true },
				}),
			),
		);

		// THEN nothing was sent to the provider
		expect(maker.submits).toHaveLength(0);
		// AND the error names the field and the fields the tool takes
		expect(text).toContain("dry_run");
		expect(text).toContain("dryRun");
	});

	it("should publish every tool's input as taking no other field", async () => {
		// GIVEN the registry
		const ctx = testContext();

		// WHEN a client lists the tools
		const { tools } = await withClient(ctx, fakePorts(), (client) => client.listTools());

		// THEN every tool's input schema says it takes no other field
		for (const tool of tools) {
			const schema = tool.inputSchema as { additionalProperties?: unknown };
			expect(schema.additionalProperties, tool.name).toBe(false);
		}
	});

	it("should refuse a field inside a list, changing no beat", async () => {
		// GIVEN a post with beats
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-mcp", readyForImages());

		// WHEN a client sets a beat with prompt misspelt as promt
		const text = await withClient(ctx, fakePorts(), (client) =>
			refusalText(
				client.callTool({
					name: "beat_set",
					arguments: { post: "2026-11-04-mcp", beats: [{ beat: 0, promt: "x" }] },
				}),
			),
		);

		// THEN the error names the field
		expect(text).toContain("promt");
		// AND beat 0 keeps its prompt
		const post = await Effect.runPromise(readPost(ctx, "2026-11-04-mcp"));
		expect(post.beats?.items[0]?.prompt).toBe("a red door");
	});

	it("should refuse a field on a tool that takes none", async () => {
		// GIVEN the server
		const ctx = testContext();

		// WHEN a client calls config_show with a field it doesn't take
		const text = await withClient(ctx, fakePorts(), (client) =>
			refusalText(client.callTool({ name: "config_show", arguments: { verbose: true } })),
		);

		// THEN the error names the field and says the tool takes nothing
		expect(text).toContain("verbose");
		expect(text).toContain("It takes: nothing");
	});

	it("should spend nothing without yes, and name the estimate and the step that confirms it", async () => {
		// GIVEN a post ready for images
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-mcp", readyForImages());
		const maker = fakeImageMaker();

		// WHEN a client asks for the images without dryRun or yes
		const result = await withClient(ctx, fakePorts({ imageMaker: maker }), (client) =>
			client.callTool({ name: "image_generate", arguments: { post: "2026-11-04-mcp" } }),
		);

		// THEN nothing reached the provider
		expect(maker.submits).toHaveLength(0);
		// AND the call fails asking for confirmation, naming the estimate
		expect(result.isError).toBe(true);
		const report = reportIn(result);
		expect(report.code).toBe("needs-confirmation");
		expect(report.message).toMatch(
			/image_generate would spend about \$[\d.]+; nothing was spent\./,
		);
		// AND its first step is the same call with yes
		expect(report.nextSteps?.[0]).toMatchObject({
			by: "agent",
			tool: "image_generate",
			args: { post: "2026-11-04-mcp", yes: true },
		});
		expect(report.nextSteps?.[0]?.cli).toMatch(/ --yes$/);
	});

	it("should spend with yes, and stay a dry run with dryRun whatever yes says", async () => {
		// GIVEN a post ready for images
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-mcp", readyForImages());
		const maker = fakeImageMaker();
		const ports = fakePorts({ imageMaker: maker });

		// WHEN a client asks for a dry run with yes, then for the images with yes
		const dry = await withClient(ctx, ports, (client) =>
			client.callTool({
				name: "image_generate",
				arguments: { post: "2026-11-04-mcp", dryRun: true, yes: true },
			}),
		);
		const submitsAfterDryRun = maker.submits.length;
		const real = await withClient(ctx, ports, (client) =>
			client.callTool({ name: "image_generate", arguments: { post: "2026-11-04-mcp", yes: true } }),
		);

		// THEN the dry run spent nothing
		expect(dry.isError).not.toBe(true);
		expect(submitsAfterDryRun).toBe(0);
		// AND the confirmed call paid for both images
		expect(real.isError).not.toBe(true);
		expect(maker.submits).toHaveLength(2);
	});

	it.each([
		{ asked: "without yes", fields: {} },
		{ asked: "with yes", fields: { yes: true } },
	])(
		"should ask for the user's approval, not for yes, $asked on an unapproved post",
		async ({ fields }) => {
			// GIVEN a post with its prompts, whose script the user hasn't approved
			const ctx = testContext();
			await seedPost(ctx, "2026-11-04-mcp", {
				...readyForImages(),
				script: SAVED_SCRIPT,
			});
			const file = join(postDir(ctx, "2026-11-04-mcp"), "post.json");
			const before = readFileSync(file, "utf8");
			const maker = fakeImageMaker();

			// WHEN a client asks for its images
			const result = await withClient(ctx, fakePorts({ imageMaker: maker }), (client) =>
				client.callTool({
					name: "image_generate",
					arguments: { post: "2026-11-04-mcp", ...fields },
				}),
			);

			// THEN it's refused with the user's step, which no tool can take
			const report = reportIn(result);
			expect(report.code).toBe("needs-approval");
			expect(report.nextSteps).toEqual([
				expect.objectContaining({
					by: "user",
					cli: "shorts-studio script approve --post 2026-11-04-mcp",
				}),
			]);
			// AND nothing was sent, reserved or written
			expect(maker.submits).toHaveLength(0);
			expect(await Effect.runPromise(readLedger(ctx))).toEqual([]);
			expect(readFileSync(file, "utf8")).toBe(before);
		},
	);

	it("should price an unapproved post on a dry run, and say in yes that it isn't one", async () => {
		// GIVEN the same post
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-mcp", {
			...readyForImages(),
			script: SAVED_SCRIPT,
		});

		// WHEN a client asks for a dry run, and reads the tool
		const [result, { tools }] = await withClient(ctx, fakePorts(), (client) =>
			Effect.all([
				client.callTool({
					name: "image_generate",
					arguments: { post: "2026-11-04-mcp", dryRun: true },
				}),
				client.listTools(),
			]),
		);

		// THEN it answers with the price, and that the real run waits for the approval
		expect(result.isError).not.toBe(true);
		expect(result.structuredContent).toMatchObject({
			estimateUsd: 0.02,
			waitsFor: { what: "approval" },
		});
		// AND only the tools that wait for the approval say its estimate from before doesn't count
		const sayingSo = tools
			.filter(({ inputSchema }) =>
				JSON.stringify(inputSchema).includes(
					"one from before they approved the script doesn't count",
				),
			)
			.map(({ name }) => name);
		expect(sayingSo.sort()).toEqual(["audio_music", "audio_voice", "image_generate"]);
	});

	it("should take a yes for looks offered before the approval", async () => {
		// GIVEN the tools that draw looks, which need no approved script
		const ctx = testContext();

		// WHEN a client lists the tools
		const { tools } = await withClient(ctx, fakePorts(), (client) => client.listTools());

		// THEN their yes asks for the estimate and says nothing of the approval
		for (const name of ["world_offer", "world_sample"]) {
			const input = JSON.stringify(tools.find((tool) => tool.name === name)?.inputSchema);
			expect(input).toContain("Only once the user has seen this run's dry-run estimate");
			expect(input).not.toContain("approved the script");
		}
	});

	it("should fail as the real run would when a call without yes passes a cap", async () => {
		// GIVEN a post ready for images and a daily cap below one image
		const ctx = testContext({ config: { caps: { dailyUsd: 0.000001 } } });
		await seedPost(ctx, "2026-11-04-mcp", readyForImages());
		const maker = fakeImageMaker();

		// WHEN a client asks for the images without yes
		const result = await withClient(ctx, fakePorts({ imageMaker: maker }), (client) =>
			client.callTool({ name: "image_generate", arguments: { post: "2026-11-04-mcp" } }),
		);

		// THEN it fails over budget, not asking for yes, and nothing reached the provider
		expect(result.isError).toBe(true);
		expect(reportIn(result).code).toBe("over-budget");
		expect(maker.submits).toHaveLength(0);
	});

	it("should fetch saved requests without yes, since that spends nothing", async () => {
		// GIVEN a post whose two beats' requests were sent and saved, then the call was cancelled
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-mcp", readyForImages());
		const maker = fakeImageMaker();
		maker.answer = "never";
		const bothWaiting = Deferred.makeUnsafe<void>();
		let collecting = 0;
		const waiting = {
			...maker,
			result: (...args: Parameters<typeof maker.result>) =>
				Effect.suspend(() => {
					collecting++;
					const collected = maker.result(...args);
					return collecting === 2
						? Deferred.succeed(bothWaiting, undefined).pipe(Effect.andThen(collected))
						: collected;
				}),
		};
		await withClient(ctx, fakePorts({ imageMaker: waiting }), (client) =>
			Effect.gen(function* () {
				const call = yield* Effect.forkChild(
					client.callTool({
						name: "image_generate",
						arguments: { post: "2026-11-04-mcp", yes: true },
					}),
				);
				yield* Deferred.await(bothWaiting).pipe(Effect.timeout("1 second"));
				yield* Fiber.interrupt(call);
			}),
		);
		maker.answer = "image";

		// WHEN a client asks for the images without yes
		const result = await withClient(ctx, fakePorts({ imageMaker: maker }), (client) =>
			client.callTool({ name: "image_generate", arguments: { post: "2026-11-04-mcp" } }),
		);

		// THEN both images are fetched, and no new request is sent
		expect(result.isError).not.toBe(true);
		const post = await Effect.runPromise(readPost(ctx, "2026-11-04-mcp"));
		expect(post.beats?.items.every((b) => b.image !== undefined)).toBe(true);
		expect(maker.submits).toHaveLength(2);
	});

	describe("on a post named without its date", () => {
		const DEMO = "2026-11-04-demo";
		/** What each of a result's text parts says. */
		const textsOf = (result: {
			readonly content: ReadonlyArray<{ type: string; text?: string }>;
		}) => result.content.flatMap((part) => (part.type === "text" ? [part.text] : []));

		it("should run, and say which post it was after the result", async () => {
			// GIVEN a post created as demo
			const ctx = testContext();
			const [short, full] = await withClient(ctx, fakePorts(), (client) =>
				Effect.gen(function* () {
					yield* client.callTool({ name: "post_create", arguments: { post: "demo" } });

					// WHEN it is shown as demo, and by its full slug
					return yield* Effect.all([
						client.callTool({ name: "post_show", arguments: { post: "demo" } }),
						client.callTool({ name: "post_show", arguments: { post: DEMO } }),
					]);
				}),
			);

			// THEN both give the same post
			expect(short.isError).not.toBe(true);
			expect(short.structuredContent).toEqual(full.structuredContent);
			// AND only the short name's result ends with which post it was
			expect(textsOf(short).slice(1)).toEqual([`demo is ${DEMO}`]);
			expect(textsOf(full)).toHaveLength(1);
		});

		it("should name the source of a fork that takes the same name", async () => {
			// GIVEN a post called demo from the day before
			const ctx = testContext();
			await seedUpToDate(ctx, "2026-11-03-demo", { script: SAVED_SCRIPT });
			writeFileSync(join(postDir(ctx, "2026-11-03-demo"), "script.md"), "A story.");

			// WHEN it is forked as demo, which makes a second demo today
			const result = await withClient(ctx, fakePorts(), (client) =>
				client.callTool({ name: "post_fork", arguments: { from: "demo", post: "demo" } }),
			);

			// THEN the line names the source, and the result says the name is taken
			expect(textsOf(result).at(-1)).toBe("demo is 2026-11-03-demo");
			expect(result.structuredContent).toMatchObject({
				slug: DEMO,
				forkedFrom: "2026-11-03-demo",
				dateNote: expect.stringContaining("2026-11-03-demo has the same name"),
			});
		});

		it("should answer a reel's link given as the file with a question, and no terminal command", async () => {
			// GIVEN a post called demo
			const ctx = testContext();
			await seedPost(ctx, DEMO);

			// WHEN a client passes on a link the user pasted
			const result = await withClient(ctx, fakePorts(), (client) =>
				client.callTool({
					name: "source_import",
					arguments: {
						post: "demo",
						file: "https://example.com/reel/1/",
						origin: "others",
						kind: "speech",
					},
				}),
			);

			// THEN it's a usage error that has the agent ask, then gives calls with the full slug filled in
			expect(result.isError).toBe(true);
			expect(reportIn(result)).toMatchObject({
				code: "usage",
				nextSteps: [
					{ by: "user", note: expect.stringContaining("What do they like") },
					{ by: "agent", tool: "script_set", args: { post: DEMO } },
					{ by: "agent", tool: "source_import", args: { post: DEMO, file: "<saved-file>" } },
				],
			});
			expect(JSON.stringify(reportIn(result))).not.toContain("source download");
		});

		it("should refuse to archive it, giving the call with the full slug", async () => {
			// GIVEN a post called demo
			const ctx = testContext();
			await seedPost(ctx, DEMO);

			// WHEN a client archives demo
			const result = await withClient(ctx, fakePorts(), (client) =>
				client.callTool({ name: "post_archive", arguments: { post: "demo" } }),
			);

			// THEN it's a usage error whose step names the post in full, and says which post it was
			expect(result.isError).toBe(true);
			expect(reportIn(result)).toMatchObject({
				code: "usage",
				nextSteps: [{ tool: "post_archive", args: { post: DEMO } }],
			});
			expect(textsOf(result).slice(1)).toEqual([`demo is ${DEMO}`]);
			expect((await Effect.runPromise(readPost(ctx, DEMO))).archivedAt).toBeUndefined();
		});

		it("should say which post it was when the error doesn't", async () => {
			// GIVEN a post called demo with no audio
			const ctx = testContext();
			await seedPost(ctx, DEMO);

			// WHEN a file that isn't there is imported into demo
			const result = await withClient(ctx, fakePorts(), (client) =>
				client.callTool({
					name: "source_import",
					arguments: { post: "demo", file: "nope.m4a", origin: "mine", kind: "speech" },
				}),
			);

			// THEN the error is about the file, and the line after it names the post
			expect(reportIn(result)).toMatchObject({ code: "not-found" });
			expect(textsOf(result).at(-1)).toBe(`demo is ${DEMO}`);
		});

		it("should ask to confirm it with a call that is accepted as it is", async () => {
			// GIVEN a post called demo, ready for images
			const ctx = testContext();
			await seedPost(ctx, DEMO, readyForImages());
			const maker = fakeImageMaker();
			const { asked, real } = await withClient(ctx, fakePorts({ imageMaker: maker }), (client) =>
				Effect.gen(function* () {
					// WHEN a client asks for its images as demo without yes, then takes the error's step
					const asked = yield* client.callTool({
						name: "image_generate",
						arguments: { post: "demo" },
					});
					const [step] = (reportIn(asked) as { nextSteps: Array<{ tool: string; args: object }> })
						.nextSteps;
					const real = yield* client.callTool({
						name: step?.tool ?? "",
						arguments: { ...step?.args },
					});
					return { asked, real };
				}),
			);

			// THEN the fix names the post in full too
			expect(reportIn(asked)).toMatchObject({
				code: "needs-confirmation",
				fix: expect.stringContaining(`image generate --post ${DEMO} --yes`),
			});
			// AND the step makes the images
			expect(real.isError).not.toBe(true);
			expect(maker.submits).toHaveLength(2);
		});

		it("should refuse yes on it, but run without yes when nothing is left to pay", async () => {
			// GIVEN a post called demo, ready for images
			const ctx = testContext();
			await seedPost(ctx, DEMO, readyForImages());
			const maker = fakeImageMaker();
			const [paid, free] = await withClient(ctx, fakePorts({ imageMaker: maker }), (client) =>
				Effect.gen(function* () {
					// WHEN a client asks for its images as demo with yes
					const paid = yield* client.callTool({
						name: "image_generate",
						arguments: { post: "demo", yes: true },
					});
					expect(maker.submits).toHaveLength(0);

					// AND pays for them by the full slug, then asks as demo without yes
					yield* client.callTool({
						name: "image_generate",
						arguments: { post: DEMO, yes: true },
					});
					const free = yield* client.callTool({
						name: "image_generate",
						arguments: { post: "demo" },
					});
					return [paid, free] as const;
				}),
			);

			// THEN yes needs the full slug, starting from its dry run
			expect(reportIn(paid)).toMatchObject({
				code: "usage",
				nextSteps: [{ tool: "image_generate", args: { post: DEMO, dryRun: true } }],
			});
			// AND the free run ends well, with nothing sent twice
			expect(free.isError).not.toBe(true);
			expect(maker.submits).toHaveLength(2);
		});
	});

	it("should take no yes on transcription, which runs without it", async () => {
		// GIVEN the registry
		const ctx = testContext();

		// WHEN a client lists the tools
		const { tools } = await withClient(ctx, fakePorts(), (client) => client.listTools());

		// THEN neither transcription tool takes yes
		for (const name of ["audio_transcribe", "source_transcribe"]) {
			const schema = tools.find((t) => t.name === name)?.inputSchema as
				| { properties?: object }
				| undefined;
			expect(Object.keys(schema?.properties ?? {}), name).toContain("dryRun");
			expect(Object.keys(schema?.properties ?? {}), name).not.toContain("yes");
		}
	});

	it("should stop a tool's work when the client cancels the call", async () => {
		// GIVEN a post ready for images, and a provider that never finishes an image
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-mcp", readyForImages());
		const started = Deferred.makeUnsafe<void>();
		const stopped = Deferred.makeUnsafe<void>();
		const maker = {
			...fakeImageMaker(),
			result: () =>
				Deferred.succeed(started, undefined).pipe(
					Effect.andThen(Effect.never),
					Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
				),
		};

		// WHEN a client asks for the images, then cancels while they're being made
		await withClient(ctx, fakePorts({ imageMaker: maker }), (client) =>
			Effect.gen(function* () {
				const call = yield* Effect.forkChild(
					client.callTool({
						name: "image_generate",
						arguments: { post: "2026-11-04-mcp", yes: true },
					}),
				);
				yield* Deferred.await(started).pipe(Effect.timeout("1 second"));
				yield* Fiber.interrupt(call);
				// THEN the tool's work is interrupted while the server still runs, which is what
				// aborts fetches and stops child processes; the timeout fails the test if it never is
				yield* Deferred.await(stopped).pipe(Effect.timeout("1 second"));
			}),
		);
	});

	it("should build the providers once for all the calls a server answers", async () => {
		// GIVEN providers that count how often they're built
		const ctx = testContext();
		let builds = 0;
		const ports = Layer.unwrap(
			Effect.sync(() => {
				builds += 1;
				return fakePorts();
			}),
		);

		// WHEN one client makes three calls
		await withClient(ctx, ports, (client) =>
			Effect.forEach([1, 2, 3], () => client.callTool({ name: "post_list", arguments: {} })),
		);

		// THEN the providers were built once, when the server started
		expect(builds).toBe(1);
	});

	it("should return draft_preview's picture itself after its JSON, and none with an error", async () => {
		// GIVEN a post with two beats and their images
		const ctx = testContext();
		await seedUpToDate(ctx, "2026-11-04-look", withDraft());

		// WHEN a client previews 1 s, then a moment past the end
		const [shown, refused] = await withClient(ctx, fakePorts(), (client) =>
			Effect.all([
				client.callTool({ name: "draft_preview", arguments: { post: "2026-11-04-look", at: "1" } }),
				client.callTool({
					name: "draft_preview",
					arguments: { post: "2026-11-04-look", at: "90" },
				}),
			]),
		);

		// THEN the first answer holds its JSON, then the picture as a JPEG
		expect(shown.content.map((content) => content.type)).toEqual(["text", "image"]);
		const [, image] = shown.content;
		const file = join(postDir(ctx, "2026-11-04-look"), "previews", "frame.jpg");
		expect(image).toMatchObject({ type: "image", mimeType: "image/jpeg" });
		expect(image?.type === "image" && Buffer.from(image.data).equals(readFileSync(file))).toBe(
			true,
		);
		// AND the refusal is its error alone
		expect(refused.isError).toBe(true);
		expect(refused.content.map((content) => content.type)).toEqual(["text"]);
	});

	/** Two looks with a test scene each, and what the fake draws them as. */
	const twoWorlds = () => {
		const ctx = testContext();
		seedWorld(ctx, "daylight", { style: "soft daylight", scenes: ["a kitchen"] });
		seedWorld(ctx, "dream", { style: "pastel haze", scenes: ["a kitchen"] });
		return ctx;
	};

	/** What a result shows after its JSON: each text as it is, and each picture's bytes as text. */
	const shownIn = (result: McpSchema.CallToolResult) =>
		result.content
			.slice(1)
			.map((content) =>
				content.type === "image"
					? Buffer.from(content.data).toString("utf8")
					: content.type === "text"
						? content.text
						: content.type,
			);

	/** Clip tools that write in each copy the size asked for and what it's a copy of. */
	const sizeMarking = () => ({
		...fakeClipTools(),
		photo: (input: string, output: string, longSide?: number) =>
			Effect.sync(() => {
				writeFileSync(output, `${longSide}px of ${readFileSync(input, "utf8")}`);
				return { width: 576, height: 1024 };
			}),
	});

	/** Clip tools whose copies take `charsAt1024` as base64 at 1024 px, and less when smaller. */
	const copiesOf = (charsAt1024: number) => ({
		...fakeClipTools(),
		photo: (_input: string, output: string, longSide = 1024) =>
			Effect.sync(() => {
				const bytes = Math.floor(charsAt1024 * 0.75 * (longSide / 1024) ** 2);
				writeFileSync(output, `${longSide}`.padEnd(bytes, " "));
				return { width: 576, height: 1024 };
			}),
	});

	const sampleBoth = (ctx: Context, clipTools: ReturnType<typeof fakeClipTools>) =>
		withClient(ctx, fakePorts({ clipTools }), (client) =>
			client.callTool({ name: "world_sample", arguments: { name: "daylight,dream", yes: true } }),
		);

	const samplesOf = (result: McpSchema.CallToolResult) =>
		(result.structuredContent as { samples: Array<{ file: string }> }).samples.map(
			({ file }) => file,
		);

	it("should return world_sample's pictures as small copies, each after its world and scene", async () => {
		// GIVEN two worlds, and clip tools that mark each copy with the size asked for
		// WHEN a client samples both
		const result = await sampleBoth(twoWorlds(), sizeMarking());

		// THEN each picture is a small copy of the file the result names, which is as it was drawn
		const [daylight = "", dream = ""] = samplesOf(result);
		expect(shownIn(result)).toEqual([
			"daylight, scene 0:",
			`1024px of ${readFileSync(daylight, "utf8")}`,
			"dream, scene 0:",
			`1024px of ${readFileSync(dream, "utf8")}`,
		]);
	});

	it("should put the same scene's worlds side by side", async () => {
		// GIVEN two worlds with two scenes each
		const ctx = testContext();
		for (const name of ["daylight", "dream"]) {
			seedWorld(ctx, name, { style: name, scenes: ["a kitchen", "a street"] });
		}

		// WHEN a client samples both
		const result = await sampleBoth(ctx, sizeMarking());

		// THEN each scene's pictures follow each other
		expect(shownIn(result).filter((line) => line.endsWith(":"))).toEqual([
			"daylight, scene 0:",
			"dream, scene 0:",
			"daylight, scene 1:",
			"dream, scene 1:",
		]);
	});

	it("should name a look that can't be copied, so the next isn't taken for it", async () => {
		// GIVEN clip tools that can't read the first picture
		const marking = sizeMarking();
		const clipTools = {
			...marking,
			photo: (input: string, output: string, longSide?: number) =>
				input.includes("daylight")
					? Effect.fail(fail("usage", `${input} isn't a whole picture.`, "Export it again."))
					: marking.photo(input, output, longSide),
		};

		// WHEN a client samples both
		const result = await sampleBoth(twoWorlds(), clipTools);

		// THEN the call succeeds, saying which has no picture and where it is, then shows the other
		expect(result.isError).not.toBe(true);
		const [daylight = "", dream = ""] = samplesOf(result);
		expect(shownIn(result)).toEqual([
			`daylight, scene 0: its picture couldn't be prepared. The file is ${daylight}`,
			"dream, scene 0:",
			`1024px of ${readFileSync(dream, "utf8")}`,
		]);
	});

	it("should make every look smaller when together they'd be too big", async () => {
		// GIVEN two looks that fit one at a time at 1024 px, but not together
		// WHEN a client samples both
		const result = await sampleBoth(twoWorlds(), copiesOf(LOOKS_MAX_CHARS * 0.8));

		// THEN both come back, at the same smaller size
		expect(shownIn(result).map((line) => line.trim())).toEqual([
			"daylight, scene 0:",
			"768",
			"dream, scene 0:",
			"768",
		]);
	});

	it("should name the looks that don't fit even at the smallest size", async () => {
		// GIVEN two worlds of two scenes, whose looks fit one at a time at 384 px
		const ctx = testContext();
		for (const name of ["daylight", "dream"]) {
			seedWorld(ctx, name, { style: name, scenes: ["a kitchen", "a street"] });
		}

		// WHEN a client samples both
		const result = await sampleBoth(ctx, copiesOf(LOOKS_MAX_CHARS * 5));

		// THEN the first is shown, and the others named with their files
		const [label, picture, leftOut] = shownIn(result);
		expect(label).toBe("daylight, scene 0:");
		expect(picture?.trim()).toBe("384");
		const [, daylightStreet = "", dream = ""] = samplesOf(result);
		expect(leftOut).toContain(`dream, scene 0: ${dream}`);
		expect(leftOut).toContain(`daylight, scene 1: ${daylightStreet}`);
		// AND the pictures stay within the limit
		const chars = result.content.flatMap((content) =>
			content.type === "image" ? [Buffer.from(content.data).toString("base64").length] : [],
		);
		expect(chars.reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(LOOKS_MAX_CHARS);
	});

	it("should show every scene of one world, however detailed its looks are", async () => {
		// GIVEN a world with as many scenes as one can have, and looks so detailed that even one
		// is over the limit at 384 px
		const ctx = testContext();
		seedWorld(ctx, "daylight", { style: "soft daylight", scenes: ["a", "b", "c"] });

		// WHEN a client samples it alone
		const result = await withClient(
			ctx,
			fakePorts({ clipTools: copiesOf(LOOKS_MAX_CHARS * 10) }),
			(client) =>
				client.callTool({ name: "world_sample", arguments: { name: "daylight", yes: true } }),
		);

		// THEN each scene has its picture, and none is left out
		expect(shownIn(result).filter((line) => line.endsWith(":"))).toEqual([
			"daylight, scene 0:",
			"daylight, scene 1:",
			"daylight, scene 2:",
		]);
		expect(result.content.filter((content) => content.type === "image")).toHaveLength(3);
	});

	it("should show looks drawn before when asked again without yes, at no cost", async () => {
		// GIVEN two worlds a client sampled
		const ctx = twoWorlds();
		const imageMaker = fakeImageMaker();
		const ports = fakePorts({ imageMaker, clipTools: sizeMarking() });
		const ask = (args: Record<string, unknown>) =>
			withClient(ctx, ports, (client) =>
				client.callTool({
					name: "world_sample",
					arguments: { name: "daylight,dream", ...args },
				}),
			);
		const first = await ask({ yes: true });

		// WHEN it asks again without yes
		const again = await ask({});

		// THEN the same pictures come back, and nothing more was sent
		expect(shownIn(again)).toHaveLength(4);
		expect(shownIn(again)).toEqual(shownIn(first));
		expect(imageMaker.submits).toHaveLength(2);
	});

	it("should return world_offer's looks as small copies, each after its world", async () => {
		// GIVEN a post with prompts, two worlds, and clip tools that mark each copy's size
		const ctx = twoWorlds();
		await seedPost(ctx, "2026-11-04-look", readyForImages());

		// WHEN a client offers both looks
		const result = await withClient(ctx, fakePorts({ clipTools: sizeMarking() }), (client) =>
			client.callTool({
				name: "world_offer",
				arguments: { post: "2026-11-04-look", name: "daylight,dream", yes: true },
			}),
		);

		// THEN both come back small, in the order asked for
		const { offered } = result.structuredContent as { offered: Array<{ file: string }> };
		const [daylight = "", dream = ""] = offered.map(({ file }) => readFileSync(file, "utf8"));
		expect(shownIn(result)).toEqual([
			"daylight:",
			`1024px of ${daylight}`,
			"dream:",
			`1024px of ${dream}`,
		]);
	});
});

// A client without the Skills extension still reads each skill as a resource.
describe.each(VERSIONS)("the skills on %s", (version) => {
	it("should list each skill's SKILL.md and serve it as it is in .agents/skills", async () => {
		// GIVEN the server and a client speaking this version
		const ctx = testContext();

		// WHEN the client lists the resources and reads make-shorts
		const { uris, text } = await connect(version, ctx, fakePorts(), (client) =>
			Effect.gen(function* () {
				const listed = yield* client.listResources();
				const read = yield* client.readResource({ uri: skillUri("make-shorts") });
				const [content] = read.contents;
				return {
					uris: listed.resources.map((resource) => resource.uri),
					text: content !== undefined && "text" in content ? content.text : "",
				};
			}),
		);

		// THEN both served skills are listed, under the server's own prefix
		expect(uris).toEqual(
			expect.arrayContaining([
				skillUri("make-shorts"),
				skillUri("story-direction"),
				skillUri("storyteller"),
			]),
		);
		// AND make-shorts reads back byte for byte as the skill the repository holds
		expect(text).toBe(
			readFileSync(
				join(import.meta.dirname, "../../../.agents/skills/make-shorts/SKILL.md"),
				"utf8",
			),
		);
	});
});

/**
 * What the server writes to standard output and logs for `requests` sent over standard input, which
 * then closes. Each request says it's from a client speaking `version` that takes skills.
 */
const serveStdio = (
	version: Version,
	served: Parameters<typeof mcpServerLayer>[0],
	requests: ReadonlyArray<{ readonly method: string; readonly params?: object }>,
) => {
	const clientInfo = { name: "test", version: "0.0.0" };
	const capabilities = { extensions: { "io.modelcontextprotocol/skills": {} } };
	// 2026-07-28 has no handshake: each request carries what `initialize` says on the others.
	const stateless = version === "2026-07-28";
	const _meta = {
		"io.modelcontextprotocol/protocolVersion": version,
		"io.modelcontextprotocol/clientInfo": clientInfo,
		"io.modelcontextprotocol/clientCapabilities": capabilities,
	};
	const messages = [
		...(stateless
			? []
			: [
					{
						id: 0,
						method: "initialize",
						params: { protocolVersion: version, capabilities, clientInfo },
					},
					{ method: "notifications/initialized" },
				]),
		...requests.map(({ method, params }, i) => ({
			id: i + 1,
			method,
			params: stateless ? { ...params, _meta } : params,
		})),
	];
	const input = messages
		.map((message) => `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`)
		.join("");
	const written: Array<string | Uint8Array> = [];
	const stdio = Stdio.layerTest({
		stdin: Stream.encodeText(Stream.make(input)),
		stdout: () => Sink.forEachArray((chunks) => Effect.sync(() => written.push(...chunks))),
	});
	return Effect.runPromise(
		Effect.gen(function* () {
			// Its own fiber: a session that ends interrupts the fiber that launched it.
			const session = yield* Effect.forkChild(
				Layer.launch(mcpServerLayer(served, testContext(), "0.0.0")),
			);
			yield* Fiber.await(session);
			return {
				stdout: written.map((chunk) => Buffer.from(chunk).toString("utf8")).join(""),
				consoleLog: yield* TestConsole.logLines,
				consoleError: yield* TestConsole.errorLines,
			};
		}).pipe(Effect.provide(Layer.mergeAll(stdio, fakePorts(), TestConsole.layer))),
	);
};

/** The result of request `id` among the messages in `stdout`, one a line. */
const resultOf = (stdout: string, id: number) =>
	stdout
		.trimEnd()
		.split("\n")
		.map((line) => JSON.parse(line) as { id?: number; result?: Record<string, unknown> })
		.find((message) => message.id === id)?.result;

describe.each(VERSIONS)("the server over stdio on %s", (version) => {
	it("should list its skills to a client that takes the Skills extension", async () => {
		// GIVEN a client that takes skills
		// WHEN it asks for them, then closes the server's input
		const { stdout } = await serveStdio(version, operations, [{ method: "skills/list" }]);

		// THEN every served skill is listed, and the server has stopped by itself
		const { skills } = resultOf(stdout, 1) as { skills: Array<{ uri: string }> };
		expect(skills.map(({ uri }) => uri).sort()).toEqual(
			["make-shorts", "story-direction", "storyteller"].map(skillUri),
		);
	});

	it("should keep what a tool logs off standard output", async () => {
		// GIVEN a post_list that logs while it runs
		const logging = operations.map((op) =>
			op.name === "post_list"
				? {
						...op,
						run: (...args: Parameters<typeof op.run>) =>
							Effect.tap(op.run(...args), () => Effect.log("listing posts")),
					}
				: op,
		);

		// WHEN a client calls it
		const { stdout, consoleLog, consoleError } = await serveStdio(version, logging, [
			{ method: "tools/call", params: { name: "post_list", arguments: {} } },
		]);

		// THEN the call is answered, and the log went to standard error alone
		expect(resultOf(stdout, 1)).toMatchObject({ content: [{ type: "text" }] });
		expect(consoleLog).toEqual([]);
		expect(consoleError.join("\n")).toContain("listing posts");
	});
});

describe("the served skills", () => {
	it("should give each command only the user runs with the program's name", () => {
		// GIVEN the user's decisions, and what else only they run in a terminal
		const usersOwn =
			/`(?:(?:script approve|(?:post|carousel) review|attempt (?:pick|reject)|world pick)\b|review passkey|source download|voice preview)/gu;

		// WHEN the served skills are searched for one without the name
		const bare = SERVED_SKILLS.flatMap(({ files }) =>
			Object.values(files).flatMap((file) => String(file).match(usersOwn) ?? []),
		);

		// THEN there's none
		expect(bare).toEqual([]);
	});

	it("should resolve make-shorts' link to story-direction to the served story-direction", () => {
		// GIVEN make-shorts' relative link to story-direction
		// WHEN it's resolved against make-shorts' address
		const linked = new URL("../story-direction/SKILL.md", skillUri("make-shorts")).href;

		// THEN it's story-direction's address
		expect(linked).toBe(skillUri("story-direction"));
	});
});

describe("the review page's decisions", () => {
	it("should never be reachable from the MCP server's code", () => {
		// GIVEN every source file of the MCP server
		const dir = fileURLToPath(new URL(".", import.meta.url));
		const sources = readdirSync(dir)
			.filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
			.map((name) => readFileSync(join(dir, name), "utf8"));

		// THEN none imports the page's apply or its decider: only the page records a signed batch
		for (const source of sources) {
			expect(source).not.toMatch(/review-page\/(apply|decider)/u);
		}
	});
});
