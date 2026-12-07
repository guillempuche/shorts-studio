import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { BrandName } from "./brand-name.ts";

const isBrandName = Schema.is(BrandName);

describe("BrandName", () => {
	it("should take lowercase letters, digits and dashes", () => {
		// GIVEN names a folder can safely have
		// WHEN each is checked
		// THEN each is a brand's name
		expect(["north", "north-studio", "studio2"].every(isBrandName)).toBe(true);
	});

	it("should refuse capitals, paths and an empty name", () => {
		// GIVEN names that differ only in case on some disks, or leave the brands folder
		// WHEN each is checked
		// THEN none is a brand's name
		expect(["North", "../north", "north/x", "", "-north"].some(isBrandName)).toBe(false);
	});

	it("should refuse default, which names brand.json", () => {
		// GIVEN the name brand.json goes by
		// WHEN it's checked, and a longer name that starts with it
		// THEN only the longer one is a brand's name
		expect(isBrandName("default")).toBe(false);
		expect(isBrandName("default-two")).toBe(true);
	});
});
