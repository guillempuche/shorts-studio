import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { commandPath, type ErrorCode, fail, hashBytes } from "@shorts-studio/kernel";
import type { Context } from "@shorts-studio/manifest";
import {
	defineOperation,
	mapBeats,
	p,
	postDir,
	readPost,
	updatePost,
} from "@shorts-studio/manifest";
import { BROKEN_CONFIG, testContext } from "@shorts-studio/manifest/test";
import type { Ports } from "@shorts-studio/usecases/app-ports";
import { readLedger, reserve, spent } from "@shorts-studio/usecases/ledger";
import { configCheck } from "@shorts-studio/usecases/operations/config";
import { type AppOperation, operations } from "@shorts-studio/usecases/operations/index";
import { fakeBrands } from "@shorts-studio/usecases/test/brands";
import { fakeImageMaker, fakePorts } from "@shorts-studio/usecases/test/fakes";
import {
	readyForImages,
	SAVED_SCRIPT,
	seedPost,
	seedUpToDate,
	withDraft,
} from "@shorts-studio/usecases/test/posts";
import { fakeRenderer } from "@shorts-studio/usecases/test/renderer";
import { seedWorld } from "@shorts-studio/usecases/test/worlds";
import { DateTime, Effect, Exit, Fiber, Layer, Runtime, Schema } from "effect";
import { Command } from "effect/cli";
import { TestConsole } from "effect/testing";
import { describe, expect, it, vi } from "vitest";
import {
	aliasCommand,
	batchCode,
	batchError,
	batchFlags,
	cliOutput,
	isBatchable,
	jsonRequested,
	nounCommands,
	parallelFlag,
	root,
	startHere,
} from "./cli.ts";
import { platform } from "./platform.ts";
import { passkeyCommand } from "./review-passkey.ts";
import { postWatchCommand } from "./review-serve.ts";

/** The exit code the runtime gives `exit`, as main.ts's teardown sees it. */
const exitCodeOf = (exit: Exit.Exit<unknown, unknown>): number => {
	let code = -1;
	Runtime.defaultTeardown(exit, (c) => {
		code = c;
	});
	return code;
};

/**
 * Runs `shorts-studio <argv>` in this process with the given ports (in-memory fakes by default)
 * and returns what it printed and the exit code the runtime gives it, so tests check real
 * argument parsing and output.
 */
const runCli = (
	ctx: Context,
	argv: ReadonlyArray<string>,
	ports: Layer.Layer<Ports> = fakePorts(),
	ops: ReadonlyArray<AppOperation> = operations,
): Promise<{
	readonly ok: boolean;
	readonly exitCode: number;
	readonly out: string;
	readonly err: string;
}> =>
	Effect.runPromise(
		Effect.gen(function* () {
			const exit = yield* Effect.exit(cli(ctx, ops)([...argv]));
			return {
				ok: Exit.isSuccess(exit),
				exitCode: exitCodeOf(exit),
				out: (yield* TestConsole.logLines).join("\n"),
				err: (yield* TestConsole.errorLines).join("\n"),
			};
		}).pipe(Effect.provide(Layer.mergeAll(platform, TestConsole.layer, ports, cliOutput(argv)))),
	);

/** The CLI with these operations, as main.ts builds it, less `mcp serve`. */
const cli = (ctx: Context, ops: ReadonlyArray<AppOperation>) =>
	Command.runWith(
		root.pipe(
			Command.withSubcommands([
				...nounCommands<ReturnType<typeof postWatchCommand> | ReturnType<typeof passkeyCommand>>(
					ops,
					ctx,
					{
						post: [postWatchCommand(ctx, fakePorts())],
						review: [passkeyCommand(ctx, fakePorts())],
					},
				),
				aliasCommand(configCheck, ctx, "doctor"),
			]),
		),
		{ version: "0.0.0" },
	);

/**
 * Runs `shorts-studio <argv>` like `runCli`, and interrupts it once `ready()` holds, as Ctrl-C
 * does. Returns what it printed and the exit code the runtime gives it, as main.ts does.
 */
const interruptCli = (
	ctx: Context,
	argv: ReadonlyArray<string>,
	ports: Layer.Layer<Ports>,
	ready: () => boolean,
	ops: ReadonlyArray<AppOperation> = operations,
): Promise<{ readonly exitCode: number; readonly out: string; readonly err: string }> =>
	Effect.runPromise(
		Effect.gen(function* () {
			const running = yield* Effect.forkChild(cli(ctx, ops)([...argv]));
			yield* Effect.promise(() => vi.waitUntil(ready));
			yield* Fiber.interrupt(running);
			return {
				exitCode: exitCodeOf(yield* Fiber.await(running)),
				out: (yield* TestConsole.logLines).join("\n"),
				err: (yield* TestConsole.errorLines).join("\n"),
			};
		}).pipe(Effect.provide(Layer.mergeAll(platform, TestConsole.layer, ports, cliOutput(argv)))),
	);

/** Three posts: two from 2026-11-04 (one with a script) and one from 2026-11-05. */
const threePosts = async () => {
	const ctx = testContext();
	await seedPost(ctx, "2026-11-04-a");
	await seedPost(ctx, "2026-11-04-b", { script: { file: "script.md", hash: "h" } });
	await seedPost(ctx, "2026-11-05-c");
	return ctx;
};

const slugsOf = (out: string) =>
	(JSON.parse(out) as { results: Array<{ post: string }> }).results.map((r) => r.post).sort();

describe("CLI output", () => {
	it("should print a single JSON object with --json", async () => {
		// GIVEN a post created through the CLI
		const ctx = testContext();
		await runCli(ctx, ["post", "create", "--post", "demo"]);

		// WHEN posts are listed as JSON
		const { out } = await runCli(ctx, ["post", "list", "--json"]);

		// THEN stdout is one JSON object holding the result
		const parsed = JSON.parse(out) as {
			ok: boolean;
			command: string;
			result: { posts: Array<{ slug: string }> };
		};
		expect(parsed.ok).toBe(true);
		expect(parsed.command).toBe("post list");
		expect(parsed.result.posts.map((p) => p.slug)).toEqual(["2026-11-04-demo"]);
	});

	it("should answer a link given to source import with a command that can be copied as it is", async () => {
		// GIVEN a post
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-reel");
		const link = "https://example.com/reel/1/";

		// WHEN a link is given as the file
		const argv = ["source", "import", "--post", "2026-11-04-reel", "--file", link];
		const run = await runCli(ctx, [...argv, "--origin", "others", "--kind", "speech", "--json"]);

		// THEN the last step has the link, the post and what was said about the audio, and nothing else
		expect(run.exitCode).toBe(2);
		expect(JSON.parse(run.out).error.nextSteps.at(-1).cli).toBe(
			`shorts-studio source download --url ${link} --post 2026-11-04-reel --origin others --kind speech`,
		);
	});

	it("should print the error's code, message and fix as JSON when a command fails", async () => {
		// GIVEN no posts
		const ctx = testContext();

		// WHEN a missing post is shown with --json
		const run = await runCli(ctx, ["post", "show", "--post", "nope", "--json"]);

		// THEN the run fails, and the JSON carries the error with its fix
		expect(run.ok).toBe(false);
		const parsed = JSON.parse(run.out) as { ok: boolean; error: { code: string; fix: string } };
		expect(parsed.ok).toBe(false);
		expect(parsed.error.code).toBe("not-found");
		expect(parsed.error.fix).toContain("post list");
	});

	it("should print an error's next steps in its JSON", async () => {
		// GIVEN no posts
		const ctx = testContext();

		// WHEN a missing post is shown with --json
		const run = await runCli(ctx, ["post", "show", "--post", "nope", "--json"]);

		// THEN the error carries its step as data: the agent's post list
		const parsed = JSON.parse(run.out) as {
			error: { nextSteps?: Array<{ by: string; tool?: string; cli?: string }> };
		};
		expect(parsed.error.nextSteps?.[0]).toMatchObject({
			by: "agent",
			tool: "post_list",
			cli: "post list",
		});
	});

	it("should print one JSON error object, not help, when a command is called wrong with --json", async () => {
		// GIVEN no posts
		const ctx = testContext();

		// WHEN posts are listed with a flag that doesn't exist, asking for JSON
		const run = await runCli(ctx, ["post", "list", "--colour", "red", "--json"]);

		// THEN the run fails, and stdout holds only a usage error naming the command
		expect(run.ok).toBe(false);
		const parsed = JSON.parse(run.out) as {
			ok: boolean;
			command: string;
			error: { code: string; fix: string };
		};
		expect(parsed.ok).toBe(false);
		expect(parsed.command).toBe("post list");
		expect(parsed.error.code).toBe("usage");
		expect(parsed.error.fix).toContain("post list --help");
	});

	it.each([
		["--json=true", ["post", "list", "--colour", "red", "--json=true"]],
		["--json yes", ["post", "list", "--json", "yes", "--colour", "red"]],
	])(
		"should print one JSON error object when a command is called wrong with %s",
		async (_, argv) => {
			// GIVEN no posts
			const ctx = testContext();

			// WHEN posts are listed with a flag that doesn't exist, asking for JSON in another form
			const run = await runCli(ctx, argv);

			// THEN stdout holds only the usage error
			expect(run.ok).toBe(false);
			expect((JSON.parse(run.out) as { error: { code: string } }).error.code).toBe("usage");
		},
	);

	it("should print one JSON error object when a group of commands is given no command, with --json", async () => {
		// GIVEN no posts
		const ctx = testContext();

		// WHEN `post` is run with no command after it, asking for JSON
		const run = await runCli(ctx, ["post", "--json"]);

		// THEN stdout holds a usage error naming the group, instead of its help
		expect(run.ok).toBe(false);
		const parsed = JSON.parse(run.out) as { command: string; error: { code: string; fix: string } };
		expect(parsed.command).toBe("post");
		expect(parsed.error.code).toBe("usage");
		expect(parsed.error.fix).toContain("post --help");
	});

	it("should tell when --json is asked for, in each form the CLI reads as on", () => {
		// GIVEN the forms a boolean flag takes
		// WHEN each is checked
		// THEN only the ones that turn it on count
		expect(jsonRequested(["post", "list", "--json"])).toBe(true);
		expect(jsonRequested(["post", "list", "--json=yes"])).toBe(true);
		expect(jsonRequested(["post", "list", "--json", "--post", "x"])).toBe(true);
		expect(jsonRequested(["post", "list", "--json=false"])).toBe(false);
		expect(jsonRequested(["post", "list", "--json", "no"])).toBe(false);
		expect(jsonRequested(["post", "list"])).toBe(false);
	});

	it("should name doctor as doctor, the way it was called", async () => {
		// GIVEN no settings
		const ctx = testContext();

		// WHEN doctor runs with --json
		const run = await runCli(ctx, ["doctor", "--json"]);

		// THEN its object names the command as it was typed, as a usage error would
		expect((JSON.parse(run.out) as { command: string }).command).toBe("doctor");
	});

	it("should show a result through its text form without --json, whatever its JSON form", async () => {
		// GIVEN a command whose result can be shown as text but doesn't fit its own output Schema
		const ctx = testContext();
		const odd = defineOperation({
			name: "test_odd",
			description: "Returns a result its Schema doesn't take",
			params: {},
			output: Schema.Struct({ count: Schema.Int }),
			surface: "cli-only",
			spends: false,
			hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
			run: () => Effect.succeed({ count: 1.5 }),
			render: (o) => `count ${o.count}`,
		});

		// WHEN it runs without --json
		const run = await runCli(ctx, ["test", "odd"], fakePorts(), [odd]);

		// THEN its text is shown, since nothing asked for the JSON form
		expect(run.ok).toBe(true);
		expect(run.out).toBe("count 1.5");
	});

	it("should print the error and its fix on stderr without --json", async () => {
		// GIVEN no posts
		const ctx = testContext();

		// WHEN a missing post is shown
		const run = await runCli(ctx, ["post", "show", "--post", "nope"]);

		// THEN stdout stays empty, and stderr says what went wrong and what to do
		expect(run.ok).toBe(false);
		expect(run.out).toBe("");
		expect(run.err).toMatch(/^✗ No post "nope" in .+\n {2}→ List posts with: post list$/);
	});
});

