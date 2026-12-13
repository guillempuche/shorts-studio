import { describe, expect, it } from "vitest";
import { characterNameOf, sameReferences } from "./characters.ts";
import { referencesOf } from "./manifest/characters.ts";

describe("referencesOf", () => {
	it("should send each named character's approved pictures in one order, whatever the beat's", () => {
		// GIVEN pictures approved for maria and leo
		const approved = { maria: ["m2", "m1"], leo: ["l1"] };

		// WHEN a beat names them in either order, maria twice
		const one = referencesOf(["maria", "leo", "maria"], approved);
		const other = referencesOf(["leo", "maria"], approved);

		// THEN both send leo's picture, then maria's by hash, once each
		expect(one).toEqual([
			{ character: "leo", hash: "l1" },
			{ character: "maria", hash: "m1" },
			{ character: "maria", hash: "m2" },
		]);
		expect(sameReferences(one, other)).toBe(true);
	});

	it("should send nothing for a character the approval lacks, even one named like an object key", () => {
		// GIVEN an approval with only maria's pictures
		const approved = { maria: ["m1"] };

		// WHEN a beat names constructor, which every object inherits
		// THEN it sends no picture for it, rather than the object's prototype
		expect(referencesOf(["constructor"], approved)).toEqual([]);
	});
});

describe("characterNameOf", () => {
	it("should suggest the name a person most likely meant", () => {
		// GIVEN names with accents, spaces and capitals
		// WHEN each is turned into a character's name
		// THEN accents go, anything else becomes one dash, and nothing usable gives empty
		expect(characterNameOf("María José")).toBe("maria-jose");
		expect(characterNameOf("  Red Robot!! ")).toBe("red-robot");
		expect(characterNameOf("¿?")).toBe("");
	});
});
