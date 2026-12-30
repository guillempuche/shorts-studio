import type { Layout } from "@shorts-studio/domain/layouts";
import { SHIPPED_LAYOUTS } from "@shorts-studio/domain/layouts";
import { testContext } from "@shorts-studio/manifest/test";
import { describe, expect, it } from "vitest";
import { coverLookOf } from "./covers.ts";
import { run } from "./test/fakes.ts";

describe("coverLookOf", () => {
	it("should change for a hook with a word wider than its box, and no other", async () => {
		// GIVEN hooks for one cover: ordinary words, a long word that fits, and a link that doesn't
		const layout = SHIPPED_LAYOUTS.find(({ name }) => name === "cover-hook") as Layout;
		const lookOf = (hook: string) => run(coverLookOf(testContext(), layout, hook));

		// WHEN each cover's look is worked out
		const ordinary = await lookOf("Walk before nine");

		// THEN only the link gives another look
		expect(await lookOf("Extraordinary")).toBe(ordinary);
		expect(await lookOf("https://www.example.com/morning-walks-guide")).not.toBe(ordinary);
	});

	it("should record how an Arabic hook is ordered, and nothing for a Catalan one", async () => {
		// GIVEN hooks for one cover: two in Catalan, and Arabic with an English name
		const layout = SHIPPED_LAYOUTS.find(({ name }) => name === "cover-hook") as Layout;
		const lookOf = (hook: string) => run(coverLookOf(testContext(), layout, hook));

		// WHEN each cover's look is worked out
		const catalan = await lookOf("Bon dia, món!");

		// THEN the Arabic one is a look of its own, and the Catalan ones share theirs
		expect(await lookOf("أحب New York")).not.toBe(catalan);
		expect(await lookOf("Camina abans de les nou")).toBe(catalan);
	});
});
