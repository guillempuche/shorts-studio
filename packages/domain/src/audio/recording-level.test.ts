import { describe, expect, it } from "vitest";
import { raiseFor, recordingProblem } from "./recording-level.ts";

const NO_BACKGROUND = Number.NEGATIVE_INFINITY;

describe("raiseFor", () => {
	it.each([
		["from far away, to a voice-over's −14 LUFS", -43, -75, 29],
		["softer still, when it's clean", -58, NO_BACKGROUND, 44],
		["only until its background is 15 LU under that", -43, -55, 26],
		["not at all when the background is there already", -20, -28, 0],
		["not at all within 1 LU of it", -15, NO_BACKGROUND, 0],
		["not at all, nor down, when it's louder", -6, NO_BACKGROUND, 0],
		["not at all when it's too faint to measure", Number.NEGATIVE_INFINITY, -72, 0],
	])("should raise speech %s", (_, lufs, backgroundLufs, raise) => {
		// GIVEN speech and its background, in LUFS
		// THEN it's raised by that much
		expect(raiseFor({ lufs, backgroundLufs })).toBe(raise);
	});
});

describe("recordingProblem", () => {
	it.each([
		["a quiet, clean recording", -43, -75, undefined],
		["a background exactly 15 LU under the voice", -30, -45, undefined],
		["a background nearer than that", -30, -44.9, "noisy"],
		["the same when the voice is loud", -14, -20, "noisy"],
		["a voice too faint to measure", Number.NEGATIVE_INFINITY, NO_BACKGROUND, "faint"],
	])("should judge %s", (_, lufs, backgroundLufs, problem) => {
		// GIVEN speech and its background, in LUFS
		// THEN it's told apart by how hard the words are to follow
		expect(recordingProblem({ lufs, backgroundLufs })).toBe(problem);
	});
});