describe("CLI commands", () => {
	it("should give every operation a noun-verb command", () => {
		// GIVEN the registry
		const ctx = testContext();

		// WHEN the CLI is built
		const nouns = new Set(nounCommands(operations, ctx).map((c) => c.name));

		// THEN each operation's noun is a command group
		for (const op of operations) expect(nouns.has(commandPath(op.name)[0]), op.name).toBe(true);
	});

	it("should give no command on posts a param the batch flags would replace", () => {
		// GIVEN the flags every command on one post gains, but --post, which they replace
		const taken = new Set([...Object.keys(batchFlags), ...Object.keys(parallelFlag)]);
		taken.delete("post");

		// WHEN each operation's params are read
		const clashes = operations.filter(isBatchable).flatMap((op) =>
			Object.keys(op.params)
				.filter((key) => taken.has(key))
				.map((key) => `${op.name}.${key}`),
		);

		// THEN none takes one of their names, so its own flag isn't lost on the CLI
		expect(clashes).toEqual([]);
	});

	it("should describe every command group in the help, not repeat its name", () => {
		// GIVEN the registry
		const ctx = testContext();

		// WHEN the CLI is built
		const groups = nounCommands(operations, ctx);

		// THEN each group has a description of its own
		for (const group of groups) expect(group.description, group.name).not.toBe(group.name);
	});
});

describe("the top-level help", () => {
	/** What a run printed, without the colours a terminal would show. */
	const plain = (out: string) => stripVTControlCharacters(out).trimEnd();

	it.each([
		["no command", []],
		["--help", ["--help"]],
		["-h", ["-h"]],
		["--help --json", ["--help", "--json"]],
	])("should end with where to start, given %s", async (_, argv) => {
		// GIVEN a new machine with no posts
		const ctx = testContext();

		// WHEN shorts-studio runs this way
		const run = await runCli(ctx, argv);

		// THEN its help ends with the START HERE block (main.ts's teardown sets the exit code, so
		// main.test.ts checks it)
		expect(plain(run.out)).toMatch(/SUBCOMMANDS/);
		expect(plain(run.out).endsWith(`\n\n${startHere(false)}`)).toBe(true);
	});

	it("should name each first step and where to read more", () => {
		// GIVEN the START HERE block, as a terminal without colours shows it
		const block = startHere(false);

		// THEN it names doctor and its last line, a post's first two commands, the agents' way in
		// and the getting-started doc
		for (const step of [
			"shorts-studio doctor",
			"Ready.",
			"post create --post <slug>",
			"post show --post <slug>",
			"mcp serve",
			"make-shorts skill",
			"https://github.com/guillempuche/shorts-studio/blob/main/docs/getting-started.md",
		]) {
			expect(block).toContain(step);
		}
	});

	it("should make the heading bold only where colours show", () => {
		// GIVEN the block for a terminal with colours and one without
		// THEN only the first carries escape codes, around the same text
		expect(startHere(true)).not.toBe(startHere(false));
		expect(stripVTControlCharacters(startHere(true))).toBe(startHere(false));
	});

	it.each([
		["post --help", ["post", "--help"]],
		["doctor --help", ["doctor", "--help"]],
		["post", ["post"]],
	])("should leave a command's own help without it, given %s", async (_, argv) => {
		// GIVEN a new machine with no posts
		const ctx = testContext();

		// WHEN a command's own help is shown
		const run = await runCli(ctx, argv);

		// THEN it has no START HERE block
		expect(run.out).toContain("USAGE");
		expect(run.out).not.toContain("START HERE");
	});

	it("should leave a usage error at the top level without it", async () => {
		// GIVEN a new machine with no posts
		const ctx = testContext();

		// WHEN a command that doesn't exist is run
		const run = await runCli(ctx, ["nope"]);

		// THEN it fails without the START HERE block
		expect(run.ok).toBe(false);
		expect(run.out + run.err).not.toContain("START HERE");
	});

	it("should print only the usage error object when no command is given with --json", async () => {
		// GIVEN a new machine with no posts
		const ctx = testContext();

		// WHEN shorts-studio runs with --json and nothing else
		const run = await runCli(ctx, ["--json"]);

		// THEN stdout holds one usage error object that points at the help
		expect(run.ok).toBe(false);
		const parsed = JSON.parse(run.out) as { error: { code: string; fix: string } };
		expect(parsed.error.code).toBe("usage");
		expect(parsed.error.fix).toContain("shorts-studio --help");
	});
});

/** `readyForImages` as the user finds it before approving its script. */
const notApproved = () => ({ ...readyForImages(), script: { file: "script.md", hash: "s" } });

