import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { imageTextOf, type SentWorld } from "./image-look.ts";

const DAYLIGHT: SentWorld = { name: "daylight", style: "soft daylight", avoid: [] };

describe("imageTextOf", () => {
	it("should send a prompt with nothing to add exactly as written, trailing comma included", () => {
		// GIVEN no world, no brand style and no pictures
		const ctx = testContext();

		// WHEN the text of a prompt ending in a comma is built
		const text = imageTextOf(ctx, "a red door,", undefined, {});

		// THEN it is the prompt unchanged
		expect(text).toEqual({ prompt: "a red door," });
	});

	it("should end a prompt written as a list with one full stop, not a comma and a stop", () => {
		// GIVEN a world with a style
		const ctx = testContext();

		// WHEN prompts ending in a comma, a semicolon and a full stop are built in it
		const prompts = ["a red door, ", "a red door;", "a red door."].map(
			(prompt) => imageTextOf(ctx, prompt, DAYLIGHT, {}).prompt,
		);

		// THEN each becomes one sentence before the style
		expect(prompts).toEqual([
			"a red door. Style: soft daylight.",
			"a red door. Style: soft daylight.",
			"a red door. Style: soft daylight.",
		]);
	});
});
