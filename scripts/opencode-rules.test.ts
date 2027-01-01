import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import plugin from "../.opencode/plugins/shorts-studio.ts";
import { operations } from "../packages/usecases/src/operations/index.ts";
import {
	answer,
	type Context,
	type Evaluation,
	keepRules,
	type Rules,
	rulesIn,
} from "./opencode-rules.ts";

const CONFIG = join(import.meta.dirname, "../opencode.jsonc");

const repositoryRules = async () => rulesIn(await readFile(CONFIG, "utf8"));

/** Stands in for OpenCode 2.x: registers the check, then asks it about one call the client's rules already decided. */
const decide = async (
	event: Evaluation,
	start = (context: Context) => keepRules(context, CONFIG),
) => {
	let check: ((event: Evaluation) => Promise<void>) | undefined;
	await start({
		permission: {
			hook: async (_name, callback) => {
				check = callback;
			},
		},
	});
	await check?.(event);
	return event.effect;
};

describe("the repository's rules, asked again", () => {
	it.each([
		["a paid step", "shell", ["bin/shorts-studio image generate post-1"]],
		["a paid step after a free one", "shell", ["git status", "pnpm cli audio voice post-1"]],
		["a paid step over several lines", "shell", ["bin/shorts-studio \\\n  clip animate post-1"]],
		["a release", "shell", ["pnpm release"]],
		["a paid step with two spaces", "shell", ["bin/shorts-studio image  generate post-1"]],
		["a paid step in quotes", "shell", ["bin/shorts-studio 'image' \"generate\" post-1"]],
		["a paid step cut over two lines", "shell", ["bin/shorts-studio image \\\n  generate post-1"]],
		["an option inside a paid step", "shell", ["bin/shorts-studio image --json generate post-1"]],
		["a command in a variable", "shell", ["bin/shorts-studio image $step post-1"]],
		["a paid step over MCP", "shorts-studio_image_generate", ["*"]],
	])("should ask before %s in a mode that allows everything", async (_name, action, resources) => {
		// GIVEN a call the client's own rules allow
		const event: Evaluation = { action, resources, effect: "allow" };

		// WHEN OpenCode asks the plugin
		const effect = await decide(event);

		// THEN the person is asked
		expect(effect).toBe("ask");
	});

	it.each([
		["approving a script", "shell", ["bin/shorts-studio script approve post-1"]],
		[
			"judging an attempt after a paid step",
			"shell",
			["bin/shorts-studio image generate post-1", "bin/shorts-studio attempt pick post-1 2"],
		],
		["reading a key file", "read", ["keys/client_secret_1.json"]],
		["reading a key file in capitals", "read", ["keys/APPLE.P8"]],
	])("should refuse %s, whether the client allows it or asks", async (_name, action, resources) => {
		// GIVEN the same call in two modes
		// WHEN OpenCode asks the plugin
		const allowed = await decide({ action, resources, effect: "allow" });
		const asked = await decide({ action, resources, effect: "ask" });

		// THEN neither lets it run
		expect([allowed, asked]).toEqual(["deny", "deny"]);
	});

	it.each([
		["a free command", "shell", ["bin/shorts-studio post list"]],
		[
			"a free command for a post in a variable",
			"shell",
			["bin/shorts-studio post show --post $slug"],
		],
		["a variable in another program", "shell", ["echo $HOME"]],
		["a file whose name looks like a command", "read", ["docs/my cli $notes.md"]],
		["an ordinary file", "read", ["README.md"]],
		["the list of key names", "read", [".env.example"]],
		["a tool the rules don't name", "grep", ["shorts-studio image generate"]],
	])("should leave %s as the client decided", async (_name, action, resources) => {
		// GIVEN a call no rule is about
		// WHEN OpenCode asks the plugin after each possible decision
		const effects = await Promise.all(
			(["allow", "ask", "deny"] as const).map((effect) => decide({ action, resources, effect })),
		);

		// THEN nothing changes
		expect(effects).toEqual(["allow", "ask", "deny"]);
	});

	it("should say why it asks, so that no later plugin answers for the user", async () => {
		// GIVEN a paid step that the client already asks about, as T3 Code's Auto does with everything
		const paid: Evaluation = {
			action: "shell",
			resources: ["bin/shorts-studio image  generate post-1"],
			effect: "ask",
		};
		const free: Evaluation = { action: "shell", resources: ["git status"], effect: "ask" };
		// WHEN the repository's rules are asked
		await decide(paid);
		await decide(free);
		// THEN only the paid step carries a reason
		expect(paid.message).toBe("This repository's opencode.jsonc asks before this.");
		expect(free.message).toBeUndefined();
	});

	it("should never turn a refusal into a question", async () => {
		// GIVEN a paid step another rule already refused
		const event: Evaluation = {
			action: "shell",
			resources: ["bin/shorts-studio image generate post-1"],
			effect: "deny",
		};

		// WHEN OpenCode asks the plugin
		// THEN it stays refused
		expect(await decide(event)).toBe("deny");
	});

	it("should take the last pattern that matches, and read a pattern's other signs as they are", () => {
		// GIVEN rules with an exception, and a dot that isn't any letter
		const rules = { read: { "*": "allow", "*.p8": "deny", "*public.p8": "allow" } } as const;

		// WHEN three files are read
		const answers = ["key.p8", "public.p8", "keyxp8"].map((file) =>
			answer(rules, { action: "read", resources: [file] }),
		);

		// THEN the exception holds, and the dot is a dot
		expect(answers).toEqual(["deny", "allow", "allow"]);
	});

	it("should have nothing to say of a call that matches none of a tool's patterns", () => {
		// GIVEN rules for a tool, with no "*" for the rest
		const rules = { bash: { "release-it*": "ask" } } as const;

		// WHEN another command runs
		// THEN no rule is about it
		expect(answer(rules, { action: "shell", resources: ["git status"] })).toBe("allow");
	});

	it("should not load with a config it can't read", async () => {
		// GIVEN a file that isn't a config
		const file = join(tmpdir(), `shorts-opencode-rules-${process.pid}.jsonc`);
		await writeFile(file, "{ broken");

		// WHEN the plugin starts with it, or with one that doesn't exist
		// THEN it fails, so OpenCode says so, instead of running without the rules
		const context: Context = { permission: { hook: async () => undefined } };
		await expect(keepRules(context, file)).rejects.toThrow();
		await expect(keepRules(context, `${file}.missing`)).rejects.toThrow();
	});
});

