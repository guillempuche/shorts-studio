import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { issueLine } from "./errors.ts";
import { avoidPhrase, decodeWorld, WorldName, worldNameOf } from "./world.ts";

const isWorldName = Schema.is(WorldName);

/** Why `value` isn't a world, or undefined when it is one. */
const problemOf = (value: unknown): string | undefined => {
	const result = decodeWorld(value);
	return Result.isFailure(result) ? issueLine(result.failure) : undefined;
};

describe("World", () => {
	it("should take a world with every field", () => {
		// GIVEN a world with a style, an avoid list, a model and test scenes
		const world = {
			$schema: "../schemas/world.schema.json",
			style: "soft morning light, pastel colours",
			avoid: ["text", "logos"],
			model: "flux-3.1",
			scenes: ["a kitchen table at breakfast", "a quiet street"],
		};

		// WHEN it's read
		// THEN nothing is wrong with it
		expect(problemOf(world)).toBeUndefined();
	});

	it("should name a key no field takes", () => {
		// GIVEN a hand-edited world with a misspelt key
		// WHEN it's read
		// THEN the key is named, not dropped
		expect(problemOf({ style: "dusk", avoyd: ["text"] })).toContain("avoyd");
	});

	it("should refuse an empty style, an empty avoid item and too many scenes", () => {
		// GIVEN worlds that would send nothing useful, or cost too much to sample
		// WHEN each is read
		// THEN each is refused, naming the field
		expect(problemOf({ style: "" })).toContain("style");
		expect(problemOf({ style: "dusk", avoid: [""] })).toContain("avoid");
		expect(problemOf({ style: "dusk", scenes: ["a", "b", "c", "d"] })).toContain("scenes");
		expect(problemOf({ style: "dusk", scenes: [] })).toContain("scenes");
	});
});

describe("WorldName", () => {
	it("should take lowercase letters, digits and dashes, and refuse anything else", () => {
		// GIVEN names a file can safely have, and names that can't be one
		// WHEN each is checked
		// THEN only the safe ones are a world's name
		expect(["daylight", "soft-daylight", "dream2", "default"].every(isWorldName)).toBe(true);
		expect(["Dusk", "../dusk", "dusk.json", "", "-dusk"].some(isWorldName)).toBe(false);
	});
});

describe("worldNameOf", () => {
	it("should take the beat's own world, else the post's", () => {
		// GIVEN a post in daylight with one beat in dream
		const post = { world: "daylight" };

		// WHEN each beat's world is chosen
		// THEN the beat's own wins, and the others take the post's
		expect(worldNameOf(post, { world: "dream" })).toBe("dream");
		expect(worldNameOf(post, {})).toBe("daylight");
		expect(worldNameOf({}, {})).toBeUndefined();
	});
});

describe("avoidPhrase", () => {
	it("should turn each item into a 'no' phrase", () => {
		// GIVEN an avoid list
		// WHEN it's written for a prompt
		// THEN each item reads as "no …"
		expect(avoidPhrase(["text", " logos "])).toBe("no text, no logos");
	});
});