describe("spending on the CLI", () => {
	it("should spend nothing and ask for --yes when a spending command runs without it", async () => {
		// GIVEN a post ready for images
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-spend", readyForImages());
		const maker = fakeImageMaker();

		// WHEN images are generated without --yes
		const run = await runCli(
			ctx,
			["image", "generate", "--post", "2026-11-04-spend"],
			fakePorts({ imageMaker: maker }),
		);

		// THEN it shows the estimate and fails asking for confirmation, naming the estimate, with exit 3
		expect(run.ok).toBe(false);
		expect(run.exitCode).toBe(3);
		expect(run.out).toContain("Would generate 2 images");
		expect(run.err).toMatch(/image generate would spend about \$[\d.]+; nothing was spent\./);
		// AND nothing reached the provider
		expect(maker.submits).toHaveLength(0);
	});

	it.each([[[]], [["--yes"]]])(
		"should ask for the user's approval, not for --yes, on an unapproved post run with %j",
		async (flags) => {
			// GIVEN a post with its prompts, whose script the user hasn't approved
			const ctx = testContext();
			await seedPost(ctx, "2026-11-04-spend", notApproved());
			const maker = fakeImageMaker();

			// WHEN its images are generated
			const run = await runCli(
				ctx,
				["image", "generate", "--post", "2026-11-04-spend", "--json", ...flags],
				fakePorts({ imageMaker: maker }),
			);

			// THEN it's refused with the approval, exit 3, and nothing was sent or reserved
			expect(run.exitCode).toBe(3);
			expect(JSON.parse(run.out).error.code).toBe("needs-approval");
			expect(maker.submits).toHaveLength(0);
			expect(await Effect.runPromise(readLedger(ctx))).toEqual([]);
		},
	);

	it("should add up what unapproved posts would cost on one dry run, against the caps", async () => {
		// GIVEN two unapproved posts ($0.02 each) and a $0.03 daily cap, which fits one
		const ctx = testContext({ config: { caps: { dailyUsd: 0.03, postUsd: 1 } } });
		await seedPost(ctx, "2026-11-04-one", notApproved());
		await seedPost(ctx, "2026-11-04-two", notApproved());

		// WHEN both are dry-run together, with --yes given too
		const posts = "2026-11-04-one,2026-11-04-two";
		const run = await runCli(ctx, [
			"image",
			"generate",
			"--post",
			posts,
			"--dry-run",
			"--yes",
			"--json",
		]);

		// THEN each has its price, and the second doesn't fit after the first
		const results = JSON.parse(run.out).results.map(
			(each: { result: { estimateUsd: number; budget: { fits: boolean } } }) => each.result,
		);
		expect(results).toMatchObject([
			{ estimateUsd: 0.02, budget: { fits: true } },
			{ estimateUsd: 0.02, budget: { fits: false } },
		]);
		expect(await Effect.runPromise(readLedger(ctx))).toEqual([]);
	});

	it("should fail over the cap without --yes, as the real run would, with exit 4", async () => {
		// GIVEN a post ready for images, and a daily cap below what they cost
		const ctx = testContext({ config: { caps: { dailyUsd: 0.001 } } });
		await seedPost(ctx, "2026-11-04-spend", readyForImages());
		const maker = fakeImageMaker();

		// WHEN images are generated without --yes
		const run = await runCli(
			ctx,
			["image", "generate", "--post", "2026-11-04-spend", "--json"],
			fakePorts({ imageMaker: maker }),
		);

		// THEN it fails with over-budget, not needs-confirmation, and exits 4
		const output = JSON.parse(run.out);
		expect(output.error.code).toBe("over-budget");
		expect(output.error.fix).toContain("caps.dailyUsd");
		expect(run.exitCode).toBe(4);
		// AND nothing was reserved or sent
		expect(maker.submits).toHaveLength(0);
		expect(await Effect.runPromise(readLedger(ctx))).toHaveLength(0);
	});

	it("should fail with missing-key without --yes when the key isn't set, with exit 1", async () => {
		// GIVEN a post ready for images, and an image provider whose key isn't set
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-spend", readyForImages());
		const maker = fakeImageMaker({ keys: [{ env: "FAKE_IMAGES_KEY", keychain: "fake-images" }] });

		// WHEN images are generated without --yes
		const run = await runCli(
			ctx,
			["image", "generate", "--post", "2026-11-04-spend", "--json"],
			fakePorts({ imageMaker: maker }),
		);

		// THEN it fails with missing-key, naming the key, and exits 1
		const output = JSON.parse(run.out);
		expect(output.error.code).toBe("missing-key");
		expect(output.error.message).toContain("FAKE_IMAGES_KEY");
		expect(run.exitCode).toBe(1);
	});

	it("should fail with failed without --yes while a setting can't be used, with exit 1", async () => {
		// GIVEN a post ready for images, and a config.json that couldn't be used
		const ctx = testContext({ settingsIssues: [BROKEN_CONFIG] });
		await seedPost(ctx, "2026-11-04-spend", readyForImages());

		// WHEN images are generated without --yes
		const run = await runCli(ctx, ["image", "generate", "--post", "2026-11-04-spend", "--json"]);

		// THEN it fails with failed, naming the setting, and exits 1
		const output = JSON.parse(run.out);
		expect(output.error.code).toBe("failed");
		expect(output.error.message).toContain("/data/config.json");
		expect(run.exitCode).toBe(1);
	});

	it("should fetch saved requests without --yes, since that spends nothing", async () => {
		// GIVEN a post whose two beats' requests were sent and saved, then cut short by Ctrl-C
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-spend", readyForImages());
		const maker = fakeImageMaker();
		maker.answer = "never";
		const ports = fakePorts({ imageMaker: maker });
		await interruptCli(
			ctx,
			["image", "generate", "--post", "2026-11-04-spend", "--yes"],
			ports,
			() => maker.waits === 2,
		);
		maker.answer = "image";

		// WHEN images are generated without --yes
		const run = await runCli(ctx, ["image", "generate", "--post", "2026-11-04-spend"], ports);

		// THEN both images are fetched and saved, no new request is sent, and it exits 0
		expect(run.exitCode).toBe(0);
		const post = await Effect.runPromise(readPost(ctx, "2026-11-04-spend"));
		expect(post.beats?.items.every((b) => b.image !== undefined)).toBe(true);
		expect(maker.submits).toHaveLength(2);
		expect(run.out).toContain("resumed 2");
	});

	it("should give each post of a batch its own outcome without --yes", async () => {
		// GIVEN two posts ready for images ($0.02 each) and a $0.03 daily cap, which fits one
		const ctx = testContext({ config: { caps: { dailyUsd: 0.03, postUsd: 1 } } });
		await seedPost(ctx, "2026-11-04-one", readyForImages());
		await seedPost(ctx, "2026-11-04-two", readyForImages());

		// WHEN both are generated without --yes
		const run = await runCli(ctx, [
			"image",
			"generate",
			"--post",
			"2026-11-04-one,2026-11-04-two",
			"--json",
		]);

		// THEN the first shows its estimate, and the second fails over the cap
		const output = JSON.parse(run.out) as {
			results: Array<{ ok: boolean; result?: { dryRun: boolean }; error?: { code: string } }>;
		};
		expect(output.results[0]).toMatchObject({ ok: true, result: { dryRun: true } });
		expect(output.results[1]).toMatchObject({ ok: false, error: { code: "over-budget" } });
	});

	it("should print one JSON object holding the estimate and the error when --yes is missing", async () => {
		// GIVEN a post ready for images
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-spend", readyForImages());

		// WHEN images are generated with --json but without --yes
		const run = await runCli(ctx, ["image", "generate", "--post", "2026-11-04-spend", "--json"]);

		// THEN stdout holds exactly one object
		const lines = run.out.split("\n").filter((line) => line.trim() !== "");
		expect(lines).toHaveLength(1);
		// AND it carries both the estimate and the request for confirmation
		const output = JSON.parse(lines[0] ?? "");
		expect(output.ok).toBe(false);
		expect(output.result.planned).toHaveLength(2);
		expect(output.error.code).toBe("needs-confirmation");
	});

	it("should name a setting that can't be used on stderr, and still run a command that spends nothing", async () => {
		// GIVEN a config.json setting that couldn't be used
		const ctx = testContext({ settingsIssues: [BROKEN_CONFIG] });

		// WHEN the budget is shown as JSON
		const run = await runCli(ctx, ["budget", "show", "--json"]);

		// THEN it runs, and stdout still holds only its one object
		expect(run.ok).toBe(true);
		expect(JSON.parse(run.out).ok).toBe(true);
		// AND stderr names the file and the problem
		expect(run.err).toContain('/data/config.json: captions.fontSize: Expected a number, got "big"');
	});

	it("should add up a batch dry run, so the posts that together pass the cap don't all fit", async () => {
		// GIVEN two posts ready for images ($0.02 each) and a $0.03 daily cap, which fits one
		const ctx = testContext({ config: { caps: { dailyUsd: 0.03, postUsd: 1 } } });
		await seedPost(ctx, "2026-11-04-one", readyForImages());
		await seedPost(ctx, "2026-11-04-two", readyForImages());

		// WHEN both are planned in one dry run
		const run = await runCli(ctx, [
			"image",
			"generate",
			"--post",
			"2026-11-04-one,2026-11-04-two",
			"--dry-run",
			"--json",
		]);

		// THEN the first fits, and the second doesn't, counting what the first planned
		const fits = JSON.parse(run.out).results.map(
			(r: { result: { budget: { fits: boolean } } }) => r.result.budget.fits,
		);
		expect(fits).toEqual([true, false]);
	});

	it("should not count a post that can't go ahead toward the next posts of a batch dry run", async () => {
		// GIVEN $0.01 already spent on the first post, a $0.025 per-post cap it would pass, and a
		// $0.035 daily cap that fits the second post's $0.02 only if the first doesn't count
		const ctx = testContext({ config: { caps: { dailyUsd: 0.035, postUsd: 0.025 } } });
		await seedPost(ctx, "2026-11-04-one", readyForImages());
		await seedPost(ctx, "2026-11-04-two", readyForImages());
		await Effect.runPromise(
			reserve(ctx, {
				provider: "fake-images",
				model: "fake-fast",
				post: "2026-11-04-one",
				unit: "image",
				units: 1,
				usdPerUnit: 0.01,
				usd: 0.01,
			}),
		);

		// WHEN both are planned in one dry run
		const run = await runCli(ctx, [
			"image",
			"generate",
			"--post",
			"2026-11-04-one,2026-11-04-two",
			"--dry-run",
			"--json",
		]);

		// THEN the first doesn't fit its post's cap, and the second still fits the day's
		const fits = JSON.parse(run.out).results.map(
			(r: { result: { budget: { fits: boolean } } }) => r.result.budget.fits,
		);
		expect(fits).toEqual([false, true]);
	});

	it("should not warn about settings on doctor, which lists them itself", async () => {
		// GIVEN a setting that couldn't be used
		const ctx = testContext({
			settingsIssues: [BROKEN_CONFIG],
		});

		// WHEN doctor runs
		const run = await runCli(ctx, ["doctor", "--json"]);

		// THEN stderr carries no warning line, since doctor's own result names the setting
		expect(run.err).not.toContain("A setting can't be used");
	});

	it("should say a dry run won't fit today's cap, and still succeed, since it spent nothing", async () => {
		// GIVEN a post ready for images, and a daily cap below what they cost
		const ctx = testContext({ config: { caps: { dailyUsd: 0.001 } } });
		await seedPost(ctx, "2026-11-04-spend", readyForImages());

		// WHEN images are planned with --dry-run
		const run = await runCli(ctx, [
			"image",
			"generate",
			"--post",
			"2026-11-04-spend",
			"--dry-run",
			"--json",
		]);

		// THEN it succeeds, and its budget says the estimate doesn't fit, naming the daily cap
		expect(run.ok).toBe(true);
		const output = JSON.parse(run.out);
		expect(output.result.budget).toMatchObject({ fits: false, stoppedBy: "caps.dailyUsd" });
	});

	it("should spend once --yes is given", async () => {
		// GIVEN a post ready for images
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-spend", readyForImages());
		const maker = fakeImageMaker();

		// WHEN images are generated with --yes
		const run = await runCli(
			ctx,
			["image", "generate", "--post", "2026-11-04-spend", "--yes"],
			fakePorts({ imageMaker: maker }),
		);

		// THEN both images were paid for
		expect(run.ok).toBe(true);
		expect(maker.submits).toHaveLength(2);
	});
});

describe("interrupting a run on the CLI", () => {
	it("should print one JSON object with code interrupted when a run is interrupted, and exit 130", async () => {
		// GIVEN a post ready for images, and a provider that never sends the images back
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-spend", readyForImages());
		const maker = fakeImageMaker();
		maker.answer = "never";

		// WHEN images are generated with --json, and the run is interrupted while it waits
		const run = await interruptCli(
			ctx,
			["image", "generate", "--post", "2026-11-04-spend", "--yes", "--json"],
			fakePorts({ imageMaker: maker }),
			() => maker.waits === 2,
		);

		// THEN stdout holds one object, with code interrupted
		const output = JSON.parse(run.out) as { ok: boolean; error: { code: string; fix: string } };
		expect(output.ok).toBe(false);
		expect(output.error.code).toBe("interrupted");
		// AND its fix says to run the same command again, without --reroll, to resume
		expect(output.error.fix).toContain("Run the same image generate command again");
		expect(output.error.fix).toContain("fetched without paying again; leave out --reroll");
		// AND the run exits 130
		expect(run.exitCode).toBe(130);
	});

	it("should print an interrupted run's error and fix on stderr without --json", async () => {
		// GIVEN a post ready for images, and a provider that never sends the images back
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-spend", readyForImages());
		const maker = fakeImageMaker();
		maker.answer = "never";

		// WHEN images are generated, and the run is interrupted while it waits
		const run = await interruptCli(
			ctx,
			["image", "generate", "--post", "2026-11-04-spend", "--yes"],
			fakePorts({ imageMaker: maker }),
			() => maker.waits === 2,
		);

		// THEN stderr ends with the error and its fix, and stdout stays empty
		expect(run.out).toBe("");
		expect(run.err).toContain("✗ image generate was interrupted.\n  → Run the same image generate");
		expect(run.exitCode).toBe(130);
	});
});

