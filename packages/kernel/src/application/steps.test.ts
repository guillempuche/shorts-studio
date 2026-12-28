import { describe, expect, it } from "vitest";
import { agentStep, userStep } from "./steps.ts";

describe("userStep", () => {
	it("should give the user the whole command, with the program's name", () => {
		// GIVEN a decision that is the user's
		// WHEN its step is built
		const step = userStep("script approve --post demo", "the user's decision");

		// THEN pasted as it is, it runs shorts-studio and not macOS's own script program
		expect(step.cli).toBe("shorts-studio script approve --post demo");
	});

	it("should give no command when the step is something the user does", () => {
		// GIVEN a step no command does
		// WHEN it is built
		// THEN it has its note alone
		expect(userStep(undefined, "the user sets FAL_KEY")).toEqual({
			by: "user",
			note: "the user sets FAL_KEY",
		});
	});
});

describe("agentStep", () => {
	it("should name the command alone, beside its tool", () => {
		// GIVEN a step an agent takes
		// WHEN it is built
		const step = agentStep("post_show", { post: "demo" });

		// THEN its command reads as the tool's name does
		expect(step).toMatchObject({ tool: "post_show", cli: "post show --post demo" });
	});
});
