import { Result } from "effect";
import { describe, expect, it } from "vitest";
import { decodeWorld } from "./manifest/world-file.ts";
import { repairWorldFile } from "./world-repair.ts";

const repairText = (text: string) => repairWorldFile(new TextEncoder().encode(text));
const repairOf = (file: unknown) => repairText(JSON.stringify(file));

describe("repairWorldFile", () => {
	it("should give a misspelt field its right name and keep every valid one", () => {
		// GIVEN a world whose style is misspelt, beside valid fields
		const file = { $schema: "x", stile: "pastel haze", avoid: ["text"], model: "m", scenes: ["a"] };

		// WHEN it's repaired
		const repair = repairOf(file);

		// THEN only the name changes
		expect(repair.kept).toEqual({
			$schema: "x",
			style: "pastel haze",
			avoid: ["text"],
			model: "m",
			scenes: ["a"],
		});
		expect(repair.changes).toEqual(["stile is renamed to style"]);
	});

	it("should drop a field no name is close to, and a value its field doesn't take, quoting both", () => {
		// GIVEN an unknown field and an avoid list written as text
		// WHEN it's repaired
		const repair = repairOf({ style: "pastel haze", camera: "35mm", avoid: "text, logos" });

		// THEN the style stays, and each drop has its old value
		expect(repair.kept).toEqual({ style: "pastel haze" });
		expect(repair.changes).toEqual([
			'avoid "text, logos" is dropped: Expected array',
			'camera "35mm" is dropped: no field has that name',
		]);
	});

	it("should not let a misspelt field replace a valid one", () => {
		// GIVEN a style, and a misspelt one beside it
		// WHEN it's repaired
		const repair = repairOf({ stile: "neon", style: "pastel haze" });

		// THEN the valid one stays
		expect(repair.kept.style).toBe("pastel haze");
		expect(repair.changes).toEqual(['stile "neon" is dropped: the file already has style']);
	});

	it("should use a misspelt field when the one it means has no valid value", () => {
		// GIVEN an empty style, and the real one misspelt
		// WHEN it's repaired
		const repair = repairOf({ style: "", stile: "pastel haze" });

		// THEN the real one is the style
		expect(repair.kept.style).toBe("pastel haze");
		expect(repair.changes).toHaveLength(2);
	});

	it("should name a misspelt field whose value doesn't fit as the file has it", () => {
		// GIVEN a misspelt style that isn't text
		// WHEN it's repaired
		const repair = repairOf({ stile: 3 });

		// THEN nothing is renamed, and the drop names what the file says
		expect(repair.kept).toEqual({});
		expect(repair.changes[0]).toBe("stile 3 is dropped: Expected string");
	});

	it("should say a style is needed when that's all that's wrong", () => {
		// GIVEN a file with valid fields and no style
		// WHEN it's repaired
		const repair = repairOf({ avoid: ["text"] });

		// THEN the rest stays, and the missing style is said
		expect(repair.kept).toEqual({ avoid: ["text"] });
		expect(repair.changes).toEqual(["there's no style left, and a world needs one"]);
	});

	it("should keep a list's good items, and the first three scenes", () => {
		// GIVEN an avoid list with an empty item, and four scenes
		// WHEN it's repaired
		const repair = repairOf({ style: "x", avoid: ["text", ""], scenes: ["a", "b", "c", "d"] });

		// THEN the others stay
		expect(repair.kept.avoid).toEqual(["text"]);
		expect(repair.kept.scenes).toEqual(["a", "b", "c"]);
		expect(repair.changes).toEqual([
			'avoid "" is dropped: can\'t be empty',
			'scenes "d" is dropped: lists at most 3 scenes',
		]);
	});

	it("should repair draft hints one by one", () => {
		// GIVEN a valid cut, a misspelt grain, a grade that isn't one and a speed out of range
		// WHEN it's repaired
		const repair = repairOf({
			style: "x",
			draft: { cut: "crossfade", gran: "fine", grade: "sepia", motionSpeed: 9 },
		});

		// THEN the cut and the grain stay
		expect(repair.kept.draft).toEqual({ cut: "crossfade", grain: "fine" });
		expect(repair.changes).toEqual([
			expect.stringMatching(/^draft\.grade "sepia" is dropped: .*warm-film/),
			expect.stringMatching(/^draft\.motionSpeed 9 is dropped: .*between 0.5 and 2/),
			"draft.gran is renamed to draft.grain",
		]);
	});

	it("should leave out draft hints when none is left", () => {
		// GIVEN only a bad hint
		// WHEN it's repaired
		// THEN there's no empty draft
		expect(repairOf({ style: "x", draft: { grade: "sepia" } }).kept).toEqual({ style: "x" });
	});

	it.each([
		["cut off", '{"style": "pas'],
		["a trailing comma", '{"style": "x",}'],
		["a list", '["style"]'],
		["empty", ""],
	])("should keep nothing of a file that has no fields to read (%s)", (_, text) => {
		// GIVEN such a file
		// WHEN it's repaired
		const repair = repairText(text);

		// THEN it says so, and gives the text back
		expect(repair).toMatchObject({ kept: {}, text });
		expect(repair.changes).toEqual([
			expect.stringMatching(/^nothing in the file could be kept: ./),
		]);
	});

	it.each<Readonly<Record<string, unknown>>>([
		{ stile: "x", avoid: [1, "a"], scenes: [], draft: null },
		{ style: ["x"], modle: {}, draft: [], drafft: { gradee: "cool", glow: "" } },
		{ scene: ["a", "b", "c", "d"], avoid: [""], constructor: 1, toString: "x" },
		{ style: null, model: 4, draft: { cut: "hard", x: { y: 1 } }, $schema: 2 },
	])("should always leave what reads back as a world, once it has a style (%j)", (file) => {
		// GIVEN a file with several mistakes
		// WHEN it's repaired and given a style
		const { kept, changes } = repairOf(file);

		// THEN it's a world, and what changed was said
		expect(Result.isSuccess(decodeWorld({ style: "given", ...kept }))).toBe(true);
		expect(changes.length).toBeGreaterThan(0);
	});

	it("should quote a dropped value whole, however long", () => {
		// GIVEN a long style under a name no field is close to
		const look = "soft morning light on wet stone, ".repeat(12);

		// WHEN it's repaired
		const repair = repairOf({ look });

		// THEN the style can be read back from what's said
		expect(repair.changes[0]).toContain(JSON.stringify(look));
	});

	it("should keep nothing of a file that isn't UTF-8, and say so", () => {
		// GIVEN a good world saved as Latin-1, whose é isn't UTF-8
		const latin1 = Uint8Array.from('{"stile": "café"}', (char) => char.charCodeAt(0));

		// WHEN it's repaired
		const repair = repairWorldFile(latin1);

		// THEN the encoding is named, and the broken word is only in the text to read
		expect(repair.kept).toEqual({});
		expect(repair.changes).toEqual([expect.stringContaining("isn't saved as UTF-8")]);
		expect(repair.text).toBe('{"stile": "caf\uFFFD"}');
	});

	it("should keep the fields of a file that starts with a byte order mark", () => {
		// GIVEN one, as some Windows editors write it
		// WHEN it's repaired
		const repair = repairText('\uFEFF{"stile": "pastel haze"}');

		// THEN only the name changes
		expect(repair.kept).toEqual({ style: "pastel haze" });
		expect(repair.changes).toEqual(["stile is renamed to style"]);
	});

	it("should not take a __proto__ key for a field", () => {
		// GIVEN a file with one
		// WHEN it's repaired
		const repair = repairText('{"style": "x", "__proto__": {"avoid": ["a"]}}');

		// THEN it's dropped and said
		expect(repair.kept.avoid).toBeUndefined();
		expect(repair.changes[0]).toContain("__proto__");
	});
});
