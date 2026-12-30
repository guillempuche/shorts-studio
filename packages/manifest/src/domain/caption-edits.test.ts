import { unknownKeysIn } from "@shorts-studio/kernel";
import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { CaptionEdits } from "./caption-edits.ts";

const keysOf = (schema: Schema.Codec<unknown, unknown>, value: unknown) => {
	const strict = Schema.decodeUnknownResult(schema, { errors: "all", onExcessProperty: "error" })(
		value,
	);
	return Result.isSuccess(strict) ? [] : unknownKeysIn(strict.failure.issue);
};

const EDITS = { transcriptHash: "h", breaks: { added: [], removed: [] } };

describe("CaptionEdits' unknown keys", () => {
	it("should not name a field of the edit's own kind that the other kind doesn't take", () => {
		// GIVEN a dropped word with a typo beside it
		const value = { ...EDITS, words: [{ word: 1, from: "a", drop: true, dorp: true }] };

		// WHEN its unknown keys are looked for
		const keys = keysOf(CaptionEdits, value);

		// THEN only the typo is named, not drop
		expect(keys.map((key) => key.path)).toEqual(["words.0.dorp"]);
	});

	it("should name drop beside text, since the edit reads as a text edit", () => {
		// GIVEN a word edit with both a new text and drop
		const value = { ...EDITS, words: [{ word: 1, from: "a", text: "b", drop: true }] };

		// WHEN its unknown keys are looked for
		const keys = keysOf(CaptionEdits, value);

		// THEN drop is named, as a lenient read would lose it
		expect(keys.map((key) => key.path)).toEqual(["words.0.drop"]);
	});
});
