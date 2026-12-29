import { DEFAULT_CAPTION_STYLE } from "@shorts-studio/domain/captions";
import { resolveLook } from "@shorts-studio/domain/manifest/resolved-look";
import { textOrderOf } from "@shorts-studio/domain/text-direction";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { loadTextFonts } from "../fonts.ts";
import { captionLayoutOf } from "../layouts.ts";
import { testContext } from "../test/context.ts";
import { run } from "../test/fakes.ts";
import { type LookInputs, lookOf, shownTexts, textDrawingOf } from "./freshness.ts";
import { WIDE_WORDS_LOOKS } from "./wide-words.ts";

const inputs = (text: LookInputs["text"]): LookInputs => ({
	text,
	textVersion: "1",
	style: DEFAULT_CAPTION_STYLE,
	layout: "unavailable",
	fonts: "f1",
});

describe("lookOf", () => {
	it("should change with a word made to fit only when Takumi draws it", () => {
		// GIVEN the same settings, with and without a word wider than its box
		const hashesOf = (text: LookInputs["text"]) =>
			new Set(WIDE_WORDS_LOOKS.map((wideWords) => lookOf(inputs(text), wideWords).hash));

		// WHEN each look is worked out
		// THEN Takumi's records it, and libass's, which draws the word as it always did, doesn't
		expect(hashesOf("takumi").size).toBe(2);
		expect(hashesOf("ass").size).toBe(1);
	});

	it("should change with right-to-left text only when Takumi draws it", () => {
		// GIVEN the same settings, and texts with and without Arabic
		const latin = shownTexts([{ text: "Hello there" }], "Bon dia");
		const arabic = shownTexts([{ text: "Hello مرحبا" }], "Bon dia");
		const hashOf = (text: LookInputs["text"], shown: ReadonlyArray<string>) =>
			lookOf(inputs(text), textOrderOf(shown)).hash;

		// WHEN each look is worked out
		// THEN Takumi's records how it orders the Arabic, and libass's, which orders its own, doesn't
		expect(hashOf("takumi", arabic)).not.toBe(hashOf("takumi", latin));
		expect(hashOf("ass", arabic)).toBe(hashOf("ass", latin));
	});

	it("should be the same for any text without right-to-left letters", () => {
		// GIVEN two different left-to-right texts, one with a hook and one without
		const one = shownTexts([{ text: "Hello" }], "Bon dia");
		const other = shownTexts([{ text: "朝の散歩 🔥" }], undefined);

		// WHEN their looks are worked out
		// THEN they're one look: what a post says is its own input, not its look
		expect(lookOf(inputs("takumi"), textOrderOf(one))).toEqual(
			lookOf(inputs("takumi"), textOrderOf(other)),
		);
	});
});

describe("textDrawingOf", () => {
	it("should record a word made to fit in the captions or the hook, and nothing otherwise", async () => {
		// GIVEN a draft's look, and a link wider than its box
		const ctx = testContext();
		const look = resolveLook(undefined);
		const link = "https://www.example.com/morning-walks-guide";
		const caption = (text: string) => ({
			start: 0,
			end: 1,
			text,
			words: text.split(" ").map((word) => ({ text: word, start: 0, end: 1 })),
		});
		const drawingOf = (text: string, hook: string) =>
			run(
				Effect.gen(function* () {
					const layout = yield* captionLayoutOf(ctx, look, "takumi");
					const fonts = yield* loadTextFonts(ctx, look);
					return yield* textDrawingOf({ layout, look, fonts }, [caption(text)], hook);
				}),
			);

		// WHEN it's in neither, in a caption, and in the hook
		// THEN only the last two change what the look records
		expect(await drawingOf("Bon dia", "Hello there")).toEqual({});
		expect(await drawingOf(`See ${link}`, "Hello there")).toEqual({ wideWords: 1 });
		expect(await drawingOf("Bon dia", link)).toEqual({ wideWords: 1 });
	});
});