describe("batching posts on the CLI", () => {
	it("should run once per post in a comma-separated list", async () => {
		// GIVEN three posts
		const ctx = await threePosts();

		// WHEN two are shown at once
		const run = await runCli(ctx, [
			"post",
			"show",
			"--post",
			"2026-11-04-a,2026-11-05-c",
			"--json",
		]);

		// THEN both results come back
		expect(slugsOf(run.out)).toEqual(["2026-11-04-a", "2026-11-05-c"]);
	});

	it("should select posts by the day they were created and by stage", async () => {
		// GIVEN three posts, one with a script
		const ctx = await threePosts();

		// WHEN posts are selected by day, then by stage
		const byDay = await runCli(ctx, ["post", "show", "--day", "2026-11-04", "--json"]);
		const byStage = await runCli(ctx, ["post", "show", "--in-stage", "idea", "--json"]);

		// THEN the day's two posts, then the two without a script, are chosen
		expect(slugsOf(byDay.out)).toEqual(["2026-11-04-a", "2026-11-04-b"]);
		expect(slugsOf(byStage.out)).toEqual(["2026-11-04-a", "2026-11-05-c"]);
	});

	it("should leave an archived post out of today's posts, unless asked for by stage", async () => {
		// GIVEN three posts, and one of today's archived
		const ctx = await threePosts();
		await seedPost(ctx, "2026-11-04-old", { archivedAt: "2026-11-04T08:00:00.000Z" });

		// WHEN today's posts are shown, then the archived ones
		const today = await runCli(ctx, ["post", "show", "--day", "today", "--json"]);
		const archived = await runCli(ctx, ["post", "show", "--in-stage", "archived", "--json"]);

		// THEN today's selection leaves it out, and asking for stage archived shows it
		expect(slugsOf(today.out)).toEqual(["2026-11-04-a", "2026-11-04-b"]);
		expect((JSON.parse(archived.out) as { result: { slug: string } }).result.slug).toBe(
			"2026-11-04-old",
		);
	});

	it("should select today's posts with --day today", async () => {
		// GIVEN three posts, and today is 2026-11-04
		const ctx = await threePosts();

		// WHEN today's posts are shown
		const run = await runCli(ctx, ["post", "show", "--day", "today", "--json"]);

		// THEN the two from 2026-11-04 are chosen
		expect(slugsOf(run.out)).toEqual(["2026-11-04-a", "2026-11-04-b"]);
	});

	it("should give a post with a broken world its fix, and every other post its own step", async () => {
		// GIVEN two of today's posts ready for their draft, one in a world with a misspelt key
		const ctx = testContext();
		const { draft: _, ...images } = withDraft();
		seedWorld(ctx, "dream", { stile: "pastel haze" });
		await seedUpToDate(ctx, "2026-11-04-a", { ...images, world: "dream" });
		await seedUpToDate(ctx, "2026-11-04-b", images);

		// WHEN today's posts are shown
		const run = await runCli(ctx, ["post", "show", "--day", "today", "--json"]);

		// THEN the batch succeeds, and only the first post is sent to its world
		const { ok, results } = JSON.parse(run.out) as {
			ok: boolean;
			results: Array<{ post: string; result: { next: string } }>;
		};
		const nextOf = new Map(results.map(({ post, result }) => [post, result.next]));
		expect(ok).toBe(true);
		expect(nextOf.get("2026-11-04-a")).toMatch(
			/^world add --name dream --repair show .*dream\.json/,
		);
		expect(nextOf.get("2026-11-04-b")).toMatch(/^draft render/);
	});

	it("should take today as the local day with --day today", async () => {
		// GIVEN three posts, and a machine in Madrid at 00:30 on 5 November (still 4 November in UTC)
		const ctx = {
			...(await threePosts()),
			timeZone: DateTime.zoneMakeNamedUnsafe("Europe/Madrid"),
			now: () => new Date("2026-11-04T23:30:00Z"),
		};

		// WHEN today's posts are shown
		const run = await runCli(ctx, ["post", "show", "--day", "today", "--json"]);

		// THEN only the post from 5 November is chosen, so it runs as a single post
		expect((JSON.parse(run.out) as { result: { slug: string } }).result.slug).toBe("2026-11-05-c");
	});

	it("should select a copied post folder by its own name, not the name its post.json carries", async () => {
		// GIVEN a post, and a copy of its folder under another name from the same day
		const ctx = await threePosts();
		cpSync(postDir(ctx, "2026-11-04-a"), postDir(ctx, "2026-11-04-copy"), { recursive: true });

		// WHEN that day's posts are shown, and listed
		const shown = await runCli(ctx, ["post", "show", "--day", "2026-11-04", "--json"]);
		const listed = await runCli(ctx, ["post", "list", "--json"]);

		// THEN the copy is selected by its folder's name, and the original only once
		expect(slugsOf(shown.out)).toEqual(["2026-11-04-a", "2026-11-04-b", "2026-11-04-copy"]);
		expect(
			(JSON.parse(listed.out) as { result: { posts: Array<{ slug: string }> } }).result.posts
				.map((post) => post.slug)
				.sort(),
		).toEqual(["2026-11-04-a", "2026-11-04-b", "2026-11-04-copy", "2026-11-05-c"]);
	});

	it("should say how many posts failed after printing each error", async () => {
		// GIVEN one real post
		const ctx = await threePosts();

		// WHEN it's shown together with a post that doesn't exist
		const run = await runCli(ctx, ["post", "show", "--post", "2026-11-04-a,2026-11-04-nope"]);

		// THEN the real post is shown and the missing one's error printed
		expect(run.out).toContain("── 2026-11-04-a");
		expect(run.err).toContain('No post "2026-11-04-nope"');
		// AND the run fails, its last words counting the failures
		expect(run.ok).toBe(false);
		expect(run.err).toContain("1 of 2 posts failed.");
	});

	it("should give a batch that partly failed the documented error object with --json", async () => {
		// GIVEN one real post
		const ctx = await threePosts();

		// WHEN it's shown as JSON together with a post that doesn't exist
		const run = await runCli(ctx, [
			"post",
			"show",
			"--post",
			"2026-11-04-a,2026-11-04-nope",
			"--json",
		]);

		// THEN the one object holds each post's outcome and the error the run ended with
		const parsed = JSON.parse(run.out) as {
			ok: boolean;
			results: Array<{ post: string; ok: boolean }>;
			error: { code: string; message: string };
		};
		expect(parsed.ok).toBe(false);
		expect(parsed.results.map((r) => r.ok)).toEqual([true, false]);
		expect(parsed.error.message).toBe("1 of 2 posts failed.");
		// AND its code is the failed post's
		expect(parsed.error.code).toBe("not-found");
	});

	it("should refuse --dry-run on a command that spends nothing", async () => {
		// GIVEN a post
		const ctx = await threePosts();

		// WHEN a non-spending command is given --dry-run
		const run = await runCli(ctx, [
			"post",
			"show",
			"--post",
			"2026-11-04-a",
			"--dry-run",
			"--json",
		]);

		// THEN it does nothing and says it's a usage error
		expect(run.ok).toBe(false);
		expect(JSON.parse(run.out).error.code).toBe("usage");
	});

	it("should take --dry-run on transcription, which spends, and run it without --yes", async () => {
		// GIVEN a post with two minutes of audio
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-talk", {
			audio: {
				file: "audio/audio.m4a",
				hash: "a",
				origin: "mine",
				kind: "speech",
				durationSec: 120,
				source: "talk.m4a",
			},
		});
		const args = ["audio", "transcribe", "--post", "2026-11-04-talk", "--json"];

		// WHEN its audio is transcribed as a dry run, then for real without --yes
		const dry = await runCli(ctx, [...args, "--dry-run"]);
		const real = await runCli(ctx, args);

		// THEN the dry run reports the estimate, and the real run transcribes
		expect(dry.ok).toBe(true);
		expect(JSON.parse(dry.out).result).toMatchObject({ dryRun: true, words: 0 });
		expect(real.ok).toBe(true);
		expect(JSON.parse(real.out).result).toMatchObject({ dryRun: false, words: 2 });
	});

	it("should refuse to run without a post", async () => {
		// GIVEN posts exist
		const ctx = await threePosts();

		// WHEN a post command gets no selection
		const run = await runCli(ctx, ["post", "show", "--json"]);

		// THEN it fails with a usage error that says how to choose
		expect(run.ok).toBe(false);
		const error = JSON.parse(run.out).error as { code: string; fix: string };
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--post");
	});

	it("should refuse a day that isn't a date", async () => {
		// GIVEN posts exist
		const ctx = await threePosts();

		// WHEN posts are selected by a day written in words
		const run = await runCli(ctx, ["post", "show", "--day", "yesterday", "--json"]);

		// THEN it is a usage error
		expect(run.ok).toBe(false);
		expect(JSON.parse(run.out).error.code).toBe("usage");
	});
});

describe("structured values on the CLI", () => {
	/** A post with two planned beats and no prompts. */
	const withBeats = async () => {
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-beats", {
			beats: {
				inputHash: "b",
				items: [
					{ index: 0, start: 0, end: 2, text: "one" },
					{ index: 1, start: 2, end: 4, text: "two" },
				],
			},
		});
		return ctx;
	};
	const promptsOf = async (ctx: Context) =>
		(await Effect.runPromise(readPost(ctx, "2026-11-04-beats"))).beats?.items.map((b) => b.prompt);

	it("should read --beats as JSON text, the same list the MCP tool takes", async () => {
		// GIVEN a post with two beats
		const ctx = await withBeats();

		// WHEN their prompts are passed inline as JSON text
		const beats = JSON.stringify([
			{ beat: 0, moment: "hook", prompt: "a red door" },
			{ beat: 1, prompt: "a blue sky" },
		]);
		const run = await runCli(ctx, ["beat", "set", "--post", "2026-11-04-beats", "--beats", beats]);

		// THEN both beats have their prompts
		expect(run.exitCode).toBe(0);
		expect(await promptsOf(ctx)).toEqual(["a red door", "a blue sky"]);
	});

	it("should refuse --beats that isn't JSON with exit 2, changing nothing", async () => {
		// GIVEN a post with two beats
		const ctx = await withBeats();

		// WHEN the beats given aren't JSON
		const run = await runCli(ctx, [
			"beat",
			"set",
			"--post",
			"2026-11-04-beats",
			"--beats",
			"not json",
			"--json",
		]);

		// THEN it is a usage error (main.ts exits 2 on it), and no beat changes
		expect(run.ok).toBe(false);
		expect(JSON.parse(run.out).error.code).toBe("usage");
		expect(await promptsOf(ctx)).toEqual([undefined, undefined]);
	});

	it("should refuse a script given both inline and as a file, with exit 2", async () => {
		// GIVEN a post
		const ctx = await withBeats();

		// WHEN its script comes as text and as a file at once
		const run = await runCli(ctx, [
			"script",
			"set",
			"--post",
			"2026-11-04-beats",
			"--text",
			"# A",
			"--file",
			"script.md",
		]);

		// THEN it exits 2, and no script is saved
		expect(run.exitCode).toBe(2);
		expect((await Effect.runPromise(readPost(ctx, "2026-11-04-beats"))).script).toBeUndefined();
	});
});

describe("picking posts for a batch", () => {
	it("should refuse --post together with --day, running nothing", async () => {
		// GIVEN posts exist
		const ctx = await threePosts();

		// WHEN a post and a day are both given
		const run = await runCli(ctx, [
			"post",
			"show",
			"--post",
			"2026-11-04-a",
			"--day",
			"today",
			"--json",
		]);

		// THEN it is a usage error, exit 2, saying to pick one way
		expect(run.exitCode).toBe(2);
		const { error, results } = JSON.parse(run.out);
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--day and --in-stage");
		expect(results).toBeUndefined();
	});

	it("should refuse a day that doesn't exist", async () => {
		// GIVEN posts exist
		const ctx = await threePosts();

		// WHEN posts are picked by 2026-13-45
		const run = await runCli(ctx, ["post", "show", "--day", "2026-13-45", "--json"]);

		// THEN it is a usage error, exit 2
		expect(run.exitCode).toBe(2);
		expect(JSON.parse(run.out).error.code).toBe("usage");
	});

	it("should report a damaged post of the day as its own failure, and run the others", async () => {
		// GIVEN three posts, one of today's damaged by hand
		const ctx = await threePosts();
		writeFileSync(join(postDir(ctx, "2026-11-04-b"), "post.json"), "{ cut off");

		// WHEN today's posts are shown
		const run = await runCli(ctx, ["post", "show", "--day", "2026-11-04", "--json"]);

		// THEN the other post is shown, and the damaged one's result is its error
		const { results } = JSON.parse(run.out) as {
			results: Array<{ post: string; ok: boolean; error?: { message: string } }>;
		};
		expect(results.map((r) => [r.post, r.ok])).toEqual([
			["2026-11-04-b", false],
			["2026-11-04-a", true],
		]);
		expect(results[0]?.error?.message).toContain("isn't JSON");
	});

	it("should leave a damaged post out of a batch by stage, naming it on stderr", async () => {
		// GIVEN three posts, one damaged by hand
		const ctx = await threePosts();
		writeFileSync(join(postDir(ctx, "2026-11-04-b"), "post.json"), "{ cut off");

		// WHEN the posts at stage idea are shown
		const run = await runCli(ctx, ["post", "show", "--in-stage", "idea", "--json"]);

		// THEN the readable ones run, and stderr names the damaged one
		expect(slugsOf(run.out)).toEqual(["2026-11-04-a", "2026-11-05-c"]);
		expect(run.err).toContain("2026-11-04-b left out");
	});
});

