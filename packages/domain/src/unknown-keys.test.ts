import { Result, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { CaptionEdits } from "./manifest/caption-edits.ts";
import { type UnknownKey, unknownKeyLine, unknownKeysIn } from "./unknown-keys.ts";

const Thing = Schema.Struct({
	$schema: Schema.optionalKey(Schema.String),
	title: Schema.String,
	items: Schema.Array(Schema.Struct({ url: Schema.String, at: Schema.String })),
	voices: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});

/** The unknown keys a strict decode of `value` finds, or none when it passes. */
const keysOf = (schema: Schema.Codec<unknown, unknown>, value: unknown) => {
	const strict = Schema.decodeUnknownResult(schema, { errors: "all", onExcessProperty: "error" })(
		value,
	);
	return Result.isSuccess(strict) ? [] : unknownKeysIn(strict.failure.issue);
};

const EDITS = { transcriptHash: "h", breaks: { added: [], removed: [] } };

describe("unknownKeysIn", () => {
	it("should name a typo at the top and in an array item, with the closest field", () => {
		// GIVEN a file with a misspelt title and an extra key on its first item
		const value = { titles: "x", title: "x", items: [{ url: "u", urls: "u", at: "t" }] };

		// WHEN its unknown keys are looked for
		const keys = keysOf(Thing, value);

		// THEN each is named by path with the field it most likely meant
		expect(keys).toEqual([
			{ path: "titles", closest: "title" },
			{ path: "items.0.urls", closest: "items.0.url" },
		]);
	});

	it("should list the fields when nothing is close, leaving out $schema", () => {
		// GIVEN a key that looks like no field
		const value = { title: "x", items: [], zzz: 1 };

		// WHEN its unknown keys are looked for
		const keys = keysOf(Thing, value);

		// THEN the fields the file takes are listed instead
		expect(keys).toEqual([{ path: "zzz", fields: ["title", "items", "voices"] }]);
	});

	it("should name nothing for a record's keys or $schema", () => {
		// GIVEN a file whose only extra-looking keys are a record's and $schema
		const value = { $schema: "s", title: "x", items: [], voices: { anyone: "v" } };

		// WHEN its unknown keys are looked for
		const keys = keysOf(Thing, value);

		// THEN there are none
		expect(keys).toEqual([]);
	});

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

describe("unknownKeyLine", () => {
	it.each<[UnknownKey, string]>([
		[
			{ path: "brief.titles", closest: "brief.title" },
			"brief.titles isn't a field; the closest is brief.title.",
		],
		[
			{ path: "brief.zzz", fields: ["title", "notes"] },
			"brief.zzz isn't a field; brief has title and notes.",
		],
		[{ path: "zzz", fields: ["slug"] }, "zzz isn't a field; the file has slug."],
	])("should say %j as one line", (key, line) => {
		// GIVEN an unknown key
		// WHEN it is put in words
		// THEN the line names it and what was meant, or what there is
		expect(unknownKeyLine(key)).toBe(line);
	});
});
