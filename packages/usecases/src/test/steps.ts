// Checks that a next step can be taken as written, over MCP and on the CLI.

import type { NextStep } from "@shorts-studio/kernel";
import { commandPath, flagName, typed } from "@shorts-studio/kernel";
import { isUserDecision } from "@shorts-studio/manifest";
import { expect } from "vitest";
import { operations } from "../operations/index.ts";

/** The operations an MCP client can call, by tool name. */
const tools = new Map(
	operations.filter((op) => op.surface === "cli-and-mcp").map((op) => [op.name, op]),
);

/**
 * Expects `step` to be one an agent or the user can take: a step with no tool is the user's or a
 * note; a tool is one the server offers, called with its own fields, with the same command for
 * the terminal. `where` names the step in a failure.
 */
export const expectValidStep = (step: NextStep, where: string): void => {
	// A step for one of the user's decisions says which, so the price and the page's words find it.
	const command = (step.cli ?? "").replace("shorts-studio ", "");
	if (isUserDecision(command)) {
		expect(step.decision, where).toBe(command.split(" ").slice(0, 2).join(" "));
	}
	if (step.tool === "review_serve") {
		expect(isUserDecision(step.decision ?? ""), where).toBe(true);
		return;
	}
	if (step.tool === undefined) {
		expect(step.args, where).toBeUndefined();
		// What the agent can run over MCP is never sent to the user's terminal.
		const [, noun, verb] = step.by === "user" ? (step.cli ?? "").split(" ") : [];
		expect(tools.has(`${noun}_${verb}`), `${where}: ${step.cli}`).toBe(false);
		return;
	}
	const op = tools.get(step.tool);
	expect(op, where).toBeDefined();
	// Each argument is one of that tool's fields.
	const fieldsOfTool = [...Object.keys(op?.params ?? {}), ...(op?.spends ? ["dryRun"] : [])];
	for (const key of Object.keys(step.args ?? {})) expect(fieldsOfTool, where).toContain(key);
	// Its command is that operation's, with a flag for each argument.
	expect(step.cli?.startsWith(commandPath(step.tool).join(" ")), where).toBe(true);
	for (const key of Object.keys(step.args ?? {})) {
		expect(step.cli, where).toContain(`--${flagName(key)}`);
	}
	// Every value a shell or a tool can't take as it is is a placeholder it lists to fill.
	for (const [key, value] of Object.entries(step.args ?? {})) {
		const placeholder = typeof value === "string" && /^<[^<>]+>$/.test(value);
		expect(step.fill?.includes(key) ?? false, `${where}: ${key}`).toBe(placeholder);
		if (!placeholder) expect(String(value), `${where}: ${key}`).not.toMatch(/[<>|]/);
	}
};

/** What a run asks for once a picture or a voice changed: the review page, or the user's terminal. */
export const pageThenTerminal = (slug: string) => [
	expect.objectContaining({ by: "agent", tool: "review_serve", args: { post: slug } }),
	expect.objectContaining({ by: "user", cli: typed(`script approve --post ${slug}`), or: true }),
];