describe("a batch's error", () => {
	/** An operation on one post that fails with the code its slug names: 2026-11-04-provider. */
	const failing = defineOperation({
		name: "test_fail",
		description: "Fails as the post's name says",
		params: { post: p.string("Post"), note: p.optional(p.string("A flag to keep")) },
		output: Schema.Struct({}),
		surface: "cli-and-mcp",
		spends: false,
		hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
		run: ({ post }) => {
			const code = post.replace(/^\d{4}-\d{2}-\d{2}-/, "");
			return code === "fine"
				? Effect.succeed({})
				: Effect.fail(fail(code as ErrorCode, `${post} failed.`, "Its own fix."));
		},
	});
	const batch = (posts: ReadonlyArray<string>, extra: ReadonlyArray<string> = []) =>
		runCli(
			testContext(),
			["test", "fail", "--post", posts.join(","), ...extra, "--json"],
			fakePorts(),
			[failing],
		);

	it("should fail with the code every failed post shares, exiting 3 when they wait on the user", async () => {
		// GIVEN two posts that both wait for the user's approval
		// WHEN they run as a batch
		const run = await batch(["2026-11-04-needs-approval", "2026-11-05-needs-approval"]);

		// THEN the batch fails with needs-approval and exits 3
		expect(run.exitCode).toBe(3);
		const { error } = JSON.parse(run.out);
		expect(error.code).toBe("needs-approval");
		// AND its fix names the posts and says they wait on the user
		expect(error.fix).toContain("2026-11-04-needs-approval, 2026-11-05-needs-approval");
		expect(error.fix).toContain("wait on the user");
	});

	it("should put a cap before a missing post, exiting 4", async () => {
		// GIVEN one post over the cap and one that doesn't exist
		// WHEN they run as a batch
		const run = await batch(["2026-11-04-over-budget", "2026-11-05-not-found"]);

		// THEN the batch fails with over-budget and exits 4
		expect(run.exitCode).toBe(4);
		expect(JSON.parse(run.out).error.code).toBe("over-budget");
	});

	it("should name the command on just the failed posts, with the same flags", async () => {
		// GIVEN three posts, two of which fail at the provider
		// WHEN they run as a batch with another flag
		const run = await batch(
			["2026-11-04-provider", "2026-11-05-fine", "2026-11-06-provider"],
			["--note", "keep"],
		);

		// THEN the batch fails with provider, naming the command on the two
		const { error } = JSON.parse(run.out);
		expect(error.code).toBe("provider");
		expect(error.fix).toContain(
			"test fail --post 2026-11-04-provider,2026-11-06-provider --note keep",
		);
	});

	it("should fall back to failed when the codes differ and none waits on the user", () => {
		// GIVEN posts that failed differently
		// THEN the batch's code is failed, unless one waits on a cap or an approval
		expect(batchCode(["provider", "not-found"])).toBe("failed");
		expect(batchCode(["provider", "needs-approval"])).toBe("needs-approval");
		expect(batchCode(["needs-approval", "over-budget"])).toBe("over-budget");
	});
});

describe("usage errors that point at the flag meant", () => {
	it("should name --stage when post list gets --in-stage", async () => {
		// GIVEN posts exist
		const ctx = await threePosts();

		// WHEN post list gets the batch flag
		const run = await runCli(ctx, ["post", "list", "--in-stage", "idea", "--json"]);

		// THEN it is a usage error whose fix names --stage
		const { error } = JSON.parse(run.out);
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--stage <stage>");
	});

	it("should name --in-stage when a batch command gets --stage, in text too", async () => {
		// GIVEN posts exist
		const ctx = await threePosts();

		// WHEN draft render gets post list's flag, without --json
		const run = await runCli(ctx, ["draft", "render", "--stage", "idea"]);

		// THEN stderr names --in-stage
		expect(run.ok).toBe(false);
		expect(run.err).toContain("--in-stage <stage>");
	});

	it("should say to separate several posts with commas when --post is given twice", async () => {
		// GIVEN posts exist
		const ctx = await threePosts();

		// WHEN two posts come as two flags
		const run = await runCli(ctx, [
			"draft",
			"render",
			"--post",
			"2026-11-04-a",
			"--post",
			"2026-11-04-b",
			"--json",
		]);

		// THEN it is a usage error whose fix names --post a,b
		const { error } = JSON.parse(run.out);
		expect(error.code).toBe("usage");
		expect(error.fix).toContain("--post a,b");
	});
});

describe("--json however the CLI is called", () => {
	it("should print the version as one object", async () => {
		// GIVEN the CLI
		// WHEN the version is asked for as JSON
		const run = await runCli(testContext(), ["--version", "--json"]);

		// THEN stdout is one object holding it
		expect(JSON.parse(run.out)).toEqual({
			ok: true,
			outputVersion: 1,
			command: "version",
			result: { version: "0.0.0" },
		});
	});

	it("should print a usage error object for a --json value it doesn't take", async () => {
		// GIVEN the CLI
		// WHEN --json is given a word that's neither yes nor no
		const run = await runCli(testContext(), ["post", "list", "--json=maybe"]);

		// THEN stdout holds one usage error object
		expect(run.ok).toBe(false);
		expect(JSON.parse(run.out).error.code).toBe("usage");
	});

	it("should not start the wizard with --json, failing as a usage error", async () => {
		// GIVEN the CLI
		// WHEN the wizard is asked for with --json
		const run = await runCli(testContext(), ["post", "list", "--wizard", "--json"]);

		// THEN no question is asked, and stdout holds one usage error object
		expect(run.ok).toBe(false);
		expect(JSON.parse(run.out).error.code).toBe("usage");
	});
});

describe("a mixed batch's fix", () => {
	it("should name the posts that wait on the user apart from the ones to run again", () => {
		// GIVEN one post over the cap and one that failed at the provider
		const error = batchError(
			[
				{ post: "a", code: "over-budget" },
				{ post: "b", code: "provider" },
			],
			2,
			(posts) => `test fail --post ${posts.join(",")}`,
		);

		// THEN the batch is over budget, a waits on the user, and only b is run again
		expect(error.code).toBe("over-budget");
		expect(error.fix).toContain("a wait on the user");
		expect(error.fix).toContain("test fail --post b");
	});
});