describe("OpenCode's plugin file", () => {
	it("should start in 2.x with the repository's own rules", async () => {
		// GIVEN the file as OpenCode 2.x loads it: a default export with an id and a setup
		const { id, setup } = plugin;

		// WHEN it starts, and a paid step comes in a mode that allows everything
		const effect = await decide(
			{ action: "shell", resources: ["bin/shorts-studio image generate post-1"], effect: "allow" },
			setup,
		);

		// THEN it asks
		expect(id).toBe("shorts-studio");
		expect(effect).toBe("ask");
	});
});

describe("the lists of commands that ask or are refused", () => {
	const PROGRAMS = ["bin/shorts-studio", "node apps/cli/src/main.ts", "pnpm cli"];
	// The commands whose run starts with requireUser, and the passkey's, which has no operation.
	const DECISIONS = [
		"script approve",
		"post review",
		"attempt pick",
		"attempt reject",
		"world pick",
		"carousel review",
		"review passkey add",
	];
	const paid = operations
		.filter(({ spends }) => spends)
		.map(({ name }) => name.replaceAll("_", " "));

	/** Claude Code's rules, in the form of opencode.jsonc's, so both answer the same questions. */
	const claudeRules = async (): Promise<Rules> => {
		const { permissions } = JSON.parse(
			await readFile(join(import.meta.dirname, "../.claude/settings.json"), "utf8"),
		) as { permissions: Readonly<Record<"ask" | "deny", ReadonlyArray<string>>> };
		const shell = (effect: "ask" | "deny") =>
			permissions[effect].flatMap((rule) => {
				const pattern = /^Bash\((.*)\)$/.exec(rule)?.[1];
				return pattern === undefined ? [] : [[pattern, effect] as const];
			});
		const tools = permissions.ask
			.filter((rule) => rule.startsWith("mcp__shorts-studio__"))
			.map((rule) => [rule.replace("mcp__shorts-studio__", "shorts-studio_"), "ask"] as const);
		return {
			bash: Object.fromEntries([...shell("ask"), ...shell("deny")]),
			...Object.fromEntries(tools),
		};
	};

	it.each([
		["OpenCode", repositoryRules],
		["Claude Code", claudeRules],
	])(
		"should name every paid command and every decision of the user's in %s's",
		async (_name, read) => {
			// GIVEN the tool's rules, and what each command says of itself
			const rules = await read();
			const answers = (command: string) =>
				PROGRAMS.map((program) =>
					answer(rules, { action: "shell", resources: [`${program} ${command} --post x`] }),
				);

			// WHEN each is looked up, for the shell and over MCP
			const unasked = paid.filter(
				(command) =>
					answers(command).some((effect) => effect !== "ask") ||
					answer(rules, {
						action: `shorts-studio_${command.replaceAll(" ", "_")}`,
						resources: ["*"],
					}) !== "ask",
			);
			const unrefused = DECISIONS.filter((command) =>
				answers(command).some((effect) => effect !== "deny"),
			);

			// THEN none is missing: a new paid command goes in both lists
			expect(paid.length).toBeGreaterThan(0);
			expect({ unasked, unrefused }).toEqual({ unasked: [], unrefused: [] });
		},
	);
});
