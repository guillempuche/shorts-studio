import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { assColour, cssColour } from "./look.ts";
import { Look } from "./manifest/look.ts";
import { DEFAULT_LOOK } from "./manifest/look-defaults.ts";
import { fullHex, resolveLook } from "./manifest/resolved-look.ts";

describe("resolveLook", () => {
	it("should fill in every default when brand.json has no look", () => {
		// GIVEN no look
		// WHEN it's resolved
		const look = resolveLook(undefined);

		// THEN captions, titles and body use the shipped Inter, at the default size
		expect(look.fonts).toEqual({ captions: "Inter", titles: "Inter", body: "Inter" });
		expect(look.textSize).toBe(DEFAULT_LOOK.textSize);
		expect(look.captionLayout).toBe("bold-outline");
	});

	it("should keep what the look sets and default the rest, colours in full", () => {
		// GIVEN a look with a title font and a short accent colour
		const look = resolveLook({ fonts: { titles: "Lora" }, colours: { accent: "#f80" } });

		// WHEN it's resolved
		// THEN titles use Lora, the rest Inter, and the accent reads as #rrggbbaa
		expect(look.fonts).toEqual({ captions: "Inter", titles: "Lora", body: "Inter" });
		expect(look.colours.accent).toBe("#ff8800ff");
		expect(look.colours.text).toBe("#ffffffff");
	});
});

describe("Look", () => {
	it("should refuse a family with a comma, a colour that isn't hex and a text size out of bounds", () => {
		// GIVEN three looks that can't be drawn
		const decode = Schema.decodeUnknownOption(Look);

		// WHEN each is read
		// THEN each is refused
		expect(decode({ fonts: { captions: "Lora, serif" } })._tag).toBe("None");
		expect(decode({ colours: { text: "orange" } })._tag).toBe("None");
		expect(decode({ textSize: 4 })._tag).toBe("None");
		expect(decode({ colours: { text: "#FFF" }, textSize: 90 })._tag).toBe("Some");
	});
});

describe("colours", () => {
	it("should turn CSS hex into CSS rgba and ASS's &HAABBGGRR with alpha inverted", () => {
		// GIVEN half-transparent orange
		const colour = "#ff880080";

		// WHEN it's written for each renderer
		// THEN Takumi gets rgba and libass gets alpha 7F (00 is opaque) and the bytes reversed
		expect(cssColour(colour)).toBe("rgba(255, 136, 0, 0.502)");
		expect(assColour(colour)).toBe("&H7F0088FF");
		expect(fullHex("#abc")).toBe("#aabbccff");
	});
});