describe("running a batch's posts in parallel", () => {
	/**
	 * A command that takes `ms` for each post (the first post slowest) and counts how many posts
	 * run at once, logging one line per post.
	 */
	const counting = (options: { readonly failOn?: string; readonly hangOn?: string } = {}) => {
		const seen = { inFlight: 0, most: 0, started: [] as Array<string> };
		const op = defineOperation({
			name: "test_wait",
			description: "Waits a little for each post.",
			params: { post: p.string("Post slug") },
			output: Schema.Struct({ post: Schema.String }),
			surface: "cli-and-mcp",
			spends: false,
			hints: { readonly: true, destructive: false, idempotent: true, openWorld: false },
			run: (input, ctx) =>
				Effect.gen(function* () {
					seen.inFlight++;
					seen.most = Math.max(seen.most, seen.inFlight);
					seen.started.push(input.post);
					ctx.log("working");
					if (input.post === options.hangOn) yield* Effect.never;
					yield* Effect.sleep(input.post.endsWith("-1") ? 60 : 10);
					if (input.post === options.failOn) {
						return yield* fail("over-budget", "Over the cap.", "Ask the user.");
					}
					return { post: input.post };
				}).pipe(Effect.ensuring(Effect.sync(() => seen.inFlight--))),
			render: (o) => `done ${o.post}`,
		});
		return { op, seen };
	};
	const FIVE = ["p-1", "p-2", "p-3", "p-4", "p-5"].join(",");

	it("should run at most N posts at once with --parallel N, reporting them in the order given", async () => {
		// GIVEN five posts and a command whose first post is the slowest
		const { op, seen } = counting();

		// WHEN it runs on them with --parallel 3, as text and then as JSON
		const text = await runCli(
			testContext(),
			["test", "wait", "--post", FIVE, "--parallel", "3"],
			fakePorts(),
			[op],
		);
		const most = seen.most;
		const json = await runCli(
			testContext(),
			["test", "wait", "--post", FIVE, "--parallel", "3", "--json"],
			fakePorts(),
			[op],
		);

		// THEN no more than 3 ran at once
		expect(most).toBe(3);
		// AND the results are listed in the order the posts were given, though the first ended last
		expect(text.out.split("\n").filter((line) => line.startsWith("── "))).toEqual(
			["p-1", "p-2", "p-3", "p-4", "p-5"].map((post) => `── ${post}`),
		);
		expect(
			(JSON.parse(json.out) as { results: Array<{ post: string }> }).results.map((r) => r.post),
		).toEqual(["p-1", "p-2", "p-3", "p-4", "p-5"]);
	});

	it("should run one post after another without --parallel", async () => {
		// GIVEN five posts
		const { op, seen } = counting();

		// WHEN the command runs on them without --parallel
		await runCli(testContext(), ["test", "wait", "--post", FIVE], fakePorts(), [op]);

		// THEN one ran at a time
		expect(seen.most).toBe(1);
	});

	it("should start each log line of a batch with the post's slug", async () => {
		// GIVEN two posts, and a context that keeps the log
		const lines: Array<string> = [];
		const { op } = counting();

		// WHEN the command runs on both
		await runCli(
			testContext({ log: (line) => lines.push(line) }),
			["test", "wait", "--post", "p-1,p-2", "--parallel", "2"],
			fakePorts(),
			[op],
		);

		// THEN every line says which post it's about
		expect(lines.sort()).toEqual(["p-1: working", "p-2: working"]);
	});

	it("should refuse --parallel below 1", async () => {
		// GIVEN two posts
		const { op, seen } = counting();

		// WHEN the command is asked to run none at once
		const run = await runCli(
			testContext(),
			["test", "wait", "--post", "p-1,p-2", "--parallel", "0"],
			fakePorts(),
			[op],
		);

		// THEN it exits 2 and runs nothing
		expect(run.exitCode).toBe(2);
		expect(seen.started).toEqual([]);
	});

	it("should offer no --parallel on a decision that's the user's", async () => {
		// GIVEN today's posts
		const ctx = await threePosts();

		// WHEN script approve is asked to run on two at once
		const run = await runCli(ctx, [
			"script",
			"approve",
			"--day",
			"today",
			"--parallel",
			"2",
			"--json",
		]);

		// THEN it's a usage error, since script approve takes no --parallel
		expect(run.ok).toBe(false);
		expect(JSON.parse(run.out).error.code).toBe("usage");
	});

	it("should run a dry run one post at a time, saying so, whatever --parallel says", async () => {
		// GIVEN two posts ready for images
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a", readyForImages());
		await seedPost(ctx, "2026-11-04-b", readyForImages());

		// WHEN their images are estimated with --parallel 2
		const run = await runCli(ctx, [
			"image",
			"generate",
			"--post",
			"2026-11-04-a,2026-11-04-b",
			"--parallel",
			"2",
			"--dry-run",
		]);

		// THEN it says the dry run goes one post at a time, and estimates both
		expect(run.err).toContain("A dry run goes one post at a time");
		expect(run.out.match(/Would generate 2 images/g)).toHaveLength(2);
	});

	it("should report the finished posts and exit 130 when a parallel batch is interrupted", async () => {
		// GIVEN five posts: one that fails over the cap, and one that never finishes
		const { op, seen } = counting({ failOn: "p-2", hangOn: "p-5" });

		// WHEN the batch runs with --parallel 5 and --json, and is interrupted once only p-5 is left
		const run = await interruptCli(
			testContext(),
			["test", "wait", "--post", FIVE, "--parallel", "5", "--json"],
			fakePorts(),
			() => seen.started.length === 5 && seen.inFlight === 1,
			[op],
		);

		// THEN every post is reported: the finished ones as they ended, the last as interrupted
		const output = JSON.parse(run.out) as {
			error: { code: string };
			results: Array<{ post: string; ok: boolean; error?: { code: string } }>;
		};
		expect(output.results.map((r) => [r.post, r.ok, r.error?.code])).toEqual([
			["p-1", true, undefined],
			["p-2", false, "over-budget"],
			["p-3", true, undefined],
			["p-4", true, undefined],
			["p-5", false, "interrupted"],
		]);
		// AND the batch is interrupted, and exits 130 though a post failed over the cap
		expect(output.error.code).toBe("interrupted");
		expect(run.exitCode).toBe(130);
	});

	it("should list every post as text when a parallel batch is interrupted, the unfinished ones as interrupted", async () => {
		// GIVEN three posts, the last of which never finishes
		const { op, seen } = counting({ hangOn: "p-3" });

		// WHEN the batch runs with --parallel 3 as text, and is interrupted once only p-3 is left
		const run = await interruptCli(
			testContext(),
			["test", "wait", "--post", "p-1,p-2,p-3", "--parallel", "3"],
			fakePorts(),
			() => seen.started.length === 3 && seen.inFlight === 1,
			[op],
		);

		// THEN all three are listed in order, and p-3 is said to be interrupted
		expect(run.out.split("\n").filter((line) => line.startsWith("── "))).toEqual([
			"── p-1",
			"── p-2",
			"── p-3",
		]);
		expect(run.err).toContain("✗ Interrupted before it finished.");
	});

	it("should keep five posts' images within the daily cap and the provider's limit with --parallel 5", async () => {
		// GIVEN five posts of two beats each, a daily cap that fits three images, and slow images
		const ctx = testContext({ config: { caps: { dailyUsd: 0.035 } } });
		const slugs = ["a", "b", "c", "d", "e"].map((letter) => `2026-11-04-${letter}`);
		for (const slug of slugs) await seedPost(ctx, slug, readyForImages());
		const maker = fakeImageMaker();
		maker.collectDelayMs = 20;

		// WHEN all their images are generated at once
		const run = await runCli(
			ctx,
			["image", "generate", "--post", slugs.join(","), "--parallel", "5", "--yes", "--json"],
			fakePorts({ imageMaker: maker }),
		);

		// THEN the cap held: what was reserved fits it, and the rest stopped over budget
		const reserved = spent(await Effect.runPromise(readLedger(ctx)), {});
		expect(reserved).toBeLessThanOrEqual(0.035);
		expect(run.exitCode).toBe(4);
		// AND no more than 3 requests were in flight at any moment
		expect(maker.maxInFlight).toBeLessThanOrEqual(3);
	});
});

describe("review passkey", () => {
	it("should enrol nothing from an agent's shell or without a terminal", async () => {
		// GIVEN the CLI run from an agent's shell, then with no terminal
		const ctx = testContext();

		// WHEN review passkey add is asked for, each way
		const agent = await runCli({ ...ctx, agentShell: "CLAUDECODE" }, ["review", "passkey", "add"]);
		const noTerminal = await runCli({ ...ctx, interactive: false }, ["review", "passkey", "add"]);

		// THEN both exit 3, naming the command for the user's own terminal, and nothing is enrolled
		expect([agent.exitCode, noTerminal.exitCode]).toEqual([3, 3]);
		expect(agent.err).toContain("review passkey add");
		expect(agent.err).toContain("CLAUDECODE is set");
		expect(noTerminal.err).toContain("no one is at a terminal");
		expect(agent.out).not.toContain("enrolment page");
		const list = await runCli(ctx, ["review", "passkey", "list"]);
		expect(list.out).toContain("No passkey is enrolled");
	});

	it("should remove nothing from an agent's shell", async () => {
		// GIVEN the CLI run from an agent's shell
		const ctx = testContext({ agentShell: "CODEX_SANDBOX" });

		// WHEN it asks to remove a passkey
		const result = await runCli(ctx, ["review", "passkey", "remove", "--id", "abc"]);

		// THEN it's refused like a decision
		expect(result.exitCode).toBe(3);
	});

	it("should be listed under review, with review wait", async () => {
		// WHEN review's help is shown
		const help = await runCli(testContext(), ["review", "--help"]);

		// THEN it lists the passkey commands and the wait
		expect(help.out).toContain("passkey");
		expect(help.out).toContain("wait");
	});
});

describe("a batch across brand profiles", () => {
	it("should draw each post of a day in its own brand's look, whatever runs beside it", async () => {
		// GIVEN today's post for north and today's post for south, each in its own text colour
		const ctx = testContext();
		const { draft: _, ...noDraft } = withDraft();
		await seedUpToDate(ctx, "2026-11-04-north-post", { ...noDraft, brand: "north" });
		await seedUpToDate(ctx, "2026-11-04-south-post", { ...noDraft, brand: "south" });
		const renderer = fakeRenderer();
		const brands = fakeBrands({
			north: { brand: { look: { colours: { text: "#111111" } } } },
			south: { brand: { look: { colours: { text: "#222222" } } } },
		});

		// WHEN today's drafts render two at a time
		const run = await runCli(
			ctx,
			["draft", "render", "--day", "today", "--parallel", "2", "--json"],
			fakePorts({ renderer, brands }),
		);

		// THEN each was drawn with its own brand's colour
		expect(run.exitCode).toBe(0);
		const textColourOf = (slug: string) =>
			renderer.renders.find((job) => job.cwd === postDir(ctx, slug))?.text?.look.colours.text;
		expect(textColourOf("2026-11-04-north-post")).toBe("#111111ff");
		expect(textColourOf("2026-11-04-south-post")).toBe("#222222ff");
	});

	it("should warn about brand.json only for runs that use it", async () => {
		// GIVEN a broken brand.json, and a post made for north
		const brokenBrand = { source: "/data/brand.json", risk: "brand" as const, text: "broken" };
		const ctx = testContext({
			settingsIssues: [brokenBrand],
			brandVariables: ["SHORTS_BRAND_IMAGE_PROMPT_SUFFIX"],
		});
		await seedPost(ctx, "2026-11-04-north-post", { brand: "north" });
		const ports = fakePorts({ brands: fakeBrands({ north: { brand: {} } }) });

		// WHEN north's post is shown, then the brands are listed
		const onNorth = await runCli(ctx, ["post", "show", "--post", "2026-11-04-north-post"], ports);
		const onDefault = await runCli(ctx, ["font", "list"], ports);

		// THEN north's run doesn't warn about brand.json, and names the variable it ignores
		expect(onNorth.err).not.toContain("/data/brand.json");
		expect(onNorth.err).toContain("SHORTS_BRAND_IMAGE_PROMPT_SUFFIX change brand.json only");
		// AND a run on brand.json still warns about it
		expect(onDefault.err).toContain("/data/brand.json: broken");
	});
});

/**
 * The parameters each batchable command shares across posts; every other one is its `perPost`.
 * A new parameter must land in one list or the other, so the registry test below fails until
 * someone decides whether its value belongs to one post.
 */
const SHARED_PARAMS: Readonly<Record<string, ReadonlyArray<string>>> = {
	script_set: [],
	source_import: ["origin", "kind"],
	beat_set: [],
	image_generate: ["beat", "reroll", "model", "try", "world", "experiment"],
	image_export: ["for"],
	image_import: [],
	image_crop: [],
	clip_import: ["origin", "sound"],
	clip_animate: ["model", "reroll"],
	clip_remove: [],
	caption_fix: [],
	caption_break: [],
	copy_set: ["platform"],
	cover_render: ["platform", "layout", "force"],
	carousel_set: ["platforms"],
	slide_set: [],
	post_finalize: [],
	post_publish: ["platform", "what"],
	post_stats: ["platform", "what", "readOn"],
	attempt_pick: [],
	attempt_reject: [],
	post_review: ["decision"],
	carousel_review: ["platform", "decision"],
	script_approve: [],
	audio_voice: [],
	audio_music: ["under", "seconds", "model"],
	audio_transcribe: ["language", "force"],
	beat_plan: ["byMoment", "force"],
	draft_render: ["force"],
	draft_preview: ["at", "sheet", "full"],
	capcut_export: ["mute", "project"],
	carousel_render: ["platform", "aspect", "force"],
	carousel_remove: ["platform"],
	note_export: [],
	outbox_sync: [],
	post_archive: [],
	world_from: [],
	world_offer: ["model"],
	world_pick: [],
};

