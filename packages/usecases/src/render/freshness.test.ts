import { DEFAULT_CAPTION_STYLE } from "@shorts-studio/domain/captions";
import { textOrderOf } from "@shorts-studio/domain/text-direction";
import { describe, expect, it } from "vitest";
import { type LookInputs, lookOf, shownTexts } from "./freshness.ts";

const inputs = (text: LookInputs["text"]): LookInputs => ({
	text,
	textVersion: "1",
	style: DEFAULT_CAPTION_STYLE,
	layout: "unavailable",
	fonts: "f1",
});

describe("lookOf", () => {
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