describe("values that belong to one post", () => {
	it("should split every batchable command's parameters into per-post and shared", () => {
		// GIVEN every command that changes posts and can run on several
		const batchable = operations.filter((op) => isBatchable(op) && !op.hints.readonly);

		for (const op of batchable) {
			// WHEN its parameters are split
			const params = Object.keys(op.params).filter((key) => key !== "post");
			const shared = SHARED_PARAMS[op.name];

			// THEN each one is either shared or per-post, never both or neither
			expect(shared, `${op.name} isn't classified`).toBeDefined();
			expect([...(op.perPost ?? []), ...(shared ?? [])].sort(), op.name).toEqual(params.sort());
		}
	});

	it("should refuse one post's script for a whole day, changing no post", async () => {
		// GIVEN two posts made today
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a");
		await seedPost(ctx, "2026-11-04-b");

		// WHEN one script is set for the day
		const run = await runCli(ctx, [
			"script",
			"set",
			"--day",
			"today",
			"--text",
			"# Hook",
			"--json",
		]);

		// THEN it's a usage error naming --text and how to name the post
		expect(run.exitCode).toBe(2);
		const { error } = JSON.parse(run.out) as {
			error: { code: string; message: string; fix: string };
		};
		expect(error.code).toBe("usage");
		expect(error.message).toContain("--text");
		expect(error.fix).toContain("--post <slug>");
		// AND neither post has a script
		for (const slug of ["2026-11-04-a", "2026-11-04-b"]) {
			expect((await Effect.runPromise(readPost(ctx, slug))).script, slug).toBeUndefined();
		}
	});

	it("should refuse a day that holds one post, since the post wasn't named", async () => {
		// GIVEN one post made today
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a");

		// WHEN its script is set by day
		const run = await runCli(ctx, ["script", "set", "--day", "today", "--text", "# Hook"]);

		// THEN it's refused
		expect(run.exitCode).toBe(2);
		expect((await Effect.runPromise(readPost(ctx, "2026-11-04-a"))).script).toBeUndefined();
	});

	it("should refuse several posts named in --post, and run a post named twice once", async () => {
		// GIVEN two posts
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a");
		await seedPost(ctx, "2026-11-04-b");

		// WHEN a script is set on both, then on one post named twice
		const both = await runCli(ctx, [
			"script",
			"set",
			"--post",
			"2026-11-04-a,2026-11-04-b",
			"--text",
			"# Hook",
		]);
		const twice = await runCli(ctx, [
			"script",
			"set",
			"--post",
			"2026-11-04-a,2026-11-04-a",
			"--text",
			"# Hook",
			"--json",
		]);

		// THEN the first is refused, and the second saves post a's script as one run
		expect(both.exitCode).toBe(2);
		expect(twice.exitCode).toBe(0);
		expect(JSON.parse(twice.out)).toHaveProperty("result");
		expect((await Effect.runPromise(readPost(ctx, "2026-11-04-a"))).script).toBeDefined();
		expect((await Effect.runPromise(readPost(ctx, "2026-11-04-b"))).script).toBeUndefined();
	});

	it("should still dry-run images for a whole day, a value shared by every post", async () => {
		// GIVEN two posts ready for images today
		const ctx = testContext();
		await seedPost(ctx, "2026-11-04-a", readyForImages());
		await seedPost(ctx, "2026-11-04-b", readyForImages());

		// WHEN beat 0 of today's posts is dry-run
		const run = await runCli(ctx, [
			"image",
			"generate",
			"--day",
			"today",
			"--beat",
			"0",
			"--dry-run",
			"--json",
		]);

		// THEN both posts ran
		expect(run.exitCode).toBe(0);
		expect(slugsOf(run.out)).toEqual(["2026-11-04-a", "2026-11-04-b"]);
	});

	it("should record the user's decision on a whole day, asking once, but refuse a note for all", async () => {
		// GIVEN two drafts made today, and a person who confirms
		const asked: Array<string> = [];
		const ctx = testContext({
			confirmDecision: (question) =>
				Effect.promise(async () => {
					asked.push(question);
					return "yes" as const;
				}),
		});
		await seedPost(ctx, "2026-11-04-a", withDraft());
		await seedPost(ctx, "2026-11-04-b", withDraft());

		// WHEN the day is approved, and then given one note
		const approve = await runCli(ctx, [
			"post",
			"review",
			"--day",
			"today",
			"--decision",
			"approve",
			"--json",
		]);
		const noted = await runCli(ctx, [
			"post",
			"review",
			"--day",
			"today",
			"--decision",
			"fix",
			"--note",
			"too dark",
		]);

		// THEN both posts are approved after one question naming them both
		expect(approve.exitCode).toBe(0);
		expect(slugsOf(approve.out)).toEqual(["2026-11-04-a", "2026-11-04-b"]);
		expect(asked).toHaveLength(1);
		expect(asked[0]).toContain("2026-11-04-a");
		expect(asked[0]).toContain("2026-11-04-b");
		// AND the question names the decision it records
		expect(asked[0]).toContain("--decision approve");
		// AND the note for every post is refused
		expect(noted.exitCode).toBe(2);
	});
});

describe("deciding on several posts at once", () => {
	const A = "2026-11-04-a";
	const B = "2026-11-04-b";
	const C = "2026-11-04-c";
	/** `post review --decision approve` on `posts`, in that order. */
	const approve = (ctx: Context, ...posts: ReadonlyArray<string>) =>
		runCli(ctx, ["post", "review", "--post", posts.join(","), "--decision", "approve", "--json"]);
	/** Each post's slug, and the code it failed with, if it did. */
	const outcomesOf = (out: string) =>
		(JSON.parse(out) as { results: Array<{ post: string; error?: { code: string } }> }).results.map(
			({ post, error }) => [post, error?.code],
		);
	const reviewOf = async (ctx: Context, slug: string) =>
		(await Effect.runPromise(readPost(ctx, slug))).review;
	/** A context that keeps the log and every question, answering each with `answer`. */
	const asked = (answer: (question: string) => Promise<"yes" | "no">) => {
		const questions: Array<string> = [];
		const lines: Array<string> = [];
		const ctx = testContext({
			log: (line) => lines.push(line),
			confirmDecision: (question) =>
				Effect.promise(() => {
					questions.push(question);
					return answer(question);
				}),
		});
		return { ctx, questions, lines };
	};
	/** A draft with a note waiting from the review page, which is asked about on its own. */
	const withNote = (text: string) => ({
		...withDraft(),
		waitingNotes: { draft: [{ id: text, at: "x", frame: 0, draftHash: "d1", text }] },
	});

	it("should record nothing on a draft rendered again while the one question was open", async () => {
		// GIVEN three drafts, the last rendered again while the user is asked about all of them
		const { ctx, questions } = asked(async () => {
			await Effect.runPromise(
				updatePost(ctx, C, "test", (post) =>
					Effect.succeed({
						...post,
						draft: { ...(post.draft as NonNullable<typeof post.draft>), hash: "d2" },
					}),
				),
			);
			return "yes";
		});
		for (const slug of [A, B, C]) await seedPost(ctx, slug, withDraft("d1"));

		// WHEN they approve the three
		const run = await approve(ctx, A, B, C);

		// THEN only the two drafts they were asked about are approved
		expect(outcomesOf(run.out)).toEqual([
			[A, undefined],
			[B, undefined],
			[C, "stale"],
		]);
		expect(run.exitCode).toBe(1);
		expect(await reviewOf(ctx, B)).toMatchObject({ decision: "approve", draftHash: "d1" });
		expect(await reviewOf(ctx, C)).toBeUndefined();
		expect(questions).toHaveLength(1);
	});

	it("should say every post's warning before the question", async () => {
		// GIVEN two drafts, the last over someone else's sound
		let saidBefore = false;
		const { ctx, lines } = asked(async () => {
			saidBefore = lines.some((line) => line.startsWith(B) && line.includes("someone else's"));
			return "yes";
		});
		const video = Buffer.alloc(8 * 1024 * 1024);
		const fields = withDraft(hashBytes(video));
		await seedPost(ctx, A, fields);
		await seedPost(ctx, B, {
			...fields,
			audio: { ...(fields.audio as NonNullable<typeof fields.audio>), origin: "others" },
		});
		// AND its video takes longer to read than the first's, which has none, so asking without
		// waiting would come first
		writeFileSync(join(postDir(ctx, B), "draft.mp4"), video);

		// WHEN both are approved
		await approve(ctx, A, B);

		// THEN the user had read it when they were asked
		expect(saidBefore).toBe(true);
	});

	it("should still ask about the others when one can't be reviewed", async () => {
		// GIVEN a post with no draft before one that has it
		const { ctx, questions } = asked(async () => "yes");
		await seedPost(ctx, A);
		await seedPost(ctx, B, withDraft());

		// WHEN both are approved
		const run = await approve(ctx, A, B);

		// THEN the user is asked once, and the draft there is gets approved
		expect(outcomesOf(run.out)).toEqual([
			[A, "not-found"],
			[B, undefined],
		]);
		expect(questions).toHaveLength(1);
	});

	it("should ask once and record nothing when the user declines", async () => {
		// GIVEN two drafts, and a user who says no
		const { ctx, questions } = asked(async () => "no");
		await seedPost(ctx, A, withDraft());
		await seedPost(ctx, B, withDraft());

		// WHEN both are approved
		const run = await approve(ctx, A, B);

		// THEN neither is recorded, after one question
		expect(run.exitCode).toBe(3);
		expect(questions).toHaveLength(1);
		expect(await reviewOf(ctx, A)).toBeUndefined();
		expect(await reviewOf(ctx, B)).toBeUndefined();
	});

	it("should ask about posts with notes one at a time, in the order given", async () => {
		// GIVEN two posts with a note each, around one without
		let open = 0;
		let most = 0;
		const { ctx, questions } = asked(async () => {
			most = Math.max(most, ++open);
			await new Promise((resolve) => setImmediate(resolve));
			open--;
			return "yes";
		});
		await seedPost(ctx, A, withNote("too dark"));
		await seedPost(ctx, B, withDraft());
		await seedPost(ctx, C, withNote("cut sooner"));

		// WHEN the three are approved, the last one first
		const run = await approve(ctx, C, B, A);

		// THEN each note is asked about on its own, never two questions at once
		expect(run.exitCode).toBe(0);
		expect(questions).toHaveLength(3);
		expect(questions[0]).toContain("cut sooner");
		expect(questions[1]).toContain("each of these 3 posts");
		expect(questions[2]).toContain("too dark");
		expect(most).toBe(1);
	});

	it("should approve only the scripts that are as they were when the user was asked", async () => {
		// GIVEN four scripts: the first post has none, and the last one's prompt changes meanwhile
		const beats = {
			inputHash: "b",
			items: [{ index: 0, start: 0, end: 2, text: "one", prompt: "a red door" }],
		};
		const D = "2026-11-04-d";
		const { ctx, questions } = asked(async () => {
			await Effect.runPromise(
				updatePost(ctx, D, "test", (post) =>
					Effect.succeed(mapBeats(post, (beat) => ({ ...beat, prompt: "a wolf" }))),
				),
			);
			return "yes";
		});
		await seedPost(ctx, A);
		for (const slug of [B, C, D]) await seedPost(ctx, slug, { script: SAVED_SCRIPT, beats });

		// WHEN they approve the four
		const run = await runCli(ctx, [
			"script",
			"approve",
			"--post",
			[A, B, C, D].join(","),
			"--json",
		]);

		// THEN they're asked once, and only the two scripts they were asked about are approved
		expect(questions).toHaveLength(1);
		expect(outcomesOf(run.out)).toEqual([
			[A, "not-found"],
			[B, undefined],
			[C, undefined],
			[D, "stale"],
		]);
		expect(run.exitCode).toBe(1);
		const approvedPrompts = async (slug: string) =>
			(await Effect.runPromise(readPost(ctx, slug))).script?.approvedPrompts;
		expect(await approvedPrompts(C)).toEqual(["a red door"]);
		expect(await approvedPrompts(D)).toBeUndefined();
	});

	it("should record nothing after Ctrl-C at the one question for all", async () => {
		// GIVEN two drafts, and the question about both left open
		const answer = Promise.withResolvers<"yes">();
		const { ctx, questions } = asked(() => answer.promise);
		await seedPost(ctx, A, withDraft());
		await seedPost(ctx, B, withDraft());

		// WHEN the user presses Ctrl-C there, and the answer comes in after
		const run = await interruptCli(
			ctx,
			["post", "review", "--post", `${A},${B}`, "--decision", "approve"],
			fakePorts(),
			() => questions.length === 1,
		);
		answer.resolve("yes");
		await new Promise((resolve) => setImmediate(resolve));

		// THEN the second post doesn't ask it again, and neither is recorded
		expect(run.exitCode).toBe(130);
		expect(questions).toHaveLength(1);
		expect(await reviewOf(ctx, A)).toBeUndefined();
		expect(await reviewOf(ctx, B)).toBeUndefined();
	});

	it("should ask nothing more after Ctrl-C at a question", async () => {
		// GIVEN two posts with a note each, and the first question left open
		const answer = Promise.withResolvers<"yes">();
		const { ctx, questions } = asked(() => answer.promise);
		await seedPost(ctx, A, withNote("too dark"));
		await seedPost(ctx, B, withNote("cut sooner"));

		// WHEN the user presses Ctrl-C there, and the answer comes in after
		const run = await interruptCli(
			ctx,
			["post", "review", "--post", `${A},${B}`, "--decision", "approve"],
			fakePorts(),
			() => questions.length === 1,
		);
		answer.resolve("yes");
		await new Promise((resolve) => setImmediate(resolve));

		// THEN the second is never asked about, and neither is recorded
		expect(run.exitCode).toBe(130);
		expect(questions).toHaveLength(1);
		expect(await reviewOf(ctx, A)).toBeUndefined();
		expect(await reviewOf(ctx, B)).toBeUndefined();
	});
});

describe("a post named without its date", () => {
	const A = "2026-11-04-a";

	it("should run the command after post create on the name it was given", async () => {
		// GIVEN a post created as demo
		const ctx = testContext();
		const created = await runCli(ctx, ["post", "create", "--post", "demo"]);

		// WHEN it is shown as demo
		const shown = await runCli(ctx, ["post", "show", "--post", "demo", "--json"]);

		// THEN creating it said the date went in front
		expect(created.out).toContain("Today's date went in front, so the post is 2026-11-04-demo.");
		// AND stdout holds one object, naming the post in full
		expect(shown.exitCode).toBe(0);
		expect(JSON.parse(shown.out)).toMatchObject({
			ok: true,
			post: "2026-11-04-demo",
			result: { slug: "2026-11-04-demo" },
		});
		// AND stderr says which post demo is
		expect(shown.err).toContain("demo is 2026-11-04-demo");
	});

	it("should name the post in --json, and say nothing more, for the full slug", async () => {
		// GIVEN three posts
		const ctx = await threePosts();

		// WHEN one is shown by its full slug
		const run = await runCli(ctx, ["post", "show", "--post", A, "--json"]);

		// THEN the object names it, and stderr is empty
		expect(JSON.parse(run.out).post).toBe(A);
		expect(run.err).toBe("");
	});

	it("should run once on a post named both ways", async () => {
		// GIVEN three posts
		const ctx = await threePosts();

		// WHEN a is shown with and without its date
		const run = await runCli(ctx, ["post", "show", "--post", `a,${A}`, "--json"]);

		// THEN it's a run on one post
		expect(JSON.parse(run.out)).toMatchObject({ ok: true, post: A });
	});

	it("should fail an unknown name on its own in a batch, and run the rest", async () => {
		// GIVEN three posts
		const ctx = await threePosts();

		// WHEN a and a name no post has are shown
		const run = await runCli(ctx, ["post", "show", "--post", "a,nope", "--json"]);

		// THEN a's result is under its full slug, and nope fails as not found
		const { results } = JSON.parse(run.out);
		expect(results).toEqual([
			expect.objectContaining({ post: A, ok: true }),
			expect.objectContaining({
				post: "nope",
				ok: false,
				error: expect.objectContaining({ code: "not-found" }),
			}),
		]);
	});

	it("should archive nothing when one post of a batch is named without its date", async () => {
		// GIVEN three posts
		const ctx = await threePosts();

		// WHEN two are archived, one as a
		const run = await runCli(ctx, ["post", "archive", "--post", "a,2026-11-04-b"]);

		// THEN it is a usage error giving one command with both in full
		expect(run.exitCode).toBe(2);
		expect(run.err).toContain("post archive --post 2026-11-04-a,2026-11-04-b");
		// AND neither is archived
		for (const slug of [A, "2026-11-04-b"]) {
			expect((await Effect.runPromise(readPost(ctx, slug))).archivedAt).toBeUndefined();
		}
	});

	it("should estimate, but not spend, on the name without its date", async () => {
		// GIVEN a post ready for images
		const ctx = testContext();
		await seedPost(ctx, A, readyForImages());

		// WHEN its images are dry-run, and then made with --yes
		const dry = await runCli(ctx, ["image", "generate", "--post", "a", "--dry-run", "--json"]);
		const real = await runCli(ctx, ["image", "generate", "--post", "a", "--yes", "--json"]);

		// THEN the estimate's next step has the full slug
		expect(JSON.parse(dry.out).result.nextSteps[0].args).toMatchObject({ post: A, yes: true });
		// AND the real run is refused with nothing spent
		expect(real.exitCode).toBe(2);
		expect(JSON.parse(real.out).error.nextSteps[0].cli).toBe(
			`image generate --post ${A} --dry-run`,
		);
		expect(await Effect.runPromise(readLedger(ctx))).toEqual([]);
	});

	it.each(["a", "a,2026-11-04-b", "a,b"])(
		"should ask to confirm %s with a command that is accepted as it is",
		async (post) => {
			// GIVEN two posts ready for images
			const ctx = testContext();
			await seedPost(ctx, A, readyForImages());
			await seedPost(ctx, "2026-11-04-b", readyForImages());
			const maker = fakeImageMaker();
			const ports = fakePorts({ imageMaker: maker });

			// WHEN their images are asked for by these names without --yes
			const asked = await runCli(ctx, ["image", "generate", "--post", post, "--json"], ports);
			const { error } = JSON.parse(asked.out);
			expect(error.code).toBe("needs-confirmation");
			expect(maker.submits).toHaveLength(0);

			// AND the command the fix gives is run word for word
			const command = error.fix.split("run: ")[1];
			const real = await runCli(ctx, command.split(" "), ports);

			// THEN it makes every post's images
			expect(real.exitCode).toBe(0);
			expect(maker.submits).toHaveLength(post === "a" ? 2 : 4);
			// AND the steps give the same confirmed run
			expect(error.nextSteps[0]).toMatchObject({ tool: "image_generate", args: { yes: true } });
			expect(error.nextSteps[0].cli).not.toMatch(/--post [ab]\b/);
		},
	);

	it("should not replace an older post's script when creating the new one failed", async () => {
		// GIVEN an older post called demo with a script, and a create that failed
		const ctx = testContext();
		await seedPost(ctx, "2026-11-03-demo");
		await runCli(ctx, ["script", "set", "--post", "demo", "--text", "The older story."]);
		const failed = await runCli(ctx, ["post", "create", "--post", "demo", "--world", "nope"]);
		expect(failed.exitCode).not.toBe(0);

		// WHEN the new post's script is set as demo
		const run = await runCli(ctx, ["script", "set", "--post", "demo", "--text", "A new story."]);

		// THEN it's refused, saying which post demo is and what it has
		expect(run.exitCode).toBe(2);
		expect(run.err).toContain("demo is 2026-11-03-demo, and it already has a script");
		// AND the older script is as it was
		expect(readFileSync(join(postDir(ctx, "2026-11-03-demo"), "script.md"), "utf8")).toBe(
			"The older story.",
		);
	});

	it("should take one post's value on a post named both ways", async () => {
		// GIVEN a post with no script
		const ctx = testContext();
		await seedPost(ctx, A);

		// WHEN a script is set on it by both its names
		const run = await runCli(ctx, ["script", "set", "--post", `a,${A}`, "--text", "A story."]);

		// THEN it's one post's script, and is saved
		expect(run.exitCode).toBe(0);
	});

	it("should say a value is one post's before asking for full slugs", async () => {
		// GIVEN three posts
		const ctx = await threePosts();

		// WHEN one publication is recorded on two of them, one named without its date
		const argv = ["post", "publish", "--post", "a,2026-11-04-b", "--platform", "tiktok"];
		const run = await runCli(ctx, [...argv, "--url", "https://example.com/1"]);

		// THEN it says so, and gives no command that would be refused again
		expect(run.exitCode).toBe(2);
		expect(run.err).toContain("can't run on several posts");
	});

	it("should run without --yes when there's nothing left to pay", async () => {
		// GIVEN a post whose images are all made
		const ctx = testContext();
		await seedPost(ctx, A, readyForImages());
		const maker = fakeImageMaker();
		const ports = fakePorts({ imageMaker: maker });
		await runCli(ctx, ["image", "generate", "--post", A, "--yes"], ports);
		const paid = maker.submits.length;

		// WHEN its images are asked for again as a, without --yes
		const run = await runCli(ctx, ["image", "generate", "--post", "a"], ports);

		// THEN it ends well, as with the full slug, and sends nothing new
		expect(run.exitCode).toBe(0);
		expect(paid).toBe(2);
		expect(maker.submits).toHaveLength(paid);
	});

	it("should not ask the user about a decision on the name without its date", async () => {
		// GIVEN a draft to review, and a person at the terminal
		const asked: Array<string> = [];
		const ctx = testContext({
			confirmDecision: (question) =>
				Effect.promise(async () => {
					asked.push(question);
					return "yes" as const;
				}),
		});
		await seedPost(ctx, A, withDraft());

		// WHEN they approve it as a
		const run = await runCli(ctx, ["post", "review", "--post", "a", "--decision", "approve"]);

		// THEN it exits 3 with the command in full, having asked and recorded nothing
		expect(run.exitCode).toBe(3);
		expect(run.err).toContain(`post review --post ${A} --decision approve`);
		expect(asked).toEqual([]);
		expect((await Effect.runPromise(readPost(ctx, A))).review).toBeUndefined();
	});
});
